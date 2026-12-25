# طراحی دیتابیس و معماری

موتور: **SQLite** (حالت WAL، `busy_timeout = 5s`) — یک فایل، بدون سرور، مناسب مطب تک‌پزشکه.
دسترسی از طریق ماژول داخلی `node:sqlite` و کاملاً **همگام (synchronous)** است؛ همین ویژگی، اجرای تراکنش‌ها را در یک پروسهٔ Node ساده و قابل پیش‌بینی می‌کند.

```
patients ──< appointments >── settings (کلید/مقدار)
                   │
                   └── closures (تعطیلی/مرخصی)   sessions (نشست مدیر)
```

---

## ۱. جداول

### `settings` — تنظیمات

| ستون | نوع | توضیح |
| --- | --- | --- |
| `key` | TEXT PK | `clinic`, `schedule`, `booking`, `visitTypes`, `services`, `admin`, `sms`, `security` |
| `value` | TEXT | JSON |
| `updated_at` | TEXT | ISO |

به‌جای ستون‌های متغیر، تنظیمات به‌صورت JSON نگه‌داری می‌شود تا افزودن گزینهٔ جدید بدون مهاجرت دیتابیس ممکن باشد. در خواندن، مقادیر پیش‌فرض (`server/seed.js`) با مقدار ذخیره‌شده ادغام (merge) می‌شوند تا کلیدهای جدید نسخه‌های بعدی هم کار کنند.

### `patients` — بیماران

| ستون | نوع | توضیح |
| --- | --- | --- |
| `id` | INTEGER PK | |
| `first_name` | TEXT NOT NULL | |
| `last_name` | TEXT NOT NULL | |
| `mobile` | TEXT NOT NULL | ۱۱ رقم، با `09` شروع می‌شود |
| `national_code` | TEXT **UNIQUE** | خالی مجاز است (رزرو تلفنی — در SQLite چند NULL مجاز است) |
| `age` | INTEGER | سن بیمار (۱ تا ۱۱۰) — در نسخهٔ ۲ اضافه شد |
| `notes` | TEXT | |
| `created_at` / `updated_at` | TEXT | |

ایندکس‌ها: `idx_patients_mobile`، `idx_patients_name (last_name, first_name)`.

### `appointments` — نوبت‌ها

| ستون | نوع | توضیح |
| --- | --- | --- |
| `id` | INTEGER PK | |
| `tracking_code` | TEXT UNIQUE | ۸ کاراکتر (بدون `O/0/I/1`) |
| `patient_id` | INTEGER FK → patients | `ON DELETE RESTRICT` |
| `appointment_date` | TEXT | تاریخ **میلادی** `YYYY-MM-DD` |
| `start_minute` | INTEGER | دقیقه از نیمه‌شب به وقت تهران |
| `duration_min` | INTEGER | مدت ویزیت (مضرب `slotMinutes`) |
| `visit_type` | TEXT | کلید نوع ویزیت |
| `status` | TEXT | `pending` · `confirmed` · `done` · `cancelled` · `no_show` |
| `source` | TEXT | `online` · `manual` |
| `booked_for_self` | INTEGER | ۱ = برای خود، ۰ = برای دیگری |
| `booker_name` / `booker_mobile` | TEXT | اگر رزرو برای دیگری باشد |
| `complaint` | TEXT | مشکل به صورت خلاصه — در نسخهٔ ۲ اضافه شد |
| `note` | TEXT | حداکثر ۳۰۰ کاراکتر |
| `created_at` / `updated_at` | TEXT | |

ایندکس‌ها: `idx_appt_date`، `idx_appt_status`، `idx_appt_patient`.

### `closures` — تعطیلی‌ها

| ستون | نوع | توضیح |
| --- | --- | --- |
| `id` | INTEGER PK | |
| `date` | TEXT | تاریخ میلادی |
| `start_minute` | INTEGER NULL | `NULL` = کل روز |
| `end_minute` | INTEGER NULL | |
| `reason` | TEXT | |

### `sessions` — نشست پنل مدیریت

`token` (PK، ۶۴ کاراکتر تصادفی)، `created_at`، `expires_at`.

