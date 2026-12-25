# خلاصهٔ بررسی میزبانی

> این سند یک عکس‌سنخوت تاریخدار است و جهت استفاده نگاه داشته شده است؛ قیمت‌ها و شرایط میزبانی قبل از هر استفاده دوباره بررسی شود. دستورس کار: [مراهنمای کوتاه انتشار](../DEPLOY-STEPS.md) و [docs/HOSTING.md](HOSTING.md).

- **تاریخ بررسی:** ۱۴۰۴/۱۰/۰۵ (۲۰۲۶-۱۲-۲۵)، بر اساس صفحات رسمیِ قابل‌دسترسی در این تاریخ.
- **دامنه:** بررسی اسناد؛ بدون انتشار، تغییر سرویس، ورود به حساب یا پرداخت.
- **نتیجهٔ اصلی:** گزینه‌ای تأیید نشد که هم‌زمان رایگان ماهانه، بدون کارت، ماندگار، مستقل از لپ‌تاپ، always-on و دارای cron قابل‌اعتماد برای دادهٔ واقعی مطب باشد. شرایط سرویس‌ها ممکن است تغییر کند و باید پیش از استفاده دوباره بررسی شود.

## نیازهای این پروژه

این پروژه یک فرآیند Node.js با `npm start` / `node server/index.js` و Node حداقل ۲۲٫۵ است. SQLite با `node:sqlite` و WAL روی دیسک کار می‌کند؛ آپلود واقعی JPEG/PNG/WebP/PDF، بکاپ و outbox پیامک نیز فایل روی دیسک ایجاد می‌کنند. تایمرهای داخلی یادآور را هر ۵ دقیقه و نگه‌داری را هر ۱۰ دقیقه اجرا می‌کنند. SSE در `/api/admin/events` استفاده می‌شود.

بنابراین صرف وجود دیتابیس یا SSD محلی کافی نیست. DB/WAL، آپلودها، بکاپ‌ها و outbox باید روی دیسک ماندگار باشند؛ اجرای سرویس باید برای تایمرها بیدار بماند و رفتار SSE نیز با deployment واقعی آزموده شود. با Volume مشترک SQLite باید فقط یک پروسه/replica نوازنده وجود داشته باشد.

## جمع‌بندی گزینه‌ها

| سرویس | کارت و هزینه در اسناد بررسی‌شده | ماندگاری | always-on / cron | جمع‌بندی |
|---|---|---|---|---|
| **Railway Free** | صفر دلار اشتراک و ۵ دلار usage در هر ماه، بدون کارت؛ اتمام اعتبار سرویس را تا چرخهٔ بعد یا upgrade متوقف می‌کند. | یک Volume نیم‌گیگابایتی و یک Bucket ده‌گیگابایتی؛ Volume و فایلهای Bucket هنگام اتمام اعتبار طبق سند نگه داشته می‌شوند. | سرویس پس از ۵ تا ۱۰ دقیقه نبود outbound traffic می‌خوابد؛ cold start و احتمال 502 اولین درخواست. Free برای container فاقد cron و always-on است. | فقط مسیر آزمایشی مشروط برای دمو/استفادهٔ سبک؛ نه تضمین برای نوبت‌دهی و یادآور واقعی. |
| **Render Free** | Free instance دارد؛ محدودیت ساعت و منابع ماهانه دارد. | filesystem موقت است؛ SQLite و آپلود در restart/redeploy/spin-down حذف می‌شوند. Free نمی‌تواند persistent disk داشته باشد. | پس از ۱۵ دقیقه بدون inbound traffic می‌خوابد؛ Free برای production توصیه نشده. | نامناسب برای این معماری داده. |
| **Koyeb Free** | یک Free Instance با ۵۱۲MB RAM و ۲GB SSD. | اتصال Volume به Free ممنوع است؛ SSD محلی را Volume ماندگار نباید دانست. | scale-to-zero پس از یک ساعت بدون ترافیک اجباری و غیرقابل‌غیرفعال‌سازی است. | نامناسب. |
| **Fly.io بدون کارت** | فقط ۱ دلار اعتبار یک‌باره با انقضای هفت‌روزه؛ اعتبار ۵ دلاری ماهانه نیازمند کارت است. | Volume در سقف plan وجود دارد، اما محدودیت runtime بدون کارت مانع استفادهٔ مداوم است. | Machine حتی هنگام مشغول‌بودن پس از ۵ دقیقه continuous runtime متوقف می‌شود. | ماندگار/عملیاتی برای شرط بدون کارت نیست. |
| **Northflank Developer Sandbox** | سند قیمت می‌گوید همهٔ کاربران صرف‌نظر از plan باید payment method اضافه کنند. | Volume ماندگار در پلتفرم مستند است. | Sandbox برای production توصیه نشده؛ الزام کارت شرط کاربر را نقض می‌کند. | رد. |
| **Back4app Free** | صفحهٔ قیمت، Free بدون کارت را برای آزمایش معرفی می‌کند. | معماری stateless را توصیه می‌کند؛ ماندگاری همین SQLite و آپلودهای محلی در Free تأیید نشد. | آزمون رسمی منتشرشده می‌گوید URL موقت بعد از ۶۰ دقیقه منقضی و container نابود می‌شود؛ always-on از Shared ماهانه ۵ دلار. | نامناسب برای cron و فرآیند مداوم. |
| **Hugging Face Spaces** | سند overview در زمان بررسی رایگان عمومی را Static و Docker/Gradio compute را پولی معرفی می‌کند؛ ZeroGPU Gradio مسیر اجرای این سرور Node نیست. | storage معمولی Space طبق سند ephemeral است. | جایگزین مستقیم فرآیند Node/SQLite و تایمرهای آن نیست. | نامناسب برای همین سرور. |
| **Oracle Always Free** | سند رسمی می‌گوید بیشتر کاربران برای ثبت‌نام موبایل و کارت لازم دارند. | Compute و storage ماندگار در Always Free وجود دارد. | VM می‌تواند فرآیند و cron را اجرا کند، اما شرط بدون کارت/کم‌دردسر را برآورده نمی‌کند. | پاسخ شرط فعلی نیست. |
| **Cloudflare Workers** | plan رایگان Workers مستند است. | اجرای مستقیم filesystem محلی و `node:sqlite` این برنامه در دسترس نیست؛ D1/R2 معماری جداگانه‌اند. | Cron Triggers و SSE با بازنویسی قابل طرح‌اند، نه اجرای بی‌تغییر `node:http` و تایمرهای موجود. | فقط با بازنویسی معماری. |
| **ClawCloud Run** | صفحهٔ pricing هنگام بررسی 502 داد؛ شرایط جاری کارت، اعتبار ماهانه و هزینهٔ storage/egress تأیید کامل نشد. | ادعای بازاریابی/نمونه‌های persistent storage به تأیید جامع سند قیمت و ماندگاری برای این پروژه بدل نیست. | always-on، خواب و cron قابل‌اعتماد از سند رسمی قابل‌دسترس تأیید نشد. | کمتر شناخته‌شده و تأییدنشده؛ برای دادهٔ واقعی توصیه نمی‌شود. |

