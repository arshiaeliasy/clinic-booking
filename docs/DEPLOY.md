# راه‌اندازی سایت

سه سناریو دارید. سناریوی ۱ برای شروع کافی است؛ ۲ برای شبکهٔ مطب و ۳ برای دسترسی عمومی.

---

## سناریو ۱ — روی همان کامپیوتر مطب (۵ دقیقه)

**پیش‌نیاز:** Node.js نسخهٔ ۲۲.۵ یا بالاتر؛ این حداقلِ اعلام‌شده در `package.json` است. برای انتخاب نسخهٔ پشتیبانی‌شده، [فهرست رسمی انتشارهای Node.js](https://nodejs.org/en/about/previous-releases) را ببینید. Node 24 انتخاب پیشنهادی این راهنما و تصویر Docker فعلی است، نه حداقل اجباری پروژه.

1. پوشهٔ پروژه را روی درایو `D:` یا مسیر غیر از Desktop بگذارید (مثلاً `D:\clinic`).
2. دوبار روی `start.bat` کلیک کنید. یک پنجرهٔ سیاه باز می‌شود:
   ```text
   › سایت بیماران : http://127.0.0.1:4321/
   › پنل مدیریت  : http://127.0.0.1:4321/admin
   ```
3. مرورگر را باز کنید → <http://127.0.0.1:4321/>
4. پنل مدیریت → رمز `Arshia1385` (اجرای محلی) → **همان لحظه رمز را عوض کنید** (تنظیمات مطب → تغییر رمز).
5. در تنظیمات: شمارهٔ تلفن، آدرس و ساعات کاری را کامل کنید.

> این پنجره باید باز بماند. برای اجرای خودکار با روشن‌شدن ویندوز، بخش [سرویس ویندوز](#سرویس-ویندوز-اختیاری) را ببینید.

---

## سناریو ۲ — شبکهٔ مطب (منشی و پزشک از دستگاه دیگر)

1. روی فایل `start-network.bat` دوبار کلیک کنید.
2. آدرس نمایش‌داده‌شده را در دستگاه‌های دیگر همان Wi‑Fi باز کنید: `http://192.168.x.x:4321`
   (IP کامپیوتر مطب با دستور `ipconfig` مشخص می‌شود.)
3. اگر ویندوز پرسید، برای Node.js در «شبکه‌های خصوصی» اجازهٔ دسترسی بدهید.
4. برای اینکه IP ثابت بماند، در تنظیمات مودم برای این کامپیوتر **IP رزرو شده** تعریف کنید.

نکتهٔ امنیتی: در این حالت سایت فقط داخل شبکهٔ مطب است و از اینترنت دیده نمی‌شود — امن‌ترین گزینه اگر
فقط می‌خواهید منشی/پزشک دسترسی داشته باشند و خودتان نوبت‌های تلفنی را ثبت کنید.

---

## سناریو ۳ — اینترنت (لینک عمومی برای بیماران)

برای اجرای **آزمایشی** روی Railway و تنظیم Volume، Variables، Healthcheck و بکاپ، راهنمای جداگانهٔ [`RAILWAY.md`](RAILWAY.md) را ببینید. plan، اعتبار، واجدشرایط‌بودن، منابع و قواعد نگهداری داده را پیش از انتشار از مستندات رسمی و dashboard حساب خودتان بررسی کنید؛ این مسیر تضمین uptime یا جایگزین بکاپ بیرونی نیست.

برای اینکه بیماران از خانه نوبت بگیرند، به این موارد نیاز دارید:

| مورد | هزینه | توضیح |
| --- | --- | --- |
| دامنه | سالانه؛ از ثبت‌کننده استعلام کنید | مثلاً `dr-elyasi.ir` (ثبت از nic.ir یا نمایندگی‌ها) |
| سرور | ماهانه و وابسته به منابع/منطقه | VPS کوچک یا سرور ابری ایرانی/خارجی؛ قیمت فعلی را بپرسید |
| گواهی SSL/TLS | خود گواهی [Let's Encrypt](https://letsencrypt.org/) رایگان اعلام شده است | کنترل دامنه لازم است؛ ابزار، میزبانی، نگهداری یا سرویس managed ممکن است هزینهٔ جدا داشته باشند |
| پیامک واقعی | جدا از سرور و دامنه | هزینهٔ خط/اعتبار و هر پیام را از provider بگیرید؛ بدون آن ورود OTP بیمار در production کار نمی‌کند |

> ⚠️ **HTTPS الزامی است** — اطلاعات تماس بیماران روی HTTP معمولی رمزنگاری نمی‌شود.

### گام‌به‌گام روی VPS (لینوکس Ubuntu/Debian)

```bash
# ۱) نصب Node.js 24؛ انتخاب این راهنما، نه حداقل اجباری engine
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs nginx certbot python3-certbot-nginx

# ۲) کپی پروژه
sudo mkdir -p /opt/clinic && sudo chown $USER /opt/clinic
# فایل‌ها را با scp/WinSCP به /opt/clinic بریزید
cd /opt/clinic

# ۳) کاربر سرویس و مجوزها؛ clinic.service با User=clinic اجرا می‌شود
sudo useradd --system --home-dir /opt/clinic --shell /usr/sbin/nologin clinic
sudo chown -R root:clinic /opt/clinic
sudo chmod -R u=rwX,g=rX,o= /opt/clinic
sudo install -d -o clinic -g clinic -m 750 /opt/clinic/data
sudo chown -R clinic:clinic /opt/clinic/data

# ۴) سرویس systemd (فایل deploy/clinic.service را ببینید)
sudo cp deploy/clinic.service /etc/systemd/system/clinic.service
sudo systemctl daemon-reload
sudo systemctl enable --now clinic
systemctl status clinic --no-pager

# ۵) Nginx (فایل deploy/nginx.conf را ببینید)
sudo cp deploy/nginx.conf /etc/nginx/sites-available/clinic
sudo ln -s /etc/nginx/sites-available/clinic /etc/nginx/sites-enabled/
sudo sed -i 's/example.com/dr-elyasi.ir/g' /etc/nginx/sites-available/clinic
sudo nginx -t && sudo systemctl reload nginx

# ۶) گواهی HTTPS
sudo certbot --nginx -d dr-elyasi.ir -d www.dr-elyasi.ir
```

این دستورها برای نصب تازه‌اند. `data/` را فقط کاربر `clinic` می‌نویسد و بقیهٔ فایل‌های پروژه متعلق به root می‌مانند. اگر `clinic` یا `data/` از قبل وجود دارد، به‌جای اجرای کورکورانهٔ دستورها، مالکیت و مجوز فعلی را بررسی کنید. `deploy/clinic.service` نیز اجازهٔ نوشتن را با `ReadWritePaths=/opt/clinic/data` به همین پوشه محدود می‌کند؛ پس مسیرهای داده را بیرون از آن نگذارید، مگر اینکه سرویس را آگاهانه تغییر دهید.

اکنون سایت روی `https://dr-elyasi.ir` و پنل روی `https://dr-elyasi.ir/admin` در دسترس است.

**مهم:** چون پشت Nginx هستید، متغیر `TRUST_PROXY=1` را در سرویس تنظیم کنید (در فایل `clinic.service` هست)
تا محدودیت نرخ و قفل ورود بر اساس IP واقعی کار کند.

**رمز اولیهٔ پنل روی سرور:** سرویس با `NODE_ENV=production` اجرا می‌شود، پس اگر `ADMIN_PASSWORD`
را ست نکنید سرور خودش رمز تصادفی می‌سازد و **یک‌بار** در لاگ چاپ می‌کند. آن را این‌گونه ببینید:

```bash
sudo journalctl -u clinic --no-pager | grep "رمز تصادفی"
```

یا از ابتدا رمز خودتان را در سرویس بدهید: `Environment=ADMIN_PASSWORD=یک-رمز-قوی-و-یکتا`. این Variable فقط هنگام seed دیتابیس تازه مصرف می‌شود و رمز DB موجود را عوض نمی‌کند؛ آن را در مخزن ننویسید و پس از ساخت admin و ورود موفق، آن را از محیط اجرا بردارید. در هر دو روش، تغییر رمز در اولین ورود اجباری است.

در production مقدار `CLINIC_TEST_MODE=0` بگذارید. حالت تست یا `SMS_OUTBOX_PATH` ارسال واقعی را فعال نمی‌کند. برای ورود OTP بیمار باید SMS واقعی را در پنل فعال و با شمارهٔ خودتان تست کنید؛ در production، SMS خاموش یا ارسال ناموفق با `503` متوقف می‌شود و کد آزمایشی در پاسخ برنمی‌گردد. راهنما: [`RAILWAY.md`](RAILWAY.md#۷-پیامک-واقعی-از-پنل-مطب-نه-variable-ساختگی) و [`SMS.md`](SMS.md).

### گزینه جایگزین: هاست اشتراکی ایرانی (PaaS)

اگر با لینوکس راحت نیستید، سرویس‌هایی مثل **Liara**، **آروان‌کلود** یا **پارس‌پک** می‌توانند اپ Node.js را
مستقیم اجرا کنند. کافی است فایل‌های پروژه را آپلود کنید و دستور اجرا را `node server/index.js` بگذارید.
برای دیتابیس، پوشهٔ `data/` باید روی دیسک ماندگار (persistent) باشد — این را حتماً از پشتیبانی سرویس بپرسید،
وگرنه با هر بازنشر نوبت‌ها پاک می‌شوند. دستور اجرا `node server/index.js` است؛ Node 24 انتخاب این راهنماست و حداقل engine پروژه `22.5` است. مسیرهای `CLINIC_DB`، `BACKUP_DIR`، `SMS_OUTBOX_PATH` و `UPLOAD_DIR` را روی همان دیسک ماندگار بگذارید، `HOST=0.0.0.0` و `CLINIC_TEST_MODE=0` را تنظیم کنید و `PORT` تزریق‌شدهٔ سرویس را با عدد ثابت بازنویسی نکنید.

### بدون خرید سرور، فقط برای تست

اگر می‌خواهید همین حالا لینکی برای آزمایش بفرستید:

```bash
# cloudflared (رایگان، بدون نیاز به IP عمومی)
cloudflared tunnel --url http://127.0.0.1:4321
```

یک آدرس `https://xxx.trycloudflare.com` می‌دهد. برای استفادهٔ واقعی از بیماران مناسب نیست
(با بستن تونل قطع می‌شود).

---

## سرویس ویندوز (اختیاری)

اگر می‌خواهید بعد از ری‌استارت خودکار بالا بیاید:

1. ابزار [NSSM](https://nssm.cc/) را دانلود کنید.
2. `nssm install ClinicBooking` → Path: مسیر `node.exe`، Arguments: `server\index.js`، Startup directory: پوشهٔ پروژه.
3. `nssm set ClinicBooking AppEnvironmentExtra PORT=4321 HOST=0.0.0.0`
4. `nssm start ClinicBooking`

---

## چک‌لیست قبل از استفادهٔ واقعی

- [ ] رمز پیش‌فرض پنل عوض شده
- [ ] شمارهٔ تلفن و آدرس در تنظیمات کامل است
- [ ] ساعات کاری و روزهای فعال درست است
- [ ] یک نوبت آزمایشی گرفته و لغو شده تا همه‌چیز بررسی شود
- [ ] `CLINIC_TEST_MODE=0` است؛ SMS واقعی و ورود OTP با شمارهٔ خودتان تست شده‌اند
- [ ] در حالت اینترنتی: HTTPS فعال است و آدرس `http://` به `https://` هدایت می‌شود
- [ ] از دیتابیس بکاپ سالم گرفته و بازیابی آن در محیط جدا تست شده؛ پیوست‌ها و outbox هم جداگانه بکاپ دارند
- [ ] یک نسخهٔ رمزنگاری‌شده بیرون از سرور نگه داشته می‌شود و فضای دیسک پایش می‌شود
- [ ] `robots.txt` و `noindex` پنل بررسی شده
- [ ] **دامنهٔ سایت** در پنل → تنظیمات مطب → کارت سئو وارد شده
- [ ] `https://دامنهٔ-شما/sitemap.xml` باز می‌شود و `robots.txt` آدرس کامل sitemap را دارد
- [ ] کد تأیید **Google Search Console** در کارت سئو ثبت و sitemap ارسال شده
- [ ] **پروفایل کسب‌وکار گوگل** مطب ثبت و تأیید شده (راهنما: [SEO.md](SEO.md))

---

## دیده‌شدن در گوگل پس از انتشار

۱. مطمئن شوید سایت روی **دامنهٔ اختصاصی با HTTPS** بالا آمده است.
۲. در پنل → تنظیمات مطب → کارت «سئو و دیده‌شدن در گوگل»:
   - دامنهٔ نهایی را وارد کنید (مثل `https://drellyasi.ir`).
   - کد تأیید Search Console را بگذارید و ذخیره کنید.
   - چک‌لیست را کامل کنید تا نمرهٔ آمادگی بالا برود (نام، تلفن، مختصات، پرسش‌های متداول).
۳. `sitemap.xml` را در Search Console ثبت و برای صفحهٔ اصلی «درخواست نمایه‌سازی» بزنید
   (نشانی `https://دامنهٔ-شما/sitemap.xml` — همهٔ ۱۳ صفحهٔ سایت در آن هست).
۴. پروفایل گوگل کسب‌وکار مطب را ثبت و تأیید کنید (مهم‌ترین عامل برای «مطب دکتر الیاسی»).
۵. از بیماران راضی بخواهید در گوگل‌مپ نظر بدهند و نظرات سایت را از پنل تأیید کنید.
۶. در فایل سرویس (systemd یا pm2) این متغیرها را متناسب با دامنهٔ خودتان بگذارید. `ALLOWED_HOSTS`
   فقط انتخاب Host برای canonical/sitemap را محدود می‌کند و درخواست را رد نمی‌کند؛ firewall یا
   allowlist عمومی Host نیست. `PUBLIC_ORIGIN` باید origin کامل HTTPS بدون مسیر باشد:

```ini
Environment=ALLOWED_HOSTS=drellyasi.ir,www.drellyasi.ir
Environment=PUBLIC_ORIGIN=https://drellyasi.ir
Environment=TRUST_PROXY=1
Environment=CLINIC_TEST_MODE=0
Environment=CLINIC_DB=/opt/clinic/data/clinic.db
Environment=BACKUP_DIR=/opt/clinic/data/backups
Environment=SMS_OUTBOX_PATH=/opt/clinic/data/sms-outbox.log
Environment=UPLOAD_DIR=/opt/clinic/data/uploads
# اختیاری: محدودکردن پنل به شبکهٔ مطب
Environment=ADMIN_IP_ALLOWLIST=127.0.0.1,192.168.1.10
```

پس از ویرایش `clinic.service` یا هر یک از این Variableها، تعریف سرویس و فرایند را به‌روز کنید:

```bash
sudo systemctl daemon-reload
sudo systemctl restart clinic
```

در pm2 نیز فرایند را با محیط جدید restart کنید.

۷. **بکاپ و پایش**: نگهداری برنامه هر ۱۰ دقیقه بررسی می‌شود و اگر بکاپ همان روز نباشد و تنظیم آن فعال باشد،
   در `data/backups/` نسخه می‌سازد (نگه‌داری پیش‌فرض ۳۰ نسخه). این بکاپ روی همان دیسک است و پیوست‌ها
   و outbox را شامل نمی‌شود؛ هر سه را در بکاپ بیرونی بگیرید و restore را در محیط جدا تست کنید.
   برای پایش، `/api/health` را در UptimeRobot ثبت کنید و
   در صورت نیاز `monitoring.alertWebhook` را در تنظیمات (کلید `monitoring`) به یک وب‌هوک هشدار بدهید.

### تفاوت بکاپ دیتابیس با بکاپ کامل داده

بکاپ داخلی برنامه فقط با `VACUUM INTO` یک فایل SQLite می‌سازد و در `BACKUP_DIR` نگه می‌دارد. این فایل
**پیوست‌های `UPLOAD_DIR` و فایل متنی `SMS_OUTBOX_PATH` را شامل نمی‌شود**. outbox نیز فقط لاگ است، نه صف
قابل‌اعتماد ارسال مجدد؛ ممکن است شماره، متن پیام و OTP داشته باشد و باید خارج ریشهٔ عمومی، با دسترسی محدود
و در سیاست بکاپ/بازیابی لحاظ شود. بکاپ کامل دیسک یا Volume را جدا از بکاپ داخلی SQLite برنامه‌ریزی کنید و
از هر مجموعه نسخهٔ رمزنگاری‌شدهٔ بیرونی با دسترسی محدود نگه دارید.

الگوی زیر فقط برای **تست بازیابی روی یک کپی ایزوله** است و روی سرویس واقعی اجرا نشده است. پیش از هر
بازیابی واقعی، زمان بکاپ، مالکیت/مجوزها و نسخهٔ فعلی را بررسی کنید؛ سرویس را متوقف کنید تا دو writer روی
یک دیتابیس نداشته باشید. جایگزین‌کردن دیتابیس به‌تنهایی پیوست‌ها یا outbox را بازیابی نمی‌کند.

```bash
# نام‌ها نمونه‌اند؛ ابتدا مسیر واقعی بکاپ و پوشهٔ جداگانهٔ آزمایشی را تعیین کنید.
RESTORE_TEST=/opt/clinic-restore-test
sudo install -d -o clinic -g clinic -m 750 "$RESTORE_TEST"
sudo install -o clinic -g clinic -m 600 /opt/clinic/data/backups/clinic-YYYYMMDD-HHMM.db "$RESTORE_TEST/clinic.db"

# بررسی فایل کپی؛ کنترل وجود فایل از ساختن ناخواستهٔ DB خالی جلوگیری می‌کند.
# خروجی مورد انتظار integrity_check مقدار ok است.
sudo -u clinic node --input-type=module -e "import { existsSync } from 'node:fs'; import { DatabaseSync } from 'node:sqlite'; const file = process.argv[1]; if (!existsSync(file)) throw new Error('Backup file not found: ' + file); const db = new DatabaseSync(file); try { db.exec('PRAGMA query_only = ON'); const rows = db.prepare('PRAGMA integrity_check').all(); console.log(rows); if (rows.length !== 1 || rows[0].integrity_check !== 'ok') process.exitCode = 1; } finally { db.close(); }" -- "$RESTORE_TEST/clinic.db"
```

این دستور با حداقل engine اعلام‌شده سازگار است و از گزینهٔ `readOnly` که در Node 22.5 وجود ندارد استفاده نمی‌کند. `PRAGMA query_only` مانع تغییر داده از همین اتصال می‌شود، اما معادل بازکردن فایل در سطح سیستم‌عامل به‌صورت read-only نیست؛ بنابراین فقط روی کپی ایزوله اجرا شود. بررسی خروجی نیز مقدار `ok` را برای exit status لحاظ می‌کند.

برای تست کامل، پیوست‌های همان زمان را نیز در یک `UPLOAD_DIR` آزمایشی جدا قرار دهید و اجرای جدا را با
`CLINIC_DB` و سایر مسیرهای آزمایشی انجام دهید؛ بدون اتصال به داده یا ارسال پیامک واقعی. موفقیت
`integrity_check` به‌تنهایی صحت منطق برنامه یا کامل‌بودن همهٔ فایل‌ها را ثابت نمی‌کند. برای restore واقعی
از رویهٔ تأییدشدهٔ مسئول فنی و نسخهٔ پشتیبان تازه استفاده کنید، نه آزمایش کورکورانهٔ دستورها.

۸. تصویر پیش‌نمایش و آیکون‌ها در مخزن پروژه هستند؛ اگر نام پزشک/آدرس را عوض کردید،
   با این دو دستور دوباره بسازید:

```bash
npm run og-image   # تصویر ۱۲۰۰×۶۳۰ (نیازمند Chrome با پورت ۹۲۲۲)
npm run icons      # آیکون‌های PWA و اپل (نیازمند Python + Pillow)
```

> راهنمای کامل و زمان‌بندی واقع‌بینانه: [`docs/SEO.md`](SEO.md)

---

## عیب‌یابی راه‌اندازی

| مشکل | راه‌حل |
| --- | --- |
| پنجرهٔ `start.bat` سریع بسته می‌شود | `cmd` را در پوشهٔ پروژه باز کنید و `node server/index.js` را دستی اجرا کنید تا پیام خطا را ببینید |
| `node` شناخته نمی‌شود | Node.js نصب نیست یا پنجرهٔ cmd قدیمی است؛ پنجره را ببندید و باز کنید |
| از موبایل باز نمی‌شود | فایروال ویندوز برای Node.js در شبکهٔ خصوصی مسدود است؛ `start-network.bat` را اجرا و اجازه بدهید |
| پورت ۴۳۲۱ اشغال است | برنامه حداکثر ۱۰ پورت بعدی را امتحان می‌کند؛ پورت واقعی را از خروجی بخوانید و علت اشغال را برطرف کنید. پشت Nginx یا healthcheck به این جابه‌جایی تکیه نکنید، چون مقصد پروکسی/بررسی ثابت است |
| پشت Nginx خطای ۵۰۲ | `systemctl status clinic`؛ احتمالاً `HOST=127.0.0.1` و `PORT` درست تنظیم نشده |
| کوکی ورود کار نمی‌کند | `TRUST_PROXY=1` تنظیم نشده یا `X-Forwarded-Proto` در Nginx نیست |
| دیتابیس قفل شده | سرور را ببندید و دوباره اجرا کنید؛ دو نسخهٔ هم‌زمان پورت یکسان اجرا نکنید |

---

## مسیر فایل‌های مهم

```text
server/index.js        اجرای سرور
data/clinic.db         دیتابیس (بکاپ بگیرید)
data/backups/          فقط بکاپ‌های SQLite داخلی
data/uploads/          پیوست‌ها؛ خارج ریشهٔ عمومی و نیازمند بکاپ جدا
data/sms-outbox.log    لاگ حساس پیامک؛ نه صف ارسال و نه بخشی از بکاپ SQLite
deploy/nginx.conf      کانفیگ Nginx
deploy/clinic.service  سرویس systemd
deploy/ecosystem.config.cjs  کانفیگ pm2 (جایگزین systemd)
```