### `otp_codes` — کدهای یک‌بارمصرف ورود بیمار (نسخهٔ ۲)

| ستون | نوع | توضیح |
| --- | --- | --- |
| `id` | INTEGER PK | |
| `phone` | TEXT | شمارهٔ موبایل یکسان‌سازی‌شده |
| `code_hash` | TEXT | SHA-256 کد + شماره + کلید مخفی نصب (`settings.security.otpSecret`) |
| `purpose` | TEXT | فعلاً `login` |
| `attempts` | INTEGER | تعداد تلاش ناموفق (سقف ۵) |
| `created_at` / `expires_at` | TEXT | اعتبار ۲ دقیقه |
| `consumed_at` | TEXT | زمان مصرف/باطل‌شدن |

صدور کد جدید، کدهای قبلی همان شماره را باطل می‌کند.

### `patient_sessions` — نشست بیمار (نسخهٔ ۲)

`token` (PK)، `patient_id` (FK → patients، حذف آبشاری)، `created_at`، `expires_at` (۳۰ روز).

### `sms_log` — تاریخچهٔ پیامک (نسخهٔ ۲)

| ستون | نوع | توضیح |
| --- | --- | --- |
| `phone` | TEXT | گیرنده |
| `text` | TEXT | متن ارسال‌شده |
| `purpose` | TEXT | `otp` \| `booking` \| `clinic` \| `test` |
| `provider` | TEXT | `console` \| `kavenegar` \| `smsir` \| `melipayamak` \| `webhook` |
| `status` | TEXT | `logged` (آزمایشی) \| `sent` \| `failed` \| `invalid` |
| `error` | TEXT | متن خطای سرویس |
| `appointment_id` | INTEGER | نوبت مرتبط (اگر باشد) |

اگر SMS غیرفعال باشد یا provider صریحاً `console` انتخاب شود، provider مؤثر `console` است. در این حالت رکورد با `provider='console'` و `status='logged'` ثبت می‌شود، شماره و متن در stdout چاپ می‌شوند و همان پیام در فایل `data/sms-outbox.log` (یا `SMS_OUTBOX_PATH`) نوشته می‌شود. نتیجهٔ داخلی `{ ok: true, provider: 'console', dev: true }` فقط موفقیت مسیر ثبت آزمایشی را نشان می‌دهد، نه ارسال یا تحویل پیامک. نوشتن رکورد و فایل best-effort است و خطای logging می‌تواند بدون شکست درخواست بلعیده شود؛ بنابراین outbox صف قابل‌اعتماد ارسال مجدد نیست و ممکن است شماره، متن و OTP حساس داشته باشد.

### `reviews` — نظرات و امتیاز بیماران (نسخهٔ ۳)

| ستون | نوع | توضیح |
| --- | --- | --- |
| `id` | INTEGER PK | شناسه |
| `patient_id` | INTEGER → patients | اگر موبایل با پروندهٔ بیماری مطابقت داشت پر می‌شود (با حذف بیمار `NULL` می‌شود) |
| `appointment_id` | INTEGER → appointments | آخرین نوبت مرتبط |
| `author_name` | TEXT | نامی که بیمار نوشته (نمایش عمومی ماسک می‌شود) |
| `mobile` | TEXT | شمارهٔ موبایل — **هرگز در پاسخ‌های عمومی برنمی‌گردد** |
| `rating` | INTEGER | ۱ تا ۵ (`CHECK`) |
| `body` | TEXT | متن نظر |
| `status` | TEXT | `pending` \| `approved` \| `rejected` |
| `verified` | INTEGER | ۱ اگر شماره با نوبتی در مطب مطابقت داشته باشد («بیمار تأییدشده») |
| `reply` | TEXT | پاسخ مطب که زیر نظر نمایش داده می‌شود |
| `reply_at` | TEXT | زمان پاسخ |
| `created_at`, `updated_at` | TEXT | زمان ثبت/ویرایش (ISO، UTC) |

نکته‌ها:

- فقط `status = 'approved'` در سایت دیده می‌شود و در محاسبهٔ میانگین و `AggregateRating` گوگل استفاده می‌شود.
- `verified` با مقایسهٔ `mobile` نظر و `patients.mobile` نوبت‌های غیرلغوشده تعیین می‌شود
  (ترجیح با نوبت‌های `done`).
- نام نمایشی بر اساس `reviews.nameStyle` ساخته می‌شود: `masked` (علی م.)، `full`، `anonymous`.

---

## ۲.۱ جدول‌های نسخهٔ ۴

| جدول | کاربرد |
| --- | --- |
| `waitlist` | لیست انتظار: نام، موبایل، روز دلخواه، وضعیت (`waiting`/`offered`/`claimed`/`expired`/`cancelled`) و ساعت پیشنهادشده |
| `staff` | کاربران پنل: نام کاربری، نقش (`doctor`/`nurse`)، هش رمز با scrypt و کلید ورود دومرحله‌ای |
| `audit_log` | لاگ فعالیت: کاربر، نقش، رویداد، موجودیت، شرح و IP |
| `attachments` | پیوست پرونده و گالری: نام فایل روی دیسک، MIME، حجم، رضایت بیمار و وضعیت انتشار |
| `scheduled_messages` | پیام‌های زمان‌بندی‌شده (یادآوری، پس از ویزیت، کنترل، لیست انتظار) با وضعیت و خطا |
| `family_links` | اتصال اعضای خانواده به صاحب حساب (یکتا روی جفت) |

ستون‌های تازهٔ `appointments` (با `ALTER TABLE` در مهاجرت اضافه می‌شوند):
`confirmed_at` (زمان تأیید حضور)، `reminder_stage` (سطوح یادآوری ارسال‌شده مثل `24h,3h`)،
`intake_json` (فرم پیش از ویزیت)، `fee` و `insurance` (اختیاری)، `recall_on` (تاریخ کنترل)،
`reschedule_count` (تعداد جابه‌جایی) و `waitlist_id`.

ستون‌های تازهٔ `sessions`: `staff_id` و `label` — تا بدانیم نشست مربوط به کدام کاربر پنل است.

---

## ۲.۲ مهاجرت خودکار (نسخهٔ ۱ → ۴)

در `server/db.js` تابع `migrate()` هنگام باز کردن دیتابیس، ستون‌های تازه را بدون از دست رفتن داده اضافه می‌کند:

```js
if (!hasColumn(db, 'patients', 'age')) db.exec('ALTER TABLE patients ADD COLUMN age INTEGER');
if (!hasColumn(db, 'appointments', 'complaint'))
  db.exec("ALTER TABLE appointments ADD COLUMN complaint TEXT NOT NULL DEFAULT ''");
// نسخهٔ ۴: confirmed_at، reminder_stage، intake_json، fee، insurance، recall_on، reschedule_count، waitlist_id
```

جدول‌های تازه (مثل `reviews`، `waitlist`، `staff`، `audit_log`، `attachments`، `scheduled_messages` و
`family_links`) با `CREATE TABLE IF NOT EXISTS` در `schema.sql` ساخته می‌شوند.
تنظیمات تازه (مثل `sms`، `reviews`، `seo`، `reminders`، `automation`، `holidays`، `backup`، `finance`،
`kurdish` و `monitoring`) در اولین اجرا به‌صورت خودکار به جدول `settings` اضافه می‌شوند؛ مقادیر قبلی
دست‌نخورده می‌مانند.

---

## ۲. جلوگیری از Overbooking (دو لایه)

### لایهٔ ۱ — تراکنش سریال‌شده

```js
// server/db.js
export function transaction(fn) {
  const db = getDB();
  db.exec('BEGIN IMMEDIATE');     // قفل نوشتن را همین ابتدا می‌گیرد
  try {
    const out = fn(db);
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
```

در `createAppointment` **داخل** تراکنش دوباره وضعیت روز محاسبه و بررسی می‌شود؛ بنابراین حتی اگر در فاصلهٔ بررسی تا درج، نوبتی ثبت شود، درج رد می‌شود:

```js
return transaction((db) => {
  const fresh = evaluateDay(date, now);                 // بازخوانی از دیتابیس
  const recheck = checkSlotFree(fresh, startMinute, duration);
  if (!recheck.ok) throw new HttpError(409, recheck.message);
  // ... درج بیمار و نوبت
});
```

### لایهٔ ۲ — قید یکتای دیتابیس

```sql
CREATE UNIQUE INDEX uniq_active_slot
  ON appointments(appointment_date, start_minute)
  WHERE status <> 'cancelled';
```

- هر اسلات فعال (هر وضعیتی جز «لغو شده») فقط یک نوبت می‌پذیرد.
- لغو نوبت، ردیف را از دامنهٔ ایندکس خارج می‌کند و اسلات **خودکار آزاد** می‌شود.
- نوبت‌های چنداسلاتی (مثلاً ویزیت ۴۰ دقیقه‌ای) با بررسی بازه‌ای در `checkSlotFree` کنترل می‌شوند: هر اسلات پوشش‌داده‌شده باید `free` باشد.

### تست هم‌زمانی

`tests/api.test.js` دو درخواست هم‌زمان برای یک اسلات می‌فرستد و انتظار دارد **دقیقاً یکی** موفق شود:

```js
const results = await Promise.all([p1, p2]);
assert.equal(results.filter(r => r.status === 200).length, 1);
```

---

## ۳. الگوریتم محاسبهٔ اسلات‌های آزاد

```
ورودی: تاریخ D، تنظیمات schedule، نوبت‌ها، تعطیلی‌ها، «الان» به وقت تهران

۱. dayIndex = روز هفتهٔ ایرانی(D)            // 0=شنبه … 6=جمعه
۲. اگر dayIndex ∉ schedule.workDays  → همهٔ اسلات‌ها closed («تعطیل هفتگی»)
۳. اگر closure تمام‌روز برای D وجود دارد → همه closed با دلیل آن
۴. برای m از startMinute تا endMinute با گام slotMinutes:
     end = m + slotMinutes
     اگر closure بازه‌ای با [m,end) همپوشانی دارد → closed
     اگر نوبتی فعال با [m,end) همپوشانی دارد → booked
     اگر D < امروز، یا (D = امروز و m < now + minNoticeMinutes) → past
     وگرنه free
۵. خروجی: [{ time, start, end, status, available }]
```

نکات:

- **همپوشانی** با فرمول `aStart < bEnd && bStart < aEnd` بررسی می‌شود (نه برابری شروع) تا نوبت‌های با مدت متفاوت هم پوشش داده شوند.
- تاریخ‌ها به‌صورت رشتهٔ ISO مقایسه می‌شوند (ترتیب واژه‌ای = ترتیب زمانی) و همهٔ محاسبات ساعت با `Intl` و منطقهٔ `Asia/Tehran` انجام می‌شود؛ بنابراین تنظیم ساعت سیستم سرور روی نتیجه اثر ندارد.
- «بازهٔ رزرو»: `0 ≤ (D − امروز) ≤ maxAdvanceDays`؛ خارج از آن، رزرو رد می‌شود (پنل منشی می‌تواند با `allowOverride` ثبت کند).
- منشی می‌تواند نوبت **گذشته** را هم ثبت کند (ثبت سابقهٔ مراجعه): `allowPast` فقط برای `source='manual'`.

---

## ۴. زمان‌بندی و ذخیره‌سازی

| داده | قالب | دلیل |
| --- | --- | --- |
| تاریخ نوبت | میلادی `YYYY-MM-DD` | مرتب‌سازی و مقایسهٔ ساده در SQL |
| ساعت | `start_minute` (عدد) | محاسبهٔ بازه‌ای بدون پارس رشته |
| نمایش تاریخ | شمسی (سمت سرور و مرورگر) | تجربهٔ کاربر ایرانی |
| نمایش ساعت | `HH:MM` با ارقام فارسی | خوانایی |