## محدودیت‌های مهم Railway Free

### هزینه و Trial

- اعتبار Free ماهانه ۵ دلار است، هر billing cycle تازه می‌شود و انتقال نمی‌یابد. CPU، RAM، egress و storage از آن مصرف می‌شوند.
- حساب جدید ابتدا Trial سی‌روزه با اعتبار **یک‌باره** دارد؛ Trial را با Free ماهانه اشتباه نگیرید.
- بعد از پایان Trial، سند انتقال به Free یا upgrade و redeploy را لازم می‌داند.
- سند Trial صریحاً می‌گوید Volumeهای ساخته‌شده توسط حساب Trial سی روز پس از انقضای اعتبار حذف می‌شوند. پیش از ورود داده باید وضعیت plan در dashboard روشن و بکاپ بیرونی گرفته شود.

### دیسک و داده

- Volume روی Free/Trial نیم‌گیگابایت است. سقف پیش‌فرض مجموع پیوست‌های پروژه ۵۰۰MB است؛ بنابراین DB/WAL/backups/outbox و آپلودها مجموعاً ظرفیت بسیار تنگی دارند.
- برای این پروژه Volume باید روی `/data` باشد، نه فقط روی فایل دیتابیس، با مسیرهای:
  - `CLINIC_DB=/data/clinic.db`
  - `BACKUP_DIR=/data/backups`
  - `UPLOAD_DIR=/data/uploads`
  - `SMS_OUTBOX_PATH=/data/sms-outbox.log`
- Railway اجازهٔ replica با Volume نمی‌دهد و redeploy سرویس دارای Volume قطعی کوتاه ایجاد می‌کند.
- بکاپ Volume می‌تواند SQLite و باقی فایلها را شامل شود، اما برای سرویس غیردیتابیسی زمان‌بندی پیش‌فرض روشن نیست و باید daily/weekly/monthly فعال شود.
- بکاپ incremental هزینه دارد. manual backup به ۵۰٪ ظرفیت Volume محدود است و wipe کردن Volume بکاپ‌هایش را نیز حذف می‌کند؛ بکاپ بیرونی و تست restore ضروری است.

### خواب، cron و SSE

- خواب Railway بر مبنای نبود outbound traffic است؛ پاسخ به ترافیک ورودی نیز می‌تواند outbound ایجاد کند و بیدارماندن را تحت تأثیر قرار دهد.
- باز بودن SSE یا keepalive نباید به‌عنوان راه‌حل تضمینی always-on یا دور زدن خواب معرفی شود.
- هنگام خواب، تایمرهای یادآور و نگه‌داری اجرا نمی‌شوند. healthcheck موفق نیز اثبات اجرای cron نیست.
- سازگاری عملی SSE، timeout پروکسی، reconnect و رفتار SQLite+WAL باید روی deployment واقعی تست شود؛ در این بررسی تضمین نشده‌اند.
- Free برای container service انتخاب region و custom domain ندارد و subdomain نوع `*.up.railway.app` ارائه می‌دهد. always-on، cron و custom domain container به Hobby پولی نیاز دارند.

