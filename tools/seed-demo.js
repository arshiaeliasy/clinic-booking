/**
 * دادهٔ نمونه برای تست و دمو:
 *   node tools/seed-demo.js
 * بعد از تست، برای شروع تمیز فایل data/clinic.db را حذف کنید.
 */
import { openDB, getDB, getSetting } from '../server/db.js';
import { config } from '../server/config.js';
import { evaluateDay } from '../server/lib/slots.js';
import { makeTrackingCode } from '../server/lib/password.js';
import { addDaysISO } from '../server/lib/jalali.js';

const FIRST = ['علی', 'مریم', 'حسین', 'زهرا', 'رضا', 'فاطمه', 'محمد', 'سارا', 'امیر', 'نگین', 'کاوه', 'لیلا', 'بابک', 'شیوا'];
const LAST = ['محمدی', 'کریمی', 'رضایی', 'حسینی', 'نوری', 'احمدی', 'صادقی', 'قادری', 'محمودی', 'عزیزی', 'شریفی', 'بابایی'];
const NOTES = ['', '', '', 'گلودرد مزمن', 'کنترل پس از جراحی', 'وزوز گوش', 'گرفتگی بینی'];
const COMPLAINTS = ['گلودرد و تب از دو روز پیش', 'گرفتگی بینی و سردرد', 'وزوز و کاهش شنوایی', 'کنترل پس از جراحی بینی', 'خروپف شبانه', 'درد گوش راست', 'خشونت صدا'];

function validNationalCode() {
  const digits = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  if (digits.every((d) => d === digits[0])) digits[0] = 1;
  let sum = 0;
  digits.forEach((d, i) => {
    sum += d * (10 - i);
  });
  const r = sum % 11;
  return digits.join('') + (r < 2 ? r : 11 - r);
}

openDB();
const db = getDB();
const now = new Date();
const visitTypes = getSetting('visitTypes');

const today = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Tehran',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(now);

let created = 0;
const used = new Set();

for (let offset = -2; offset <= 9; offset += 1) {
  const date = addDaysISO(today, offset);
  const day = evaluateDay(date);
  if (!day.open) continue;

  const free = day.slots.filter((s) => s.status === 'free' || (offset < 0 && s.status === 'past'));
  const take = offset < 0 ? Math.min(4, free.length) : Math.min(2 + ((offset + 3) % 3), free.length);

  for (let i = 0; i < take; i += 1) {
    const slot = free[i * 2] || free[i];
    if (!slot) continue;
    const key = `${date}:${slot.start}`;
    if (used.has(key)) continue;
    used.add(key);

    const status = offset < 0 ? (i === take - 1 ? 'no_show' : 'done') : i === 0 ? 'pending' : 'confirmed';
    const type = visitTypes[i % visitTypes.length];
    const first = FIRST[Math.floor(Math.random() * FIRST.length)];
    const last = LAST[Math.floor(Math.random() * LAST.length)];
    const mobile = `0912${String(1000000 + Math.floor(Math.random() * 8999999))}`.slice(0, 11);
    const nc = validNationalCode();
    const stamp = new Date().toISOString();

    const res = db
      .prepare(
        `INSERT INTO patients (first_name, last_name, mobile, national_code, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, '', ?, ?)`
      )
      .run(first, last, mobile, nc, stamp, stamp);

    db.prepare(
      `INSERT INTO appointments
        (tracking_code, patient_id, appointment_date, start_minute, duration_min, visit_type,
         status, source, booked_for_self, booker_name, booker_mobile, complaint, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, '', '', ?, ?, ?, ?)`
    ).run(
      makeTrackingCode(),
      Number(res.lastInsertRowid),
      date,
      slot.start,
      20,
      type.key,
      status,
      i % 4 === 0 ? 'manual' : 'online',
      COMPLAINTS[Math.floor(Math.random() * COMPLAINTS.length)],
      NOTES[Math.floor(Math.random() * NOTES.length)],
      stamp,
      stamp
    );
    created += 1;
  }
}

// یک مرخصی نمونه
const closureDate = addDaysISO(today, 6);
db.prepare('INSERT INTO closures (date, start_minute, end_minute, reason, created_at) VALUES (?, NULL, NULL, ?, ?)').run(
  closureDate,
  'مرخصی پزشک',
  new Date().toISOString()
);

/* ─── نظرات نمونه (تأییدشده تا در سایت دیده شوند) ─────────────────────── */
const REVIEWS = [
  { name: 'علی محمدی', rating: 5, body: 'برخورد و توضیحات دکتر عالی بود. نوبت آنلاین گرفتم و سر ساعت هم معاینه شدم؛ زمان انتظار خیلی کم بود.', reply: 'ممنون از اعتماد شما؛ سلامت باشید.' },
  { name: 'زهرا کریمی', rating: 5, body: 'برای سینوزیت مزمن چند جا رفتم و بهتر نشدم؛ اینجا تشخیص درست داده شد و درمان جواب داد.', reply: '' },
  { name: 'حسین رضایی', rating: 4, body: 'پزشک با حوصله توضیح داد و معاینه کامل بود. فقط پیدا کردن پارکینگ در آن ساعت کمی سخت است.', reply: 'سپاس از توجه شما؛ در ساعت‌های شلوغ از پارکینگ میدان استفاده کنید.' },
  { name: 'فاطمه حسینی', rating: 5, body: 'برای پسرم لوزه عمل کردیم. روند درمان و پیگیری‌ها مرتب بود و همه چیز خوب پیش رفت.', reply: '' },
  { name: 'رضا نوری', rating: 5, body: 'اینکه می‌شود شبانه نوبت گرفت و کد رزرو دارد خیلی راحت است، بدون تماس تلفنی.', reply: '' },
  { name: 'مریم صادقی', rating: 4, body: 'وزوز گوشم بعد از درمان بهتر شد. مطب مرتب و منشی خوش‌برخورد بود.', reply: '' },
];

const reviewStamp = Date.now();
REVIEWS.forEach((item, index) => {
  const createdAt = new Date(reviewStamp - index * 36 * 3600 * 1000).toISOString();
  db.prepare(
    `INSERT INTO reviews
       (patient_id, appointment_id, author_name, mobile, rating, body, status, verified, reply, reply_at, created_at, updated_at)
     VALUES (NULL, NULL, ?, '', ?, ?, 'approved', ?, ?, ?, ?, ?)`
  ).run(
    item.name,
    item.rating,
    item.body,
    index % 2 === 0 ? 1 : 0,
    item.reply,
    item.reply ? createdAt : null,
    createdAt,
    createdAt
  );
});

console.log(`✔ ${created} نوبت نمونه، ${REVIEWS.length} نظر نمونه و ۱ مرخصی ثبت شد.`);
console.log(
  config.initialAdminPasswordGenerated
    ? '  رمز پنل مدیریت: رمز تصادفی چاپ‌شده در لاگ اولین اجرای سرور (یا ADMIN_PASSWORD)'
    : `  رمز پنل مدیریت: ${config.initialAdminPassword}`
);