تبدیل شمسی ↔ میلادی در `server/lib/jalali.js` پیاده‌سازی شده و همان فایل مستقیماً در مرورگر هم سرو می‌شود
(`/js/lib/jalali.js`) تا هر دو طرف یک الگوریتم داشته باشند. صحت آن با ۴۳۸۳ روز رفت‌وبرگشت تست شده است.

---

## ۵. کوئری‌های پرکاربرد

```sql
-- نوبت‌های یک روز با اطلاعات بیمار
SELECT a.*, p.first_name, p.last_name, p.mobile
  FROM appointments a JOIN patients p ON p.id = a.patient_id
 WHERE a.appointment_date = ? AND a.status <> 'cancelled'
 ORDER BY a.start_minute;

-- جستجوی بیمار
SELECT * FROM appointments a JOIN patients p ON p.id = a.patient_id
 WHERE (p.first_name || ' ' || p.last_name) LIKE ? OR p.mobile LIKE ? OR a.tracking_code LIKE ?;

-- آمار امروز
SELECT status, COUNT(*) FROM appointments
 WHERE appointment_date = ? GROUP BY status;

-- بستن یک روز
INSERT INTO closures (date, start_minute, end_minute, reason, created_at)
VALUES ('2026-12-10', NULL, NULL, 'مرخصی پزشک', datetime('now'));
```

---

## ۶. نگه‌داری و رشد

- حجم: برای یک مطب با ~۱۲ نوبت در روز، سالانه حدود ۳ هزار ردیف نوبت — SQLite سال‌ها کافی است.
- بکاپ: کپی هم‌زمان `clinic.db` + `clinic.db-wal` + `clinic.db-shm` (یا `sqlite3 clinic.db ".backup backup.db"`).
- اگر روزی به چند پزشک/چند مطب رسیدید: ستون `doctor_id` به `appointments` و `closures` اضافه کنید و `uniq_active_slot` را به `(doctor_id, appointment_date, start_minute)` تغییر دهید. ساختار فعلی با این مهاجرت سازگار است.
- برای انتقال به PostgreSQL، معادل Prisma:

```prisma
model Patient {
  id           Int           @id @default(autoincrement())
  firstName    String        @map("first_name")
  lastName     String        @map("last_name")
  mobile       String
  nationalCode String?       @unique @map("national_code")
  appointments Appointment[]
  @@map("patients")
}

model Appointment {
  id            Int      @id @default(autoincrement())
  trackingCode  String   @unique @map("tracking_code")
  patientId     Int      @map("patient_id")
  patient       Patient  @relation(fields: [patientId], references: [id])
  date          String   @map("appointment_date")   // YYYY-MM-DD
  startMinute   Int      @map("start_minute")
  durationMin   Int      @map("duration_min")
  visitType     String   @map("visit_type")
  status        String   @default("pending")
  source        String   @default("online")
  note          String   @default("")
  @@unique([date, startMinute], map: "uniq_active_slot")
  @@index([date])
  @@map("appointments")
}
```

> در PostgreSQL برای رفتار دقیق «فقط نوبت‌های فعال» می‌توانید از `CREATE UNIQUE INDEX ... WHERE status <> 'cancelled'` (partial unique index) استفاده کنید؛ منطق تراکنشی `SERIALIZABLE`/`SELECT ... FOR UPDATE` هم همان تضمین را می‌دهد.

---

## ۷. تصمیم‌های طراحی

| تصمیم | دلیل |
| --- | --- |
| SQLite بومی (`node:sqlite`) | بدون نصب دیتابیس، بدون وابستگی npm، اجرا روی هر سیستم مطب |
| تنظیمات JSON در یک جدول | تغییر ساعت کاری و خدمات بدون مهاجرت |
| نگه‌داری تاریخ میلادی + نمایش شمسی | جلوگیری از خطاهای مقایسه و مرتب‌سازی |
| ایندکس یکتا با شرط وضعیت | آزادسازی خودکار اسلات با لغو، بدون منطق اضافی |
| کد پیگیری ۸ کاراکتری بدون حروف مشابه | خواندن آسان از روی تلفن |
| هش رمز با scrypt (N=16384) | مقاوم در برابر حملهٔ دیکشنری، بدون وابستگی خارجی |
