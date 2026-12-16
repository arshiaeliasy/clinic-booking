/**
 * مسیرهای تکمیلی پنل مدیریت (نسخهٔ ۴):
 * لیست انتظار، گزارش‌ها، لاگ فعالیت، کاربران پنل، بکاپ، تعطیلات رسمی،
 * پیوست‌های پرونده و گالری، اعلان زنده (SSE) و وضعیت سرویس.
 */
import fs from 'node:fs';
import path from 'node:path';
import { getDB, getSetting, isoNow } from '../db.js';
import { HttpError, readRawBody } from '../lib/http.js';
import { requireActor } from '../lib/session.js';
import { logAudit, listAudit } from '../lib/audit.js';
import { buildReport, reportCsv } from '../lib/reports.js';
import { runBackup, listBackups, backupStats, backupDir } from '../lib/backup.js';
import { uploadStats, saveUpload, deleteUpload, safeDecode, MAX_UPLOAD_BYTES } from '../lib/uploads.js';
import { rateLimit } from '../lib/ratelimit.js';
import { fixedSolarHolidays } from '../lib/holidays.js';
import { emitEvent, onEvent, recentEvents, listenerCount } from '../lib/events.js';
import { listStaff, createStaff, updateStaff, deleteStaff, ROLE_LABELS } from '../lib/staff.js';
import { generateSecret, otpauthUrl } from '../lib/totp.js';
import { appointmentTokens } from '../lib/tokens.js';
import { appointmentMessageVars, scheduleAfterVisit, cancelQueuedMessages, sendReviewRequest } from '../lib/reminders.js';
import { sendSms, buildMessage, buildConfirmLine, smsSettings } from '../lib/sms.js';
import { dayLabel } from '../lib/slots.js';
import { cleanText } from '../lib/validate.js';
import { parseISODate, addDaysISO, formatMinutes, toPersianDigits } from '../lib/jalali.js';
import { imgOrFileServe } from '../lib/serve-file.js';
import { config } from '../config.js';

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

const WAITLIST_LABELS = {
  waiting: 'در انتظار',
  offered: 'پیشنهاد داده شد',
  claimed: 'نوبت گرفت',
  expired: 'منقضی',
  cancelled: 'لغو شده',
};