## تنظیمات لازم در صورت انتخاب آزمایشی Railway

این بخش صرفاً چک‌لیست فنی است و به معنی تأیید شایستگی production نیست:

- repository خصوصی GitHub و Deploy from GitHub؛ start command همان `npm start` و Node حداقل ۲۲٫۵.
- یک Volume روی `/data` و چهار متغیر مسیر دادهٔ بالا.
- `NODE_ENV=production`، `HOST=0.0.0.0`، `TRUST_PROXY=1`.
- `PORT` توسط پلتفرم تزریق شود و مقدار ثابت override نشود.
- `ADMIN_PASSWORD` قوی و Secret؛ `ALLOWED_HOSTS` و `PUBLIC_ORIGIN` مطابق hostname و HTTPS دامنهٔ واقعی.
- فقط یک replica/پروسهٔ نوازنده روی Volume.
- فعال‌سازی زمان‌بندی بکاپ Volume، پایش مصرف و plan، دانلود بکاپ بیرونی و تست restore.
- آزمون ماندگاری نوبت و فایل پس از restart/redeploy، آزمون SSE/reconnect/timeout، آزمون خواب و cold start، و آزمون اجرای واقعی یادآور در زمان مقرر.

`SMS_OUTBOX_PATH` فقط ثبت outbox است و به معنی ارسال واقعی SMS/OTP نیست؛ provider پیامک و هزینهٔ جداگانه لازم است.

## منابع رسمی

### Railway

- Free و Trial، کارت، اعتبار ماهانه، محدودیت Free، cron/custom domain و retention آزمایشی:
  https://docs.railway.com/pricing/free-plan
- planها و resource usage:
  https://docs.railway.com/pricing/plans
- serverless، معیار خواب، cold start و 502:
  https://docs.railway.com/deployments/serverless
- Volume، ظرفیت، replica و قطعی redeploy:
  https://docs.railway.com/volumes/reference
- بکاپ، زمان‌بندی، قیمت و محدودیت restore:
  https://docs.railway.com/volumes/backups

### Render

- خواب، filesystem موقت، نبود persistent disk رایگان و محدودیت production:
  https://render.com/docs/free

### Koyeb

- منابع Free، ممنوعیت Volume و توصیه غیرproduction:
  https://www.koyeb.com/docs/reference/instances
- scale-to-zero اجباری Free و cold start:
  https://www.koyeb.com/docs/run-and-scale/scale-to-zero
- Volumeها:
  https://www.koyeb.com/docs/reference/volumes

### Fly.io

- اعتبار بدون کارت/با کارت و توقف Machine پس از پنج دقیقه:
  https://docs.fly.io/about/free-plan

### Northflank

- الزام payment method و محدودیت Developer Sandbox:
  https://northflank.com/docs/v1/application/billing/pricing-on-northflank
- Volume و حالت Single Read/Write:
  https://northflank.com/docs/v1/application/databases-and-persistence/add-a-volume

### Back4app

- قیمت Free بدون کارت و Shared:
  https://www.back4app.com/pricing/container-as-a-service
- آزمون رسمی محدودیت ۶۰ دقیقه‌ای Free و always-on پولی:
  https://www.back4app.com/blog/run-a-bot-webhook-or-cron-24-7-without-a-vps

### Hugging Face

- انواع compute و planهای Spaces:
  https://huggingface.co/docs/hub/spaces-overview
- انواع storage و ephemeral بودن storage معمولی:
  https://huggingface.co/docs/hub/spaces-storage

### Oracle

- Always Free و شرایط ثبت‌نام:
  https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier.htm

### Cloudflare

- قیمت Workers:
  https://developers.cloudflare.com/workers/platform/pricing/
- D1:
  https://developers.cloudflare.com/d1/
- R2:
  https://developers.cloudflare.com/r2/
- Cron Triggers:
  https://developers.cloudflare.com/workers/configuration/cron-triggers/

### ClawCloud Run

- صفحه‌ای که در زمان بررسی 502 داد؛ برای بررسی مجدد، نه ادعای تأییدشده:
  https://run.claw.cloud/pricing

## نتیجه برای تصمیم‌گیری

برای دمو، Railway Free فقط با پذیرش خواب، cold start، احتمال توقف ماهانه، ظرفیت کم، یادآور غیرقابل‌اعتماد و مسئولیت بکاپ بیرونی قابل آزمایش است. برای بیمار و نوبت واقعی، گزینهٔ درست PaaS یا VPS پولی با دیسک ماندگار، یک پروسهٔ always-on، زمان‌بندی قابل‌اعتماد و بکاپ بیرونی است. تونل لپ‌تاپ نیز شرط استقلال از لپ‌تاپ را برآورده نمی‌کند.
