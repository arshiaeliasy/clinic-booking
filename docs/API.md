# مستندات API

آدرس پایه: `http://127.0.0.1:4321` — همهٔ پاسخ‌ها JSON هستند.

قالب پاسخ موفق:

```json
{ "ok": true, "...": "..." }
```

قالب پاسخ خطا:

```json
{ "ok": false, "error": "پیام فارسی برای نمایش", "details": { "field": "پیام خطا" } }
```

| کد | معنا |
| --- | --- |
| 200 | موفق |
| 400 | درخواست نامعتبر (آدرس/تاریخ/بدنهٔ JSON) |
| 401 | نیاز به ورود / رمز نادرست |
| 403 | مبدأ درخواست غیرمجاز (CSRF) |
| 404 | پیدا نشد (شامل «کد پیگیری یا موبایل ناهمخوان») |
| 409 | تضاد (ساعت رزرو شده، روز تعطیل، محدودیت بازه) |
| 413 | حجم بدنهٔ درخواست بیش از حد |
| 422 | خطای اعتبارسنجی (جزئیات در `details`) |
| 429 | درخواست بیش از حد (محدودیت نرخ) |
| 500 | خطای داخلی |

### محدودیت نرخ (به ازای هر IP)

| عملیات | سقف | پنجره |
| --- | --- | --- |
| ثبت نوبت (`POST /api/appointments`) | ۸ | ۳۰ دقیقه |
| پیگیری/لغو نوبت (بازهٔ عمومی) | ۳۰ | ۱۰ دقیقه |
| ثبت نظر (`POST /api/reviews`) | ۴ | ۶ ساعت |
| ورود مدیر (`POST /api/admin/login`) | ۶ تلاش ناموفق → قفل ۱۰ دقیقه‌ای | ۱۰ دقیقه |
| ارسال کد ورود بیمار | ۵ کد برای هر شماره | ۱۵ دقیقه |
| ارسال کد ورود از یک IP | ۱۲ درخواست | ۶۰ دقیقه |
| بررسی کد ورود | ۳۰ تلاش از هر IP | ۱۵ دقیقه |
| فاصلهٔ ارسال مجدد کد | ۶۰ ثانیه (اعتبار کد ۱۲۰ ثانیه، ۵ تلاش) | — |

> در پاسخ ۴۲۹، فیلد `details.retryAfterSec` تعداد ثانیه تا آزاد شدن را می‌دهد.
> مقادیر با متغیرهای محیطی `RATE_BOOK_LIMIT`، `RATE_TRACK_LIMIT` و `RATE_REVIEW_LIMIT` قابل تغییرند.

---

## بخش عمومی (بیماران)

### `GET /api/health`

بررسی سلامت سرویس.

```json
{ "ok": true, "status": "ok", "time": "2026-12-04T09:15:00.000Z" }
```

### `GET /api/clinic`

اطلاعات مطب، ساعت کاری، قوانین رزرو، انواع ویزیت، خدمات و «الان» به وقت تهران.

```json
{
  "ok": true,
  "clinic": {
    "doctorName": "دکتر کامران الیاسی",
    "specialty": "متخصص گوش، حلق و بینی",
    "address": "پیرانشهر، میدان جمهوری، داروخانهٔ مامشی، طبقه ۲",
    "city": "پیرانشهر",
    "phone": "",
    "credentials": ["..."],
    "about": "..."
  },
  "schedule": {
    "workDays": [0, 1, 2, 3, 4, 5],
    "startMinute": 960,
    "endMinute": 1200,
    "slotMinutes": 20,
    "hoursLabel": "۱۶:۰۰ تا ۲۰:۰۰"
  },
  "booking": {
    "maxAdvanceDays": 45,
    "minNoticeMinutes": 30,
    "acceptOnline": true,
    "requireNationalCode": true
  },
  "visitTypes": [{ "key": "first", "label": "ویزیت اول", "slots": 1, "description": "..." }],
  "services": [{ "key": "nose", "title": "جراحی بینی", "description": "..." }],
  "now": { "iso": "2026-12-04", "minuteOfDay": 755, "jalali": { "jy": 1405, "jm": 9, "jd": 13 }, "label": "جمعه ۱۳ آذر ۱۴۰۵" }
}
```