export function registerAdminExtraRoutes(router) {
  /* ─── لیست انتظار ────────────────────────────────────────────────────── */
  router.get('/api/admin/waitlist', (req, res, ctx) => {
    requireActor(ctx, 'manageWaitlist');
    const status = ctx.query.status;
    const where = status && WAITLIST_LABELS[status] ? 'WHERE status = ?' : '';
    const rows = getDB()
      .prepare(`SELECT * FROM waitlist ${where} ORDER BY created_at DESC LIMIT 200`)
      .all(...(where ? [status] : []));

    const counts = { waiting: 0, offered: 0, claimed: 0, expired: 0, cancelled: 0 };
    for (const row of getDB().prepare('SELECT status, COUNT(*) AS c FROM waitlist GROUP BY status').all()) {
      counts[row.status] = num(row.c);
    }

    return {
      waitlist: rows.map((r) => ({
        id: r.id,
        name: r.patient_name,
        mobile: r.mobile,
        preferDate: r.prefer_date,
        preferDateLabel: r.prefer_date ? dayLabel(r.prefer_date) : 'هر روز',
        visitType: r.visit_type,
        note: r.note,
        status: r.status,
        statusLabel: WAITLIST_LABELS[r.status] || r.status,
        offeredDate: r.offered_date,
        offeredStart: r.offered_start,
        offeredLabel: r.offered_date ? `${dayLabel(r.offered_date)} — ${toPersianDigits(formatMinutes(r.offered_start))}` : '',
        createdAt: r.created_at,
      })),
      counts,
    };
  });

  router.patch('/api/admin/waitlist/:id', async (req, res, ctx) => {
    const actor = requireActor(ctx, 'manageWaitlist');
    const body = await ctx.body();
    const id = num(ctx.params.id, 0);
    const row = getDB().prepare('SELECT * FROM waitlist WHERE id = ?').get(id);
    if (!row) throw new HttpError(404, 'این درخواست لیست انتظار پیدا نشد.');

    const status = WAITLIST_LABELS[body.status] ? body.status : row.status;
    const note = body.note !== undefined ? cleanText(body.note, 200) : row.note;
    getDB().prepare('UPDATE waitlist SET status = ?, note = ? WHERE id = ?').run(status, note, id);
    logAudit({
      actor: actor.name,
      role: actor.role,
      action: 'waitlist.update',
      entity: 'waitlist',
      entityId: id,
      detail: `وضعیت: ${WAITLIST_LABELS[status] || status}`,
      ip: ctx.ip,
    });
    return { ok: true };
  });

  router.delete('/api/admin/waitlist/:id', (req, res, ctx) => {
    const actor = requireActor(ctx, 'manageWaitlist');
    const id = num(ctx.params.id, 0);
    const changes = getDB().prepare('DELETE FROM waitlist WHERE id = ?').run(id).changes;
    if (!changes) throw new HttpError(404, 'این درخواست پیدا نشد.');
    logAudit({ actor: actor.name, role: actor.role, action: 'waitlist.update', entity: 'waitlist', entityId: id, detail: 'حذف از لیست انتظار', ip: ctx.ip });
    return { deleted: true };
  });

  /** پیشنهاد دستی یک ساعت آزاد به نفر اول لیست انتظار */
  router.post('/api/admin/waitlist/:id/offer', async (req, res, ctx) => {
    const actor = requireActor(ctx, 'manageWaitlist');
    const body = await ctx.body();
    const id = num(ctx.params.id, 0);
    const row = getDB().prepare('SELECT * FROM waitlist WHERE id = ?').get(id);
    if (!row) throw new HttpError(404, 'این درخواست پیدا نشد.');

    const date = parseISODate(body.date) ? body.date : row.offered_date;
    const startMinute = body.startMinute !== undefined ? num(body.startMinute, NaN) : row.offered_start;
    if (!date || !Number.isInteger(startMinute)) throw new HttpError(422, 'تاریخ و ساعت پیشنهاد را مشخص کنید.');

    const { publicBaseUrl } = await import('../lib/seo.js');
    const { appointmentToken } = await import('../lib/tokens.js');
    const token = appointmentToken(`W${id}`, 'waitlist', { ttlSeconds: 6 * 3600 });
    const link = `${publicBaseUrl()}/api/waitlist/claim?t=${token}`;
    const text = buildMessage('waitlist', {
      name: row.patient_name,
      doctor: getSetting('clinic').doctorName,
      jalali: dayLabel(date),
      time: toPersianDigits(formatMinutes(startMinute)),
      link,
    });
    const result = await sendSms({ to: row.mobile, text, purpose: 'waitlist' });

    getDB()
      .prepare("UPDATE waitlist SET status = 'offered', offered_date = ?, offered_start = ?, offered_at = ? WHERE id = ?")
      .run(date, startMinute, isoNow(), id);
    logAudit({
      actor: actor.name,
      role: actor.role,
      action: 'waitlist.update',
      entity: 'waitlist',
      entityId: id,
      detail: `پیشنهاد نوبت ${date} ${formatMinutes(startMinute)}`,
      ip: ctx.ip,
    });
    return { offered: true, sms: result, link };
  });

  /* ─── گزارش‌ها ───────────────────────────────────────────────────────── */
  const reportRange = (ctx) => {
    const now = ctx.now;
    const from = parseISODate(ctx.query.from) ? ctx.query.from : addDaysISO(now.iso, -29);
    const to = parseISODate(ctx.query.to) ? ctx.query.to : addDaysISO(now.iso, 30);
    return { from, to };
  };

  router.get('/api/admin/reports', (req, res, ctx) => {
    requireActor(ctx, 'seeReports');
    return { report: buildReport(reportRange(ctx)) };
  });

  router.get('/api/admin/reports.csv', (req, res, ctx) => {
    requireActor(ctx, 'seeReports');
    const report = buildReport(reportRange(ctx));
    const csv = reportCsv(report);
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="report-${report.range.from}_${report.range.to}.csv"`,
      'Content-Length': Buffer.byteLength(csv),
    });
    res.end(csv);
    return undefined;
  });

  /* ─── لاگ فعالیت ─────────────────────────────────────────────────────── */
  router.get('/api/admin/audit', (req, res, ctx) => {
    requireActor(ctx, 'seeAudit');
    return { entries: listAudit({ limit: ctx.query.limit, q: ctx.query.q }) };
  });

  /* ─── بکاپ ───────────────────────────────────────────────────────────── */
  router.get('/api/admin/backups', (req, res, ctx) => {
    requireActor(ctx, 'runBackup');
    return { backups: listBackups(), stats: backupStats() };
  });

  router.post('/api/admin/backups', (req, res, ctx) => {
    const actor = requireActor(ctx, 'runBackup');
    const result = runBackup({ keep: Number(getSetting('backup').keep) || 30 });
    logAudit({
      actor: actor.name,
      role: actor.role,
      action: 'backup.run',
      entity: 'backup',
      detail: result.ok ? `بکاپ ${result.name}` : `خطا: ${result.error}`,
      ip: ctx.ip,
    });
    if (!result.ok) throw new HttpError(500, `بکاپ‌گیری ناموفق بود: ${result.error}`);
    return { backup: result, stats: backupStats() };
  });

  router.get('/api/admin/backups/:name', (req, res, ctx) => {
    requireActor(ctx, 'runBackup');
    const name = path.basename(String(ctx.params.name || ''));
    // همان الگویی که هنگام ساخت بکاپ اعمال می‌شود (تاریخ‌دار یا برچسب‌دار)، و
    // هیچ کاراکتر مسیر یا کوتیشن در آن راه ندارد.
    if (!/^clinic-[A-Za-z0-9_-]{1,60}\.db$/.test(name)) throw new HttpError(400, 'نام فایل معتبر نیست.');
    const dir = backupDir();
    const full = path.join(dir, name);
    if (!full.startsWith(dir + path.sep) || !fs.existsSync(full) || !listBackups().some((b) => b.name === name)) {
      throw new HttpError(404, 'فایل بکاپ پیدا نشد.');
    }
    const stat = fs.statSync(full);
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': stat.size,
      'Content-Disposition': `attachment; filename="${name}"`,
    });
    fs.createReadStream(full).pipe(res);
    return undefined;
  });

  /* ─── کاربران پنل و ورود دومرحله‌ای ──────────────────────────────────── */
  router.get('/api/admin/staff', (req, res, ctx) => {
    requireActor(ctx, 'manageStaff');
    return { staff: listStaff(), roles: ROLE_LABELS };
  });

  router.post('/api/admin/staff', async (req, res, ctx) => {
    const actor = requireActor(ctx, 'manageStaff');
    const body = await ctx.body();
    const username = String(body.username || '');
    const password = String(body.password || '');
    if (password.length < 8) throw new HttpError(422, 'رمز کاربر باید حداقل ۸ کاراکتر باشد.');

    const result = createStaff({
      username,
      displayName: body.displayName,
      role: body.role,
      password,
    });
    if (!result.ok) throw new HttpError(422, result.error);
    logAudit({
      actor: actor.name,
      role: actor.role,
      action: 'staff.create',
      entity: 'staff',
      entityId: result.staff.id,
      detail: `کاربر ${result.staff.username} (${result.staff.role})`,
      ip: ctx.ip,
    });
    return { staff: listStaff() };
  });

  router.patch('/api/admin/staff/:id', async (req, res, ctx) => {
    const actor = requireActor(ctx, 'manageStaff');
    const body = await ctx.body();
    const id = num(ctx.params.id, 0);
    if (body.password !== undefined && String(body.password).length < 8) {
      throw new HttpError(422, 'رمز کاربر باید حداقل ۸ کاراکتر باشد.');
    }
    const updated = updateStaff(id, {
      displayName: body.displayName,
      role: body.role,
      active: body.active,
      password: body.password ? String(body.password) : undefined,
      totpSecret: body.disableTwoFactor ? '' : undefined,
    });
    if (!updated) throw new HttpError(404, 'کاربر پیدا نشد.');
    logAudit({
      actor: actor.name,
      role: actor.role,
      action: 'staff.update',
      entity: 'staff',
      entityId: id,
      detail: 'ویرایش کاربر پنل',
      ip: ctx.ip,
    });
    return { staff: listStaff() };
  });

  router.delete('/api/admin/staff/:id', (req, res, ctx) => {
    const actor = requireActor(ctx, 'manageStaff');
    const id = num(ctx.params.id, 0);
    if (!deleteStaff(id)) throw new HttpError(404, 'کاربر پیدا نشد.');
    logAudit({ actor: actor.name, role: actor.role, action: 'staff.delete', entity: 'staff', entityId: id, ip: ctx.ip });
    return { staff: listStaff() };
  });

  /** ساخت کلید ورود دومرحله‌ای برای یک کاربر */
  router.post('/api/admin/staff/:id/2fa', (req, res, ctx) => {
    const actor = requireActor(ctx, 'manageStaff');
    const id = num(ctx.params.id, 0);
    const staff = listStaff().find((s) => s.id === id);
    if (!staff) throw new HttpError(404, 'کاربر پیدا نشد.');
    const secret = generateSecret();
    updateStaff(id, { totpSecret: secret });
    logAudit({
      actor: actor.name,
      role: actor.role,
      action: 'staff.update',
      entity: 'staff',
      entityId: id,
      detail: 'ساخت کلید ورود دومرحله‌ای',
      ip: ctx.ip,
    });
    return {
      secret,
      otpauth: otpauthUrl({
        secret,
        label: `clinic:${staff.username}`,
        issuer: getSetting('clinic').doctorName,
      }),
    };
  });

  /* ─── تعطیلات رسمی ───────────────────────────────────────────────────── */
  router.get('/api/admin/holidays', (req, res, ctx) => {
    requireActor(ctx, 'manageClosures');
    const settings = getSetting('holidays');
    const [gy, gm, gd] = ctx.now.iso.split('-').map(Number);
    const years = [...new Set([...(settings.years || []), new Date(Date.UTC(gy, gm - 1, gd)).getUTCFullYear()])];
    const list = fixedSolarHolidays(years.filter((y) => Number(y) > 1300));
    const exists = getDB().prepare('SELECT date FROM closures WHERE start_minute IS NULL');
    const taken = new Set(exists.all().map((r) => r.date));
    return {
      holidays: list.map((h) => ({
        date: h.date,
        label: dayLabel(h.date),
        title: h.title,
        added: taken.has(h.date),
        past: h.date < ctx.now.iso,
      })),
      auto: settings.auto !== false,
    };
  });

  router.post('/api/admin/holidays/apply', async (req, res, ctx) => {
    const actor = requireActor(ctx, 'manageClosures');
    const body = await ctx.body();
    const years = (Array.isArray(body.years) ? body.years : getSetting('holidays').years || []).map(Number).filter(Boolean);
    if (!years.length) throw new HttpError(422, 'سال شمسی مشخص نشده است.');
    const list = fixedSolarHolidays(years);
    const db = getDB();
    const exists = db.prepare('SELECT 1 AS x FROM closures WHERE date = ? AND start_minute IS NULL');
    const insert = db.prepare(
      'INSERT INTO closures (date, start_minute, end_minute, reason, created_at) VALUES (?, NULL, NULL, ?, ?)'
    );
    let added = 0;
    for (const item of list) {
      if (exists.get(item.date)) continue;
      insert.run(item.date, `تعطیل رسمی — ${item.title}`, isoNow());
      added += 1;
    }
    logAudit({
      actor: actor.name,
      role: actor.role,
      action: 'holidays.apply',
      entity: 'closures',
      detail: `${added} تعطیل رسمی برای سال ${years.join('، ')}`,
      ip: ctx.ip,
    });
    return { added, total: list.length };
  });

  /* ─── نوبت: یادآوری دستی، لینک‌ها، درخواست نظر، عدم مراجعهٔ گروهی ───── */
  const rawAppointmentById = (id) =>
    getDB()
      .prepare(
        `SELECT a.*, p.first_name, p.last_name, p.mobile, p.age
           FROM appointments a JOIN patients p ON p.id = a.patient_id WHERE a.id = ?`
      )
      .get(num(id, 0));

  router.get('/api/admin/appointments/:id/links', (req, res, ctx) => {
    requireActor(ctx, 'manageAppointments');
    const row = rawAppointmentById(ctx.params.id);
    if (!row) throw new HttpError(404, 'نوبت پیدا نشد.');
    const tokens = appointmentTokens(row.tracking_code);
    const vars = appointmentMessageVars(row);
    return {
      links: {
        confirm: `/api/appointments/${row.tracking_code}/confirm?t=${tokens.confirm}`,
        cancel: `/api/appointments/${row.tracking_code}/cancel?t=${tokens.cancel}`,
        intake: `/api/appointments/${row.tracking_code}/intake?t=${tokens.intake}`,
        calendar: `/api/appointments/${row.tracking_code}/calendar.ics?t=${tokens.calendar}`,
      },
      messages: {
        reminder: buildMessage('reminder', { ...vars, confirmLine: buildConfirmLine(vars) }),
        cancelled: buildMessage('cancelled', vars),
      },
      tokens,
    };
  });

  router.post('/api/admin/appointments/:id/remind', async (req, res, ctx) => {
    const actor = requireActor(ctx, 'manageAppointments');
    const row = rawAppointmentById(ctx.params.id);
    if (!row) throw new HttpError(404, 'نوبت پیدا نشد.');
    if (row.status === 'cancelled') throw new HttpError(409, 'این نوبت لغو شده است.');

    const vars = appointmentMessageVars(row);
    const confirmLine = getSetting('reminders').confirmLinks === false ? '' : buildConfirmLine(vars);
    const text = buildMessage('reminder', { ...vars, confirmLine });
    const result = await sendSms({ to: row.mobile, text, purpose: 'reminder_manual', appointmentId: row.id });
    logAudit({
      actor: actor.name,
      role: actor.role,
      action: 'appointment.remind',
      entity: 'appointment',
      entityId: row.id,
      detail: result.ok ? 'یادآوری دستی ارسال شد' : `ارسال ناموفق: ${result.error || ''}`,
      ip: ctx.ip,
    });
    return { sent: result.ok, dev: Boolean(result.dev), error: result.error || null };
  });

  router.post('/api/admin/appointments/:id/review-request', async (req, res, ctx) => {
    const actor = requireActor(ctx, 'manageReviews');
    const row = rawAppointmentById(ctx.params.id);
    if (!row) throw new HttpError(404, 'نوبت پیدا نشد.');
    const result = await sendReviewRequest(row.id);
    logAudit({
      actor: actor.name,
      role: actor.role,
      action: 'appointment.review_request',
      entity: 'appointment',
      entityId: row.id,
      detail: result.ok ? 'درخواست نظر ارسال شد' : `ناموفق: ${result.error || ''}`,
      ip: ctx.ip,
    });
    return { sent: result.ok, dev: Boolean(result.dev), error: result.error || null };
  });

  router.get('/api/admin/appointments/:id/intake', (req, res, ctx) => {
    requireActor(ctx, 'manageAppointments');
    const row = rawAppointmentById(ctx.params.id);
    if (!row) throw new HttpError(404, 'نوبت پیدا نشد.');
    let intake = null;
    try {
      intake = row.intake_json ? JSON.parse(row.intake_json) : null;
    } catch {
      intake = null;
    }
    return { intake, tokens: appointmentTokens(row.tracking_code) };
  });

  router.post('/api/admin/appointments/no-show-past', (req, res, ctx) => {
    const actor = requireActor(ctx, 'manageAppointments');
    const res2 = getDB()
      .prepare(
        `UPDATE appointments SET status = 'no_show', updated_at = ?
          WHERE status IN ('pending','confirmed') AND appointment_date < ?`
      )
      .run(isoNow(), ctx.now.iso);
    logAudit({
      actor: actor.name,
      role: actor.role,
      action: 'appointment.status',
      entity: 'appointment',
      detail: `${res2.changes} نوبت گذشته به عدم مراجعه تغییر کرد`,
      ip: ctx.ip,
    });
    return { updated: res2.changes || 0 };
  });

  /** بازسازی پیام‌های پس از ویزیت برای یک نوبت انجام‌شده */
  router.post('/api/admin/appointments/:id/plan', (req, res, ctx) => {
    const actor = requireActor(ctx, 'manageAppointments');
    const row = rawAppointmentById(ctx.params.id);
    if (!row) throw new HttpError(404, 'نوبت پیدا نشد.');
    cancelQueuedMessages(row.id);
    const queued = row.status === 'done' ? scheduleAfterVisit(row.id) : { queued: 0 };
    logAudit({
      actor: actor.name,
      role: actor.role,
      action: 'appointment.plan',
      entity: 'appointment',
      entityId: row.id,
      detail: `زمان‌بندی مجدد پیام‌های پیگیری (${queued.queued} پیام)`,
      ip: ctx.ip,
    });
    return { queued: queued.queued || 0 };
  });

  /* ─── پیوست‌های پرونده و گالری ──────────────────────────────────────── */
  router.get('/api/admin/attachments', (req, res, ctx) => {
    requireActor(ctx, 'managePatients');
    const patientId = ctx.query.patientId ? num(ctx.query.patientId, 0) : null;
    const kind = ctx.query.kind === 'gallery' ? 'gallery' : null;
    const where = [];
    const args = [];
    if (patientId) {
      where.push('patient_id = ?');
      args.push(patientId);
    }
    if (kind) {
      where.push("kind = 'gallery'");
    }
    const rows = getDB()
      .prepare(`SELECT * FROM attachments ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT 200`)
      .all(...args);
    return {
      attachments: rows.map((a) => ({
        id: a.id,
        patientId: a.patient_id,
        appointmentId: a.appointment_id,
        kind: a.kind,
        title: a.title,
        mime: a.mime,
        size: a.size,
        originalName: a.original_name,
        consent: Boolean(a.consent),
        published: Boolean(a.published),
        createdAt: a.created_at,
        url: `/api/admin/attachments/${a.id}/file`,
      })),
      stats: uploadStats(),
      maxBytes: MAX_UPLOAD_BYTES,
    };
  });

  router.post('/api/admin/attachments', async (req, res, ctx) => {
    const actor = requireActor(ctx, 'managePatients');
    const limit = rateLimit(`upload-admin:${ctx.ip}`, 60, 60 * 60 * 1000);
    if (!limit.allowed) throw new HttpError(429, 'تعداد فایل‌های ارسالی زیاد بوده است؛ کمی بعد تلاش کنید.');

    const buffer = await readRawBody(req, MAX_UPLOAD_BYTES);
    const saved = saveUpload(buffer);
    if (!saved.ok) throw new HttpError(422, saved.error);

    const patientId = ctx.query.patientId ? num(ctx.query.patientId, 0) : null;
    const appointmentId = ctx.query.appointmentId ? num(ctx.query.appointmentId, 0) : null;
    const kind = ctx.query.kind === 'gallery' ? 'gallery' : 'document';
    const title = cleanText(ctx.query.title, 120) || (kind === 'gallery' ? 'نمونهٔ مطب' : 'مدرک بیمار');

    const result = getDB()
      .prepare(
        `INSERT INTO attachments (patient_id, appointment_id, kind, title, filename, original_name, mime, size, consent, published, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        patientId,
        appointmentId,
        kind,
        title,
        saved.filename,
        cleanText(safeDecode(ctx.query.name), 120),
        saved.mime,
        saved.size,
        kind === 'gallery' && ctx.query.consent === '1' ? 1 : 0,
        kind === 'gallery' && ctx.query.published === '1' ? 1 : 0,
        isoNow()
      );

    logAudit({
      actor: actor.name,
      role: actor.role,
      action: kind === 'gallery' ? 'gallery.add' : 'attachment.add',
      entity: 'attachment',
      entityId: Number(result.lastInsertRowid),
      detail: `${title} (${saved.mime})`,
      ip: ctx.ip,
    });
    return { id: Number(result.lastInsertRowid), ...saved };
  });

  router.patch('/api/admin/attachments/:id', async (req, res, ctx) => {
    const actor = requireActor(ctx, 'managePatients');
    const body = await ctx.body();
    const id = num(ctx.params.id, 0);
    const row = getDB().prepare('SELECT * FROM attachments WHERE id = ?').get(id);
    if (!row) throw new HttpError(404, 'این پیوست پیدا نشد.');
    const title = body.title !== undefined ? cleanText(body.title, 120) : row.title;
    const consent = body.consent !== undefined ? (body.consent ? 1 : 0) : row.consent;
    const published = body.published !== undefined ? (body.published ? 1 : 0) : row.published;
    getDB().prepare('UPDATE attachments SET title = ?, consent = ?, published = ? WHERE id = ?').run(title, consent, published, id);
    logAudit({ actor: actor.name, role: actor.role, action: 'attachment.update', entity: 'attachment', entityId: id, ip: ctx.ip });
    return { ok: true };
  });

  router.delete('/api/admin/attachments/:id', (req, res, ctx) => {
    const actor = requireActor(ctx, 'managePatients');
    const id = num(ctx.params.id, 0);
    const row = getDB().prepare('SELECT * FROM attachments WHERE id = ?').get(id);
    if (!row) throw new HttpError(404, 'این پیوست پیدا نشد.');
    deleteUpload(row.filename);
    getDB().prepare('DELETE FROM attachments WHERE id = ?').run(id);
    logAudit({ actor: actor.name, role: actor.role, action: 'attachment.delete', entity: 'attachment', entityId: id, ip: ctx.ip });
    return { deleted: true };
  });

  router.get('/api/admin/attachments/:id/file', (req, res, ctx) => {
    requireActor(ctx, 'managePatients');
    const row = getDB().prepare('SELECT * FROM attachments WHERE id = ?').get(num(ctx.params.id, 0));
    if (!row) throw new HttpError(404, 'فایل پیدا نشد.');
    return imgOrFileServe(res, row);
  });

  /* ─── اعلان زنده (Server-Sent Events) ────────────────────────────────── */
  // سقف اتصال‌ها: ضد بازکردن هزاران اتصال هم‌زمان برای اشغال سرور
  const sseByIp = new Map();
  let sseTotal = 0;
  const SSE_MAX_PER_IP = 3;
  const SSE_MAX_TOTAL = 50;
  const SSE_MAX_LIFETIME_MS = 30 * 60 * 1000;

  router.get('/api/admin/events', (req, res, ctx) => {
    requireActor(ctx, 'seeReports');

    const ip = String(ctx.ip || 'unknown');
    const current = sseByIp.get(ip) || 0;
    if (current >= SSE_MAX_PER_IP || sseTotal >= SSE_MAX_TOTAL) {
      throw new HttpError(429, 'تعداد اتصال‌های زندهٔ زیاد است؛ کمی بعد تلاش کنید.');
    }
    sseByIp.set(ip, current + 1);
    sseTotal += 1;

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`retry: 5000\n\n`);
    res.write(`event: hello\ndata: ${JSON.stringify({ listeners: listenerCount() })}\n\n`);

    const unsubscribe = onEvent((event) => {
      try {
        res.write(`event: ${event.type}\ndata: ${JSON.stringify(event.payload)}\n\n`);
      } catch {
        /* اتصال بسته شده */
      }
    });
    const ping = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        /* noop */
      }
    }, 25000);
    // بستن خودکار پس از نیم ساعت تا اتصال‌های فراموش‌شده جمع شوند
    const lifetime = setTimeout(() => {
      try {
        res.end();
      } catch {
        /* noop */
      }
    }, SSE_MAX_LIFETIME_MS);

    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(ping);
      clearTimeout(lifetime);
      unsubscribe();
      const left = (sseByIp.get(ip) || 1) - 1;
      if (left > 0) sseByIp.set(ip, left);
      else sseByIp.delete(ip);
      sseTotal = Math.max(0, sseTotal - 1);
    };
    req.on('close', cleanup);
    req.on('error', cleanup);
    res.on('close', cleanup);
    return undefined;
  });

  router.get('/api/admin/events/recent', (req, res, ctx) => {
    requireActor(ctx, 'seeReports');
    return { events: recentEvents(10) };
  });

  /* ─── وضعیت سرویس (پایش) ─────────────────────────────────────────────── */
  router.get('/api/admin/status', (req, res, ctx) => {
    requireActor(ctx, 'seeReports');
    const db = getDB();
    const counts = db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM appointments) AS appointments,
           (SELECT COUNT(*) FROM patients) AS patients,
           (SELECT COUNT(*) FROM reviews) AS reviews,
           (SELECT COUNT(*) FROM waitlist WHERE status = 'waiting') AS waiting,
           (SELECT COUNT(*) FROM scheduled_messages WHERE status = 'pending') AS queuedMessages,
           (SELECT COUNT(*) FROM sms_log) AS smsCount,
           (SELECT COUNT(*) FROM audit_log) AS auditCount`
      )
      .get();

    let dbSize = 0;
    try {
      dbSize = fs.statSync(config.dbPath).size;
    } catch {
      dbSize = 0;
    }

    return {
      uptimeSeconds: Math.round(process.uptime()),
      node: process.version,
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      counts: {
        appointments: num(counts.appointments),
        patients: num(counts.patients),
        reviews: num(counts.reviews),
        waiting: num(counts.waiting),
        queuedMessages: num(counts.queuedMessages),
        sms: num(counts.smsCount),
        audit: num(counts.auditCount),
      },
      uploads: uploadStats(),
      dbSize,
      backups: backupStats(),
      sms: { enabled: smsSettings().enabled === true, provider: smsSettings().provider },
      reminders: getSetting('reminders').enabled === true,
      sseListeners: listenerCount(),
    };
  });

  /* ساخت یک رویداد آزمایشی برای بررسی اعلان زنده */
  router.post('/api/admin/events/test', (req, res, ctx) => {
    const actor = requireActor(ctx, 'seeReports');
    logAudit({
      actor: actor.name,
      role: actor.role,
      action: 'events.test',
      entity: 'event',
      entityId: 'test',
      detail: 'ارسال رویداد آزمایشی',
      ip: ctx.ip,
    });
    emitEvent('appointment.created', {
      id: 0,
      trackingCode: 'TEST0000',
      patient: 'نوبت آزمایشی',
      jalali: dayLabel(ctx.now.iso),
      time: toPersianDigits('17:00'),
      visitType: 'آزمایشی',
      source: 'manual',
      test: true,
    });
    return { emitted: true };
  });
}
