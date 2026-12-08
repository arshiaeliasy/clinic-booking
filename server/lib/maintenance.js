/**
 * نگه‌داری روزانه:
 *  • نوبت‌های گذشته که «عدم مراجعه» ثبت نشده‌اند، خودکار به عدم مراجعه تغییر می‌کنند
 *  • تعطیلات رسمی ثابت سال جاری به‌صورت خودکار بسته می‌شوند
 *  • یک بکاپ روزانه از دیتابیس گرفته می‌شود
 *  • لاگ فعالیت قدیمی پاک می‌شود
 */
import { getDB, getSetting, isoNow } from '../db.js';
import { tehranNow } from './time.js';
import { fixedSolarHolidays } from './holidays.js';
import { runBackup, hasBackupToday } from './backup.js';
import { pruneAudit, logAudit } from './audit.js';
import { toJalali } from './jalali.js';

export async function runDailyMaintenance({ now = tehranNow() } = {}) {
  const out = { noShow: 0, holidays: 0, backup: null, auditPruned: 0 };
  const db = getDB();

  /* ─── عدم مراجعهٔ خودکار ─── */
  const automation = getSetting('automation');
  if (automation.autoNoShow !== false) {
    const res = db
      .prepare(
        `UPDATE appointments SET status = 'no_show', updated_at = ?
          WHERE status IN ('pending','confirmed') AND appointment_date < ?`
      )
      .run(isoNow(), now.iso);
    out.noShow = res.changes || 0;
    if (out.noShow > 0) {
      logAudit({
        actor: 'سیستم',
        role: 'system',
        action: 'appointment.status',
        entity: 'appointment',
        detail: `${out.noShow} نوبت گذشته به «عدم مراجعه» تغییر کرد`,
      });
    }
  }

  /* ─── تعطیلات رسمی ثابت ─── */
  const holidays = getSetting('holidays');
  if (holidays.auto !== false) {
    const [gy, gm, gd] = now.iso.split('-').map(Number);
    const j = toJalali(gy, gm, gd);
    const years = new Set([j.jy]);
    for (const y of Array.isArray(holidays.years) ? holidays.years : []) {
      if (Number(y) >= j.jy) years.add(Number(y));
    }
    const list = fixedSolarHolidays([...years]);
    const exists = db.prepare('SELECT 1 AS x FROM closures WHERE date = ? AND start_minute IS NULL');
    const insert = db.prepare(
      'INSERT INTO closures (date, start_minute, end_minute, reason, created_at) VALUES (?, NULL, NULL, ?, ?)'
    );
    for (const item of list) {
      if (item.date < now.iso) continue; // تعطیلات گذشته را دوباره نمی‌سازیم
      if (exists.get(item.date)) continue;
      insert.run(item.date, `تعطیل رسمی — ${item.title}`, isoNow());
      out.holidays += 1;
    }
  }

  /* ─── بکاپ روزانه ─── */
  const backup = getSetting('backup');
  if (backup.enabled !== false && !hasBackupToday()) {
    out.backup = runBackup({ keep: Number(backup.keep) || 30 });
  }

  /* ─── پاک‌سازی لاگ ─── */
  out.auditPruned = pruneAudit(365);

  return out;
}