> `workDays` با ایندکس ایرانی: `0=شنبه` … `6=جمعه`.
> `startMinute` دقیقه از نیمه‌شب است (۹۶۰ = ۱۶:۰۰).

### `GET /api/availability`

دو حالت دارد:

**الف) یک روز:**

```http
GET /api/availability?date=2026-12-05
```

```json
{
  "ok": true,
  "day": {
    "date": "2026-12-05",
    "jalali": { "jy": 1405, "jm": 9, "jd": 14 },
    "weekday": 0,
    "weekdayLabel": "شنبه",
    "label": "شنبه ۱۴ آذر ۱۴۰۵",
    "open": true,
    "closedReason": null,
    "isToday": false,
    "isPast": false,
    "inWindow": true,
    "counts": { "total": 12, "free": 10, "booked": 2, "closed": 0, "past": 0 },
    "slots": [
      { "time": "16:00", "start": 960, "end": 980, "available": true, "status": "free" },
      { "time": "16:20", "start": 980, "end": 1000, "available": false, "status": "booked" }
    ]
  },
  "now": { "iso": "2026-12-04", "minuteOfDay": 755 }
}
```

`status` یکی از: `free` | `booked` | `past` | `closed`.

**ب) بازهٔ زمانی (حداکثر ۶۲ روز):**

```http
GET /api/availability?from=2026-12-05&to=2026-12-20
```

پاسخ `{ "ok": true, "days": [ ... ] }` با همان ساختار روز.

### `POST /api/appointments`

رزرو نوبت آنلاین.

```json
{
  "firstName": "علی",
  "lastName": "محمدی",
  "mobile": "09123456789",
  "age": 42,
  "complaint": "گلودرد و گرفتگی صدا از سه روز پیش",
  "nationalCode": "0012345679",
  "visitType": "first",
  "forSelf": true,
  "bookerName": "",
  "bookerMobile": "",
  "note": "",
  "date": "2026-12-05",
  "startMinute": 960
}
```

| فیلد | الزامی | توضیح |
| --- | --- | --- |
| `firstName` | ✅ | نام بیمار (۲ تا ۴۰ حرف فارسی) |
| `mobile` | ✅ | ۱۱ رقم با ۰۹ |
| `age` | ✅ (پیش‌فرض) | عدد ۱ تا ۱۱۰ — با `booking.requireAge=false` اختیاری می‌شود |
| `complaint` | ✅ (پیش‌فرض) | مشکل به صورت خلاصه (حداقل ۳ حرف) — با `booking.requireComplaint=false` اختیاری |
| `nationalCode` | ✅ | کد ملی ۱۰ رقمی با اعتبارسنجی رقم کنترلی — با `booking.requireNationalCode=false` اختیاری می‌شود |
| `lastName` | ❌ | اختیاری |

- به‌جای `startMinute` می‌توانید `time: "16:00"` بفرستید.
- برای رزرو به‌نام دیگری: `forSelf: false` به‌همراه `bookerName` و `bookerMobile` (مشخصات بیمار در `firstName/lastName/mobile/nationalCode`).
- فیلد `website` (تلهٔ ربات) باید خالی بماند؛ اگر پر شود درخواست با ۴۲۲ رد می‌شود.

پاسخ موفق:

```json
{
  "ok": true,
  "appointment": {
    "trackingCode": "KR6SP32H",
    "date": "2026-12-05",
    "jalaliLabel": "شنبه ۱۴ آذر ۱۴۰۵",
    "time": "16:00",
    "endTime": "16:20",
    "visitTypeLabel": "ویزیت اول",
    "status": "pending",
    "statusLabel": "در انتظار تأیید",
    "patientName": "علی محمدی",
    "mobile": "09123456789"
  },
  "message": "نوبت شما با موفقیت ثبت شد."
}
```

خطاهای ممکن: `422` (اعتبارسنجی — `details` شامل خطای هر فیلد)، `409` (ساعت رزرو شده / روز تعطیل / خارج از بازه)، `429` (تعداد درخواست زیاد).

**جلوگیری از رزرو هم‌زمان:** اگر دو درخواست هم‌زمان برای یک اسلات برسد، فقط یکی `200` و دیگری `409` می‌گیرد.

### `GET /api/appointments/{trackingCode}?mobile=09...`

پیگیری نوبت. **پارامتر `mobile` الزامی است** (کامل یا حداقل ۴ رقم آخر).

> برای جلوگیری از افشای وجود یک کد پیگیری، پاسخ «کد ناموجود» و «موبایل ناهمخوان» یکسان است (هر دو `404`).

```json
{
  "ok": true,
  "appointment": {
    "trackingCode": "KR6SP32H",
    "jalaliLabel": "شنبه ۱۴ آذر ۱۴۰۵",
    "weekdayLabel": "شنبه",
    "time": "16:00",
    "endTime": "16:20",
    "durationMin": 20,
    "visitTypeLabel": "ویزیت اول",
    "status": "pending",
    "statusLabel": "در انتظار تأیید",
    "patientName": "علی محمدی",
    "note": ""
  },
  "clinic": { "...": "..." }
}
```

### `POST /api/appointments/{trackingCode}/cancel`

لغو توسط بیمار (تا قبل از روز نوبت).

```json
{ "mobile": "09123456789" }
```

پاسخ: `{ "ok": true, "appointment": { ... }, "message": "نوبت شما لغو شد." }`

---

## بخش نظرات بیماران

نظرات پس از **تأیید مدیر** منتشر می‌شوند (مگر `reviews.autoApprove` روشن باشد).
شمارهٔ موبایل هرگز در پاسخ‌های عمومی برنمی‌گردد و نام نمایش‌داده‌شده بر اساس
`reviews.nameStyle` ماسک می‌شود (`علی م.`).

### `GET /api/reviews?limit=&offset=`

```json
{
  "ok": true,
  "reviews": [
    {
      "id": 12,
      "author": "علی م.",
      "rating": 5,
      "body": "برخورد و توضیحات دکتر عالی بود…",
      "verified": true,
      "reply": "ممنون از اعتماد شما؛ سلامت باشید.",
      "replyAt": "2026-12-05T08:00:00.000Z",
      "createdAt": "2026-12-04T18:20:00.000Z",
      "createdLabel": "چهارشنبه ۱۳ آذر ۱۴۰۵"
    }
  ],
  "stats": { "count": 6, "average": 4.7, "distribution": { "5": 4, "4": 2, "3": 0, "2": 0, "1": 0 } },
  "total": 6,
  "hasMore": false,
  "enabled": true,
  "settings": { "enabled": true, "minLength": 10, "maxLength": 600, "autoApprove": false }
}
```

### `POST /api/reviews`

| فیلد | الزامی | توضیح |
| --- | --- | --- |
| `name` | ✅ | ۲ تا ۴۰ حرف |
| `rating` | ✅ | عدد صحیح ۱ تا ۵ |
| `body` | ✅ | حداقل `reviews.minLength` (پیش‌فرض ۱۰) و حداکثر `maxLength` |
| `mobile` | ❌ | اگر با نوبتی در مطب مطابقت داشته باشد برچسب «بیمار تأییدشده» می‌گیرد؛ ذخیره می‌شود ولی نمایش داده نمی‌شود |
| `website` | ❌ | تلهٔ ربات‌ها؛ اگر پر شود درخواست رد می‌شود |

```json
{ "ok": true, "review": { "id": 13, "rating": 5, "status": "pending" }, "pending": true,
  "message": "نظر شما ثبت شد و پس از بررسی منتشر می‌شود." }
```

خطاها: `409` اگر بخش نظرات غیرفعال باشد، `422` خطای اعتبارسنجی، `429` محدودیت نرخ.

---

## بخش حساب بیمار

ورود با **شمارهٔ موبایل + کد یک‌بارمصرف**. نشست در کوکی `clinic_patient` (HttpOnly، ۳۰ روز) نگه‌داری می‌شود.

### `POST /api/patient/request-code`

```json
{ "mobile": "09121112233" }
```

```json
{ "ok": true, "sent": true, "ttl": 120, "resendAfter": 60, "smsSent": true, "devCode": "123456" }
```

- `smsSent`: آیا پیامک واقعی ارسال شد (اگر سرویس پیامک غیرفعال باشد `false` است).
- `devCode`: **فقط وقتی سرویس پیامک غیرفعال است** برگردانده می‌شود تا بتوانید بدون پیامک تست کنید.
- پاسخ همیشه `sent: true` است؛ وجود یا نبود حساب لو نمی‌رود.
- خطاها: `422` شمارهٔ نامعتبر، `429` محدودیت ارسال (متن خطا در `error`).

### `POST /api/patient/verify-code`

```json
{ "mobile": "09121112233", "code": "123456", "firstName": "زهرا", "age": 34 }
```

پاسخ: `{ "ok": true, "patient": {...}, "isNew": true }` + کوکی `clinic_patient`.

خطاها: `422` با پیام‌های فارسی («کد درست نیست، ۳ تلاش باقی مانده است»، «اعتبار کد تمام شده» و…).

### `GET /api/patient/me`

`{ "ok": true, "patient": { "id": 3, "firstName": "زهرا", "mobile": "0912…", "age": 34, "profileComplete": true } }`
یا `{ "patient": null }` اگر وارد نشده باشد.

### `POST /api/patient/logout` — پایان نشست
### `PATCH /api/patient/profile`

```json
{ "firstName": "زهرا", "lastName": "محمدی", "age": 35 }
```

### `GET /api/patient/appointments`

همهٔ نوبت‌های بیمار (شامل نوبت‌هایی که او به‌نام دیگری رزرو کرده است):

```json
{
  "ok": true,
  "appointments": [
    {
      "id": 12,
      "trackingCode": "KR6SP32H",
      "date": "2026-12-05",
      "jalaliLabel": "شنبه ۱۴ آذر ۱۴۰۵",
      "time": "16:00",
      "endTime": "16:20",
      "status": "pending",
      "statusLabel": "در انتظار تأیید",
      "visitTypeLabel": "ویزیت اول",
      "complaint": "گلودرد و گرفتگی صدا",
      "bookedForSelf": true,
      "patient": { "fullName": "زهرا محمدی", "mobile": "0912…", "age": 34 }
    }
  ]
}
```

> در رزرو آنلاین، اگر کوکی بیمار همراه درخواست باشد، مشخصات خالی از حساب او پر می‌شود و
> رزرو به حسابش گره می‌خورد (حتی وقتی برای شخص دیگری رزرو می‌کند).

---

## بخش مدیریت

احراز هویت با کوکی نشست (`clinic_sid`). ابتدا `POST /api/admin/login`.

### `POST /api/admin/login`

```json
{ "password": "<رمز پنل>" }
```

رمز پنل همان مقداری است که در `ADMIN_PASSWORD` گذاشته‌اید؛ در اجرای محلی اگر ست نکنید،
سرور رمزی می‌سازد و یک‌بار در لاگ چاپ می‌کند.

پاسخ: `{ "ok": true, "authenticated": true, "mustChangePassword": true }` و هدر `Set-Cookie`.

### `POST /api/admin/logout` — خروج و بستن نشست
### `GET /api/admin/session` — `{ authenticated, mustChangePassword }`

### `GET /api/admin/overview?date=YYYY-MM-DD`

```json
{
  "ok": true,
  "date": "2026-12-05",
  "now": { "iso": "2026-12-04", "minuteOfDay": 755, "jalali": { "jy": 1405, "jm": 9, "jd": 13 } },
  "stats": {
    "today": { "total": 5, "pending": 2, "confirmed": 2, "done": 1, "noShow": 0 },
    "week": { "total": 18 },
    "upcoming": 32,
    "totalPatients": 27,
    "weekStart": "2026-11-28"
  },
  "day": {
    "date": "2026-12-05",
    "slots": [ ... ],
    "counts": { ... },
    "appointments": [ { "id": 12, "time": "16:00", "patient": { "fullName": "علی محمدی" }, "status": "pending", "...": "..." } ],
    "closure": null,
    "partialClosures": []
  },
  "nextDays": [ { "date": "2026-12-06", "label": "...", "jalali": { }, "open": true, "counts": { } } ]
}
```

### `GET /api/admin/availability?from=&to=`

مثل نسخهٔ عمومی، اما همراه با `appointments` کامل هر روز (نام، موبایل، وضعیت).

### `GET /api/admin/appointments`

| پارامتر | توضیح |
| --- | --- |
| `from`, `to` | بازهٔ تاریخ (ISO) |
| `status` | `pending` \| `confirmed` \| `done` \| `no_show` \| `cancelled` \| `all` |
| `q` | جستجو در نام، موبایل، کد ملی، کد پیگیری |
| `visitType` | کلید نوع ویزیت |
| `limit`, `offset` | صفحه‌بندی (پیش‌فرض ۲۰۰، سقف ۵۰۰) |

```json
{ "ok": true, "total": 42, "items": [ { "id": 7, "trackingCode": "ABC12345", "patient": { }, "status": "confirmed", "...": "..." } ] }
```

### `POST /api/admin/appointments`

ثبت دستی (تلفنی/حضوری). همان بدنهٔ رزرو عمومی به‌علاوهٔ `status` و امکان ثبت در تاریخ گذشته.

```json
{
  "firstName": "نگار",
  "lastName": "احمدی",
  "mobile": "09144445555",
  "nationalCode": "",
  "visitType": "followup",
  "date": "2026-12-05",
  "startMinute": 1020,
  "status": "confirmed",
  "note": "مراجعه تلفنی"
}
```

### `PATCH /api/admin/appointments/{id}`

```json
{ "status": "done" }
```

وضعیت‌های مجاز: `pending` · `confirmed` · `done` · `no_show` · `cancelled`

### `DELETE /api/admin/appointments/{id}`

حذف کامل رکورد.

### `GET /api/admin/closures?from=&to=`

```json
{
  "ok": true,
  "closures": [
    { "id": 3, "date": "2026-12-10", "label": "چهارشنبه ۱۹ آذر ۱۴۰۵", "wholeDay": true, "start": null, "end": null, "reason": "مرخصی پزشک" }
  ]
}
```

### `POST /api/admin/closures`

```json
{ "date": "2026-12-10", "wholeDay": true, "reason": "مرخصی پزشک" }
```

یا بازهٔ ساعتی:

```json
{ "date": "2026-12-10", "wholeDay": false, "start": "17:00", "end": "18:00", "reason": "جلسه" }
```

پاسخ شامل `conflictCount` (تعداد نوبت‌های موجود در آن بازه) و `warning` است.

### `DELETE /api/admin/closures/{id}` — باز کردن مجدد بازه

### `GET /api/admin/settings` / `PUT /api/admin/settings`

پاسخ شامل بخش `sms` است (کلید API به‌صورت ماسک‌شده `••••••••` برگردانده می‌شود؛ اگر در `PUT`
همان ماسک فرستاده شود، کلید قبلی حفظ می‌شود).

`PUT` می‌تواند بخشی از تنظیمات را بگیرد (`clinic`، `schedule`، `booking`، `visitTypes`، `services`، `sms`).

نمونهٔ بخش پیامک:

```json
{
  "sms": {
    "enabled": true,
    "provider": "kavenegar",
    "apiKey": "کلید-API",
    "sender": "10004346",
    "notifyMobile": "09121234567",
    "sendConfirmation": true,
    "templates": {
      "otp": "کد ورود شما: {code}",
      "booking": "نوبت شما ثبت شد: {jalali} ساعت {time} — کد {tracking}",
      "clinic": "رزرو جدید: {name} ({age} ساله) — {jalali} {time} — {mobile} — {complaint}"
    }
  }
}
```

```json
{
  "schedule": { "workDays": [0,1,2,3,4,5], "startMinute": 960, "endMinute": 1200, "slotMinutes": 20 }
}
```

```json
{
  "reviews": { "enabled": true, "autoApprove": false, "nameStyle": "masked", "minLength": 10, "thankYou": "…" }
}
```

```json
{
  "seo": {
    "siteUrl": "https://drellyasi.ir",
    "googleVerification": "کد Search Console",
    "keywords": "دکتر کامران الیاسی, متخصص گوش حلق و بینی پیرانشهر",
    "indexable": true,
    "faq": [{ "q": "آدرس مطب کجاست؟", "a": "پیرانشهر، میدان جمهوری…" }]
  }
}
```

> `seo.siteUrl` باید با `http://` یا `https://` شروع شود وگرنه `422` برمی‌گردد.

### نظرات: `GET /api/admin/reviews`

| پارامتر | توضیح |
| --- | --- |
| `status` | `pending` \| `approved` \| `rejected` (خالی = همه) |
| `q` | جست‌وجو در نام، متن نظر و موبایل |
| `limit`, `offset` | صفحه‌بندی (پیش‌فرض ۶۰، سقف ۲۰۰) |

پاسخ شامل `reviews` (با `status`، `rawName`، `mobile`، `patientId`)، `counts` (تعداد هر وضعیت)،
`stats` (میانگین و توزیع امتیاز) و `total` است.

### `PATCH /api/admin/reviews/{id}`

```json
{ "status": "approved", "reply": "ممنون از اعتماد شما؛ سلامت باشید." }
```

هر دو فیلد اختیاری‌اند. `status` یکی از `pending|approved|rejected`.
خطاها: `404` نظر پیدا نشد، `422` وضعیت نامعتبر.

### `DELETE /api/admin/reviews/{id}` — حذف کامل نظر

### `GET /api/admin/seo`

گزارش وضعیت سئو برای نمایش در پنل:

```json
{
  "ok": true,
  "report": {
    "origin": "https://drellyasi.ir",
    "canonical": "https://drellyasi.ir/",
    "title": "مطب دکتر کامران الیاسی | متخصص گوش، حلق و بینی پیرانشهر",
    "description": "…",
    "score": 73,
    "faqCount": 6,
    "checks": [ { "key": "phone", "label": "شمارهٔ تلفن مطب ثبت شده است", "ok": false } ],
    "sitemap": "https://drellyasi.ir/sitemap.xml",
    "robots": "https://drellyasi.ir/robots.txt"
  }
}
```

### صفحه‌های غیر API

| مسیر | کد | توضیح |
| --- | --- | --- |
| `GET /` | 200 | صفحهٔ اصلی با تگ‌های سئو، JSON-LD و پرسش‌های متداول ساخته‌شده از تنظیمات |
| `GET /khadamat` | 200 | فهرست خدمات (CollectionPage + ItemList) |
| `GET /khadamat/{slug}` | 200 | ۸ صفحهٔ خدمات: متن کامل، فهرست مطالب، `MedicalWebPage` + `MedicalProcedure` + `FAQPage` + `BreadcrumbList` |
| `GET /darbare` | 200 | دربارهٔ پزشک و مطب (AboutPage) |
| `GET /tamas` | 200 | آدرس، نقشه و مسیریابی (ContactPage) |
| `GET /soalat-motadavval` | 200 | همهٔ پرسش‌های متداول (FAQPage) |
| `GET /robots.txt` | 200 | پویا؛ در حالت `seo.indexable=false` کل سایت `Disallow` می‌شود |
| `GET /sitemap.xml` | 200 | پویا؛ همهٔ ۱۳ نشانی با `lastmod` و `priority` |
| `GET /index.html` | 301 | → `/` (جلوگیری از محتوای تکراری) |
| `GET /{path}/` | 301 | حذف اسلش انتهایی |
| `GET /{ناموجود}` | 404 | صفحهٔ HTML اختصاصی ۴۰۴ با `noindex` (برای `/api/*` پاسخ JSON است) |
| `GET /admin` | 200 | پنل مدیریت با `X-Robots-Tag: noindex` |
| `GET /og-image.png` · `icon-*.png` · `manifest.webmanifest` | 200 | تصویر پیش‌نمایش، آیکون‌ها و manifest |

> همهٔ پاسخ‌ها هدرهای امنیتی دارند (`CSP`، `nosniff`، `X-Frame-Options: DENY`،
> `Cross-Origin-Resource-Policy`). پاسخ‌های API و پنل مدیریت با `X-Robots-Tag: noindex` همراه‌اند.
> فقط روش‌های `GET` و `HEAD` روی صفحه‌های HTML پذیرفته می‌شوند (بقیه ۴۰۵).

### پیامک: `GET /api/admin/sms/log` و `POST /api/admin/sms/test`

```json
{ "to": "09121234567", "text": "متن دلخواه (اختیاری)" }
```

پاسخ `{ "ok": true, "result": { "ok": true, "provider": "console", "dev": true } }`.
`GET /api/admin/sms/log` آخرین ۴۰ پیام را با وضعیت (`sent` / `logged` / `failed` / `invalid`) برمی‌گرداند.

### `POST /api/admin/password`

```json
{ "current": "<رمز فعلی>", "next": "NewSecret456" }
```

رمز جدید باید حداقل ۸ کاراکتر و شامل حرف و رقم باشد؛ رمزهای ضعیف رایج (مثل `admin1234`, `12345678`) رد می‌شوند.

### `GET /api/admin/patients?q=`

```json
{ "ok": true, "patients": [ { "id": 1, "fullName": "علی محمدی", "mobile": "0912...", "visits": 3, "lastDateLabel": "..." } ] }
```

### `GET /api/admin/export.csv?from=&to=&status=`

خروجی CSV با BOM (سازگار با اکسل فارسی). ستون‌ها: کد پیگیری، تاریخ، روز، ساعت، نام بیمار، موبایل، کد ملی، نوع ویزیت، وضعیت، منبع، یادداشت.

---

## قابلیت‌های نسخهٔ ۴

### لینک‌های پیامکی (بدون ورود، با توکن امضاشده)

| مسیر | توضیح |
| --- | --- |
| `GET /api/appointments/{code}/confirm?t=…` | تأیید حضور؛ نوبت به «تأیید شده» می‌رود و `confirmed_at` ثبت می‌شود (صفحهٔ HTML) |
| `GET /api/appointments/{code}/cancel?t=…` | صفحهٔ پرسش لغو (لغو در این مرحله انجام **نمی‌شود**) |
| `POST /api/appointments/{code}/cancel-form` | انجام لغو؛ بدنهٔ فرم `application/x-www-form-urlencoded` با فیلد `t` |
| `GET /api/appointments/{code}/intake?t=…` | فرم پیش از ویزیت (صفحهٔ HTML) |
| `POST /api/appointments/{code}/intake-form` | ذخیرهٔ شرح حال، داروها، آلرژی و سابقه |
| `GET /api/appointments/{code}/calendar.ics?t=…` | فایل تقویم (`text/calendar`)؛ با `?mobile=…` هم کار می‌کند |
| `GET /api/waitlist/claim?t=…` | گرفتن نوبت آزادشده از لیست انتظار (توکن یک‌بارمصرف، اعتبار ۶ ساعت) |

> توکن‌ها با کلید مخفی همان نصب امضا می‌شوند، تاریخ انقضا دارند و به **همان نوبت** گره خورده‌اند.

### بیمار

| مسیر | توضیح |
| --- | --- |
| `GET/POST /api/patient/family` · `DELETE /api/patient/family/{id}` | اعضای خانواده (نام، موبایل، سن، نسبت) |
| `GET/POST /api/patient/attachments` · `GET /{id}/file` · `DELETE /{id}` | پیوست‌های پرونده (آپلود با بدنهٔ خام و `Content-Type` فایل؛ حداکثر ۵ مگابایت) |
| `POST /api/appointments/{code}/reschedule` | جابه‌جایی نوبت با `{mobile, date, startMinute}`؛ خطای `409` اگر ساعت گرفته شده باشد یا سقف جابه‌جایی پر باشد |
| `GET /api/patient/appointments` | علاوه بر نوبت‌ها، `links` (تقویم و فرم پیش از ویزیت) و `canReschedule` را برمی‌گرداند |
| `POST /api/waitlist` | ثبت در لیست انتظار `{name, mobile, date?, visitType?, note?}` |
| `GET /api/gallery` · `GET /api/gallery/{id}` | گالری عمومی (فقط تصاویر با رضایت بیمار و منتشرشده) |

### پنل مدیریت

| مسیر | توضیح |
| --- | --- |
| `GET/PATCH/DELETE /api/admin/waitlist(/{id})` | فهرست و تغییر وضعیت لیست انتظار |
| `POST /api/admin/waitlist/{id}/offer` | ارسال پیامک پیشنهاد نوبت با `{date, startMinute}` |
| `GET /api/admin/reports?from=&to=` · `GET /api/admin/reports.csv` | گزارش‌ها و خروجی اکسل |
| `GET /api/admin/audit?q=&limit=` | لاگ فعالیت |
| `GET/POST/PATCH/DELETE /api/admin/staff(/{id})` | کاربران پنل و نقش‌ها |
| `POST /api/admin/staff/{id}/2fa` | ساخت کلید ورود دومرحله‌ای (`secret` و `otpauth`) |
| `GET/POST /api/admin/backups` · `GET /api/admin/backups/{name}` | فهرست، بکاپ فوری و دانلود فایل بکاپ |
| `GET/POST /api/admin/holidays(/apply)` | فهرست و افزودن تعطیلات رسمی ثابت |
| `POST /api/admin/appointments/no-show-past` | تبدیل نوبت‌های گذشتهٔ بی‌مراجعه (گروهی) |
| `GET /api/admin/appointments/{id}/links` | لینک‌های آماده و پیش‌نمای پیام‌های آن نوبت |
| `POST /api/admin/appointments/{id}/remind` · `/{id}/review-request` · `/{id}/plan` | یادآوری دستی، درخواست نظر گوگل، بازسازی طرح پیگیری |
| `GET /api/admin/appointments/{id}/intake` | پاسخ‌های فرم پیش از ویزیت |
| `GET/POST/PATCH/DELETE /api/admin/attachments(/{id})` | پیوست‌ها و گالری (`?kind=gallery` برای گالری) |
| `GET /api/admin/events` | جریان اعلان زنده (Server-Sent Events)؛ رویداد `appointment.created` |
| `GET /api/admin/status` | وضعیت سرویس: uptime، حجم دیتابیس، بکاپ، پیامک، تعداد صف پیام‌ها |

> دسترسی‌ها بر پایهٔ نقش است: منشی روی `PUT /api/admin/settings`، `POST /api/admin/password`،
> مدیریت کاربران (`manageStaff`) و بکاپ (`runBackup`) پاسخ **۴۰۳** می‌گیرد.
> ورود با `{username, password, code?}` برای کاربران پنل و `{password}` برای رمز اصلی مطب است.

### نمونه‌های cURL

```bash
# اطلاعات مطب
curl http://127.0.0.1:4321/api/clinic

# اسلات‌های یک روز
curl "http://127.0.0.1:4321/api/availability?date=2026-12-05"

# رزرو نوبت
curl -X POST http://127.0.0.1:4321/api/appointments \
  -H "Content-Type: application/json" \
  -d '{"firstName":"علی","lastName":"محمدی","mobile":"09123456789","nationalCode":"0012345679","visitType":"first","forSelf":true,"date":"2026-12-05","startMinute":960}'

# ورود مدیر و ذخیرهٔ کوکی (رمز پنل خودتان را بگذارید)
curl -c cookies.txt -X POST http://127.0.0.1:4321/api/admin/login \
  -H "Content-Type: application/json" -d '{"password":"<رمز پنل>"}'

# فهرست نوبت‌ها با کوکی
curl -b cookies.txt "http://127.0.0.1:4321/api/admin/appointments?status=pending"
```

> در ویندوز از `curl.exe` استفاده کنید و رشته‌های JSON را در `cmd` با `\"` اَسکیپ کنید؛ یا از PowerShell با `Invoke-RestMethod` استفاده کنید.