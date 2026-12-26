/** تنظیمات مطب: اطلاعات، ساعت کاری، قوانین رزرو، انواع ویزیت، خدمات و رمز عبور */
import { api } from '../core/api.js';
import { $, $$, fa, icon, toast, escapeHtml, setBusy } from '../core/ui.js';
import { loadSettings } from './shared.js';
import { WEEKDAYS } from '/js/lib/jalali.js';

const pad = (n) => String(n).padStart(2, '0');
const toTimeValue = (minutes) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

export async function renderSettings(host, ctx = {}) {
  ctx.setSub?.('مدیریت اطلاعات مطب، ساعت کاری و قوانین نوبت‌دهی');

  let s;
  try {
    s = await loadSettings(true);
  } catch (err) {
    host.innerHTML = `<div class="empty">${icon('alert')}<div>${escapeHtml(err.message)}</div></div>`;
    return;
  }

  const { clinic, schedule, booking, visitTypes, services, mustChangePassword } = s;
  const sms = s.sms || { enabled: false, provider: 'console', templates: {} };
  const reviews = s.reviews || {};
  const seo = s.seo || {};
  const reminders = s.reminders || {};
  const automation = s.automation || {};
  const holidays = s.holidays || {};
  const backup = s.backup || {};
  const finance = s.finance || {};
  const kurdish = s.kurdish || {};

  host.innerHTML = `
    ${
      mustChangePassword
        ? `<div class="card card-pad" data-password-warning style="border-color:rgba(217,164,65,.4);background:rgba(217,164,65,.08)">
             <div class="row gap-10">${icon('alert')}<div>
               <b>رمز عبور پیش‌فرض هنوز تغییر نکرده است.</b>
               <div class="text-xs" style="color:var(--text-dim)">برای امنیت نوبت‌های بیماران، در بخش «تغییر رمز عبور» پایین صفحه رمز جدید تعیین کنید.</div>
             </div></div>
           </div>`
        : ''
    }

    <div class="card card-pad">
      <div class="card-head">
        <div class="card-title">اطلاعات مطب و پزشک</div>
        <button class="btn btn-primary btn-sm" id="saveClinic">${icon('check')} ذخیره</button>
      </div>
      <div class="form-grid">
        <div class="field"><label>نام پزشک</label><input class="input" id="cName" value="${escapeHtml(clinic.doctorName)}" /></div>
        <div class="field"><label>تخصص</label><input class="input" id="cSpecialty" value="${escapeHtml(clinic.specialty)}" /></div>
        <div class="field span-2"><label>شعار / عنوان کوتاه</label><input class="input" id="cTagline" value="${escapeHtml(clinic.tagline)}" /></div>
        <div class="field span-2"><label>آدرس مطب</label><input class="input" id="cAddress" value="${escapeHtml(clinic.address)}" /></div>
        <div class="field"><label>شهر</label><input class="input" id="cCity" value="${escapeHtml(clinic.city || '')}" /></div>
        <div class="field"><label>تلفن مطب</label><input class="input" id="cPhone" value="${escapeHtml(clinic.phone || '')}" dir="ltr" style="text-align:left" /></div>
        <div class="field"><label>واتساپ</label><input class="input" id="cWhatsapp" value="${escapeHtml(clinic.whatsapp || '')}" dir="ltr" style="text-align:left" /></div>
        <div class="field"><label>اینستاگرام</label><input class="input" id="cInstagram" value="${escapeHtml(clinic.instagram || '')}" dir="ltr" style="text-align:left" /></div>
        <div class="field"><label>عرض جغرافیایی (latitude)</label><input class="input" id="cLat" value="${escapeHtml(String(clinic.latitude ?? ''))}" dir="ltr" style="text-align:left" placeholder="36.7005007" /></div>
        <div class="field"><label>طول جغرافیایی (longitude)</label><input class="input" id="cLng" value="${escapeHtml(String(clinic.longitude ?? ''))}" dir="ltr" style="text-align:left" placeholder="45.1398128" /></div>
        <div class="field span-2">
          <span class="field-hint">
            برای نقشهٔ دقیق: در گوگل‌مپ روی محل دقیق مطب راست‌کلیک کنید؛ اولین عدد «عرض» و دومین عدد «طول» است.
            همان دو عدد را اینجا وارد کنید تا سنجاق نقشه روی درِ مطب بیفتد.
          </span>
        </div>
        <div class="field span-2"><label>معرفی مطب</label><textarea class="textarea" id="cAbout" rows="3">${escapeHtml(clinic.about)}</textarea></div>
        <div class="field span-2">
          <label>سوابق (هر خط یک مورد)</label>
          <textarea class="textarea" id="cCredentials" rows="3">${escapeHtml((clinic.credentials || []).join('\n'))}</textarea>
        </div>
        <div class="field span-2">
          <label>بیمه‌های مورد قبول (هر خط یک مورد)</label>
          <textarea class="textarea" id="cInsurance" rows="2">${escapeHtml((clinic.insurance || []).join('\n'))}</textarea>
        </div>
      </div>
    </div>

    <div class="settings-grid">
      <div class="card card-pad">
        <div class="card-head">
          <div class="card-title">ساعت کاری</div>
          <button class="btn btn-primary btn-sm" id="saveSchedule">${icon('check')} ذخیره</button>
        </div>

        <div class="field" style="margin-bottom:14px">
          <label>روزهای فعال</label>
          <div class="days-picker" id="daysPicker">
            ${WEEKDAYS.map(
              (w, i) =>
                `<button type="button" class="day-chip${(schedule.workDays || []).includes(i) ? ' is-on' : ''}" data-day="${i}">${w}</button>`
            ).join('')}
          </div>
        </div>

        <div class="form-grid">
          <div class="field"><label>شروع کار</label><input class="input" type="time" id="sStart" value="${toTimeValue(schedule.startMinute)}" /></div>
          <div class="field"><label>پایان کار</label><input class="input" type="time" id="sEnd" value="${toTimeValue(schedule.endMinute)}" /></div>
          <div class="field span-2">
            <label>مدت هر نوبت</label>
            <select class="select" id="sSlot">
              ${[10, 15, 20, 30, 45, 60]
                .map((m) => `<option value="${m}" ${schedule.slotMinutes === m ? 'selected' : ''}>${fa(m)} دقیقه</option>`)
                .join('')}
            </select>
          </div>
        </div>
      </div>

      <div class="card card-pad">
        <div class="card-head">
          <div class="card-title">قوانین رزرو آنلاین</div>
          <button class="btn btn-primary btn-sm" id="saveBooking">${icon('check')} ذخیره</button>
        </div>

        <div class="form-grid">
          <div class="field">
            <label>حداکثر روز آینده</label>
            <input class="input" type="number" min="1" max="180" id="bMax" value="${booking.maxAdvanceDays}" />
            <span class="field-hint">تا چند روز آینده امکان رزرو باشد</span>
          </div>
          <div class="field">
            <label>حداقل فاصله (دقیقه)</label>
            <input class="input" type="number" min="0" max="720" id="bNotice" value="${booking.minNoticeMinutes}" />
            <span class="field-hint">نوبت‌های نزدیک‌تر از این زمان قابل رزرو نیستند</span>
          </div>
          <div class="span-2 stack gap-8">
            <label class="check"><input type="checkbox" id="bOnline" ${booking.acceptOnline !== false ? 'checked' : ''} /> رزرو آنلاین فعال باشد</label>
            <label class="check"><input type="checkbox" id="bSameDay" ${booking.allowSameDay !== false ? 'checked' : ''} /> رزرو برای همان روز مجاز باشد</label>
            <label class="check"><input type="checkbox" id="bNc" ${booking.requireNationalCode !== false ? 'checked' : ''} /> کد ملی الزامی باشد</label>
            <label class="check"><input type="checkbox" id="bMove" ${booking.allowReschedule !== false ? 'checked' : ''} /> بیمار بتواند نوبت را جابه‌جا کند</label>
            <label class="check"><input type="checkbox" id="bIntake" ${booking.requireIntake ? 'checked' : ''} /> فرم پیش از ویزیت در پیامک پیشنهاد شود</label>
          </div>
          <div class="field">
            <label>حداکثر تعداد جابه‌جایی</label>
            <input class="input" type="number" min="0" max="10" id="bMoves" value="${Number(booking.maxReschedules ?? 2)}" />
          </div>
          <div class="field span-2">
            <label>متن آماده‌سازی مراجعه (در پیامک و صفحهٔ موفقیت)</label>
            <textarea class="textarea" id="bPrep" rows="2">${escapeHtml(booking.prepNote || '')}</textarea>
          </div>
        </div>
      </div>
    </div>

    <div class="settings-grid">
      <div class="card card-pad">
        <div class="card-head">
          <div class="card-title">انواع ویزیت</div>
          <button class="btn btn-sm" id="addType">${icon('plus')} افزودن</button>
        </div>
        <div id="typesHost" class="stack gap-8"></div>
        <button class="btn btn-primary btn-block" id="saveTypes" style="margin-top:14px">${icon('check')} ذخیرهٔ انواع ویزیت</button>
      </div>

      <div class="card card-pad">
        <div class="card-head">
          <div class="card-title">خدمات مطب</div>
          <button class="btn btn-sm" id="addService">${icon('plus')} افزودن</button>
        </div>
        <div id="servicesHost" class="stack gap-8"></div>
        <button class="btn btn-primary btn-block" id="saveServices" style="margin-top:14px">${icon('check')} ذخیرهٔ خدمات</button>
      </div>
    </div>

    <div class="card card-pad" id="smsCard">
      <div class="card-head">
        <div class="card-title">پیامک — اطلاع‌رسانی رزرو و کد ورود بیمار</div>
        <button class="btn btn-primary btn-sm" id="saveSms">${icon('check')} ذخیره</button>
      </div>

      <div class="form-grid">
        <div class="field span-2">
          <label class="check"><input type="checkbox" id="smsEnabled" ${sms.enabled ? 'checked' : ''} /> ارسال واقعی پیامک فعال باشد</label>
          <span class="field-hint">
            تا وقتی خاموش است، پیام‌ها فقط در تاریخچه ثبت می‌شوند (حالت آزمایشی) و کد ورود بیمار در سایت نمایش داده می‌شود.
          </span>
        </div>

        <div class="field">
          <label>سرویس‌دهنده</label>
          <select class="select" id="smsProvider">
            ${[
              ['console', 'بدون سرویس (آزمایشی)'],
              ['kavenegar', 'کاوه‌نگار'],
              ['smsir', 'SMS.ir'],
              ['melipayamak', 'ملی‌پیامک'],
              ['webhook', 'Webhook سفارشی'],
            ]
              .map(([v, l]) => `<option value="${v}" ${sms.provider === v ? 'selected' : ''}>${l}</option>`)
              .join('')}
          </select>
        </div>

        <div class="field">
          <label>کلید API</label>
          <input class="input" id="smsApiKey" dir="ltr" style="text-align:left" value="${escapeHtml(sms.apiKey || '')}" placeholder="${sms.hasApiKey ? 'ذخیره شده' : 'کلید سرویس'}" />
        </div>

        <div class="field">
          <label>شمارهٔ خط فرستنده</label>
          <input class="input" id="smsSender" dir="ltr" style="text-align:left" value="${escapeHtml(sms.sender || '')}" placeholder="10004346" />
        </div>

        <div class="field">
          <label>شمارهٔ دریافت اطلاع رزرو</label>
          <input class="input" id="smsNotify" dir="ltr" style="text-align:left" value="${escapeHtml(sms.notifyMobile || '')}" placeholder="0912..." />
          <span class="field-hint">هر رزرو جدید به این شماره پیامک می‌شود (مطب یا منشی).</span>
        </div>

        <div class="field span-2">
          <label class="check"><input type="checkbox" id="smsConfirm" ${sms.sendConfirmation !== false ? 'checked' : ''} /> پیام تأیید برای خود بیمار ارسال شود</label>
        </div>

        <div class="field span-2">
          <label>آدرس Webhook (فقط برای سرویس webhook)</label>
          <input class="input" id="smsWebhook" dir="ltr" style="text-align:left" value="${escapeHtml(sms.webhookUrl || '')}" placeholder="https://example.com/sms" />
        </div>
      </div>

      <div class="form-section-title" style="margin-top:14px">قالب پیام‌ها</div>
      <div class="form-grid">
        <div class="field span-2">
          <label>کد ورود بیمار</label>
          <textarea class="textarea" id="tplOtp" rows="2">${escapeHtml(sms.templates?.otp || '')}</textarea>
        </div>
        <div class="field span-2">
          <label>تأیید نوبت برای بیمار</label>
          <textarea class="textarea" id="tplBooking" rows="3">${escapeHtml(sms.templates?.booking || '')}</textarea>
        </div>
        <div class="field span-2">
          <label>اطلاع رزرو برای مطب</label>
          <textarea class="textarea" id="tplClinic" rows="3">${escapeHtml(sms.templates?.clinic || '')}</textarea>
        </div>
        <div class="field span-2">
          <label>یادآوری نوبت (با لینک تأیید)</label>
          <textarea class="textarea" id="tplReminder" rows="4">${escapeHtml(sms.templates?.reminder || '')}</textarea>
        </div>
        <div class="field span-2">
          <label>خط تأیید/لغو داخل پیام یادآوری</label>
          <textarea class="textarea" id="tplConfirmLine" rows="3">${escapeHtml(sms.confirmLineTemplate || '')}</textarea>
        </div>
        <div class="field span-2">
          <label>پیامک لغو نوبت</label>
          <textarea class="textarea" id="tplCancelled" rows="3">${escapeHtml(sms.templates?.cancelled || '')}</textarea>
        </div>
        <div class="field span-2">
          <label>پیگیری پس از ویزیت</label>
          <textarea class="textarea" id="tplPostop" rows="3">${escapeHtml(sms.templates?.postop || '')}</textarea>
        </div>
        <div class="field span-2">
          <label>دعوت به ویزیت کنترل</label>
          <textarea class="textarea" id="tplRecall" rows="3">${escapeHtml(sms.templates?.recall || '')}</textarea>
        </div>
        <div class="field span-2">
          <label>پیشنهاد نوبت آزادشده (لیست انتظار)</label>
          <textarea class="textarea" id="tplWaitlist" rows="3">${escapeHtml(sms.templates?.waitlist || '')}</textarea>
        </div>
      </div>
      <p class="field-hint">متغیرها: {doctor} {name} {age} {mobile} {jalali} {time} {complaint} {tracking} {code} {link} {confirmLink} {cancelLink} {confirmLine} {text}</p>

      <div class="row wrap gap-8" style="margin-top:14px">
        <input class="input" id="smsTestTo" dir="ltr" style="text-align:left;max-width:200px" placeholder="شمارهٔ آزمایشی" value="${escapeHtml(sms.notifyMobile || '')}" />
        <button class="btn btn-sm btn-soft" id="testSms">${icon('shield')} ارسال آزمایشی</button>
        <button class="btn btn-sm btn-ghost" id="refreshSmsLog">${icon('refresh')} تاریخچهٔ پیامک</button>
      </div>
      <div id="smsLogBox" style="margin-top:12px"></div>
    </div>

    <div class="settings-grid">
      <div class="card card-pad" id="reviewsCard">
        <div class="card-head">
          <div class="card-title">نظرات و امتیاز بیماران</div>
          <button class="btn btn-primary btn-sm" id="saveReviews">${icon('check')} ذخیره</button>
        </div>

        <label class="check"><input type="checkbox" id="rvEnabled" ${reviews.enabled !== false ? 'checked' : ''} /> بخش نظرات در سایت فعال باشد</label>
        <label class="check" style="margin-top:8px"><input type="checkbox" id="rvAuto" ${reviews.autoApprove ? 'checked' : ''} /> نظرات بدون تأیید منتشر شوند (توصیه نمی‌شود)</label>
        <label class="check" style="margin-top:8px"><input type="checkbox" id="rvVerified" ${reviews.showVerifiedBadge !== false ? 'checked' : ''} /> برچسب «بیمار تأییدشده» نمایش داده شود</label>

        <div class="form-grid" style="margin-top:14px">
          <div class="field">
            <label>نمایش نام</label>
            <select class="select" id="rvNameStyle">
              <option value="masked" ${reviews.nameStyle === 'masked' ? 'selected' : ''}>نام + حرف اول فامیل (علی م.)</option>
              <option value="full" ${reviews.nameStyle === 'full' ? 'selected' : ''}>نام و نام خانوادگی کامل</option>
              <option value="anonymous" ${reviews.nameStyle === 'anonymous' ? 'selected' : ''}>بی‌نام (بیمار)</option>
            </select>
          </div>
          <div class="field">
            <label>حداقل طول متن نظر</label>
            <input class="input" type="number" min="3" max="400" id="rvMin" value="${Number(reviews.minLength) || 10}" />
          </div>
        </div>

        <div class="field" style="margin-top:12px">
          <label>پیام تشکر پس از ثبت نظر</label>
          <textarea class="textarea" id="rvThankYou" rows="2">${escapeHtml(reviews.thankYou || '')}</textarea>
        </div>

        <p class="field-hint">
          نظرات جدید در بخش <b>نظرات</b> پنل قرار می‌گیرند تا تأیید یا رد کنید.
          اگر شمارهٔ موبایل نظر با نوبتی در مطب مطابقت داشته باشد، خودکار برچسب «بیمار تأییدشده» می‌گیرد.
        </p>
      </div>

      <div class="card card-pad" id="seoCard">
        <div class="card-head">
          <div class="card-title">سئو و دیده‌شدن در گوگل</div>
          <button class="btn btn-primary btn-sm" id="saveSeo">${icon('check')} ذخیره</button>
        </div>

        <div id="seoReportBox" style="margin-bottom:14px">
          <div class="skeleton" style="height:60px"></div>
        </div>

        <div class="form-grid">
          <div class="field span-2">
            <label>دامنهٔ نهایی سایت</label>
            <input class="input" id="seoSiteUrl" dir="ltr" style="text-align:left" value="${escapeHtml(seo.siteUrl || '')}" placeholder="https://drellyasi.ir" />
            <span class="field-hint">پس از خرید دامنه و اتصال HTTPS، اینجا وارد کنید تا sitemap و canonical درست ساخته شود.</span>
          </div>
          <div class="field span-2">
            <label>کد تأیید Google Search Console</label>
            <input class="input" id="seoVerification" dir="ltr" style="text-align:left" value="${escapeHtml(seo.googleVerification || '')}" placeholder="مقدار content در تگ google-site-verification" />
          </div>
          <div class="field span-2">
            <label>کلمات کلیدی (با کاما جدا کنید)</label>
            <textarea class="textarea" id="seoKeywords" rows="2">${escapeHtml(seo.keywords || '')}</textarea>
          </div>
          <div class="field span-2">
            <label>آدرس تصویر پیش‌نمایش (اختیاری)</label>
            <input class="input" id="seoOgImage" dir="ltr" style="text-align:left" value="${escapeHtml(seo.ogImage || '')}" placeholder="https://.../clinic.jpg" />
          </div>
          <div class="field span-2">
            <label class="check"><input type="checkbox" id="seoIndexable" ${seo.indexable !== false ? 'checked' : ''} /> گوگل اجازهٔ نمایه‌کردن سایت را داشته باشد</label>
            <span class="field-hint">اگر سایت آزمایشی است این گزینه را بردارید تا در گوگل ثبت نشود.</span>
          </div>
        </div>

        <div class="row-between" style="margin-top:14px">
          <div class="form-section-title" style="margin:0">پرسش‌های متداول</div>
          <button class="btn btn-sm" id="addFaq" type="button">${icon('plus')} افزودن پرسش</button>
        </div>
        <div id="faqHost" class="stack gap-8" style="margin-top:10px"></div>
        <p class="field-hint">
          این پرسش‌ها هم در سایت نمایش داده می‌شوند و هم به‌صورت FAQPage به گوگل معرفی می‌گردند — یکی از بهترین
          راه‌ها برای دیده‌شدن در جست‌وجوهای «آدرس مطب…»، «ساعت کاری…» و «نوبت دکتر…».
        </p>

        <div class="row wrap gap-8" style="margin-top:12px">
          <a class="btn btn-sm btn-ghost" id="viewRobots" href="/robots.txt" target="_blank" rel="noopener">robots.txt</a>
          <a class="btn btn-sm btn-ghost" id="viewSitemap" href="/sitemap.xml" target="_blank" rel="noopener">sitemap.xml</a>
          <button class="btn btn-sm btn-soft" id="refreshSeo" type="button">${icon('refresh')} بررسی مجدد</button>
        </div>
      </div>
    </div>

    <div class="settings-grid">
      <div class="card card-pad" id="remindersCard">
        <div class="card-head">
          <div class="card-title"> یادآوری پیامکی و پیگیری خودکار</div>
          <button class="btn btn-primary btn-sm" id="saveReminders">${icon('check')} ذخیره</button>
        </div>

        <label class="check"><input type="checkbox" id="rmEnabled" ${reminders.enabled ? 'checked' : ''} /> یادآوری خودکار نوبت فعال باشد</label>
        <label class="check" style="margin-top:8px"><input type="checkbox" id="rmConfirm" ${reminders.confirmLinks !== false ? 'checked' : ''} /> لینک تأیید حضور و لغو در پیامک باشد</label>
        <label class="check" style="margin-top:8px"><input type="checkbox" id="rmPostOp" ${reminders.postOp !== false ? 'checked' : ''} /> پیامک مراقبت پس از ویزیت</label>
        <label class="check" style="margin-top:8px"><input type="checkbox" id="rmRecall" ${reminders.recall !== false ? 'checked' : ''} /> پیامک دعوت به ویزیت کنترل</label>

        <div class="form-grid" style="margin-top:14px">
          <div class="field">
            <label>چند ساعت قبل یادآوری شود؟</label>
            <input class="input" id="rmHours" dir="ltr" style="text-align:left" value="${escapeHtml((reminders.hoursBefore || [24, 3]).join(', '))}" placeholder="24, 3" />
            <span class="field-hint">با کاما جدا کنید (مثلاً ۲۴ و ۳ ساعت قبل).</span>
          </div>
          <div class="field">
            <label>دعوت به کنترل چند روز بعد؟</label>
            <input class="input" type="number" min="7" max="730" id="rmRecallDays" value="${Number(reminders.recallAfterDays) || 90}" />
          </div>
        </div>

        <div class="form-section-title" style="margin-top:16px">طرح مراقبت پس از ویزیت</div>
        <p class="field-hint" style="margin-bottom:8px">هر خط: <code>روز|متن پیام</code></p>
        <div id="postOpHost" class="stack gap-8"></div>

        <p class="field-hint" style="margin-top:10px">
          یادآوری‌ها فقط وقتی ارسال می‌شوند که پیامک در بخش «پیامک» فعال شده باشد؛ در حالت آزمایشی، پیام‌ها در تاریخچه ثبت می‌شوند.
        </p>
      </div>

      <div class="card card-pad" id="maintenanceCard">
        <div class="card-head">
          <div class="card-title"> اتوماسیون، تعطیلات رسمی و بکاپ</div>
          <button class="btn btn-primary btn-sm" id="saveMaintenance">${icon('check')} ذخیره</button>
        </div>

        <label class="check"><input type="checkbox" id="mtNoShow" ${automation.autoNoShow !== false ? 'checked' : ''} /> نوبت‌های گذشتهٔ بی‌مراجعه خودکار «عدم مراجعه» شوند</label>
        <label class="check" style="margin-top:8px"><input type="checkbox" id="mtHoliday" ${holidays.auto !== false ? 'checked' : ''} /> تعطیلات رسمی ثابت سال خودکار بسته شوند</label>
        <label class="check" style="margin-top:8px"><input type="checkbox" id="mtBackup" ${backup.enabled !== false ? 'checked' : ''} /> بکاپ خودکار روزانه فعال باشد</label>

        <div class="form-grid" style="margin-top:14px">
          <div class="field">
            <label>نگه‌داری چند نسخه بکاپ</label>
            <input class="input" type="number" min="3" max="365" id="mtKeep" value="${Number(backup.keep) || 30}" />
          </div>
          <div class="field">
            <label>سال‌های شمسی تعطیلات</label>
            <input class="input" id="mtYears" dir="ltr" style="text-align:left" value="${escapeHtml((holidays.years || []).join(', '))}" placeholder="1404, 1405" />
          </div>
        </div>

        <div class="row wrap gap-8" style="margin-top:12px">
          <button class="btn btn-sm btn-soft" id="applyHolidays" type="button"> افزودن تعطیلات رسمی</button>
          <button class="btn btn-sm btn-soft" id="runNoShow" type="button"> عدم‌مراجعهٔ گذشته</button>
          <button class="btn btn-sm btn-ghost" id="runBackup" type="button"> بکاپ همین حالا</button>
        </div>
        <p class="field-hint" style="margin-top:8px">
          تعطیلات قمری (عاشورا، رمضان، عید فطر و…) هر سال جابه‌جا می‌شوند و باید از صفحهٔ «تعطیلات و مرخصی» دستی اضافه شوند.
        </p>
      </div>
    </div>

    <div class="settings-grid">
      <div class="card card-pad" id="financeCard">
        <div class="card-head">
          <div class="card-title"> مالی و بیمه (اختیاری)</div>
          <button class="btn btn-primary btn-sm" id="saveFinance">${icon('check')} ذخیره</button>
        </div>
        <label class="check"><input type="checkbox" id="fnEnabled" ${finance.enabled ? 'checked' : ''} /> ثبت مبلغ ویزیت و نوع بیمه فعال باشد</label>
        <div class="form-grid" style="margin-top:12px">
          <div class="field">
            <label>مبلغ پیش‌فرض ویزیت (تومان)</label>
            <input class="input" type="number" min="0" id="fnFee" value="${Number(finance.defaultFee) || 0}" />
          </div>
          <div class="field">
            <label>انواع بیمه (با کاما)</label>
            <input class="input" id="fnInsurances" value="${escapeHtml((finance.insurances || []).join('، '))}" />
          </div>
        </div>
      </div>

      <div class="card card-pad" id="extraCard">
        <div class="card-head">
          <div class="card-title"> زبان و رشد</div>
          <button class="btn btn-primary btn-sm" id="saveExtra">${icon('check')} ذخیره</button>
        </div>
        <label class="check"><input type="checkbox" id="kuEnabled" ${kurdish.enabled ? 'checked' : ''} /> نسخهٔ کردی سایت فعال باشد</label>
        <p class="field-hint" style="margin-top:8px">
          ترجمهٔ کردی (سورانی) فعلاً اولیه است و پیش از انتشار عمومی باید یک گویشور بومی آن را بازبینی کند.
        </p>
        <div class="field" style="margin-top:12px">
          <label>لینک صفحهٔ نظرِ مطب در گوگل‌مپ</label>
          <input class="input" id="clReview" dir="ltr" style="text-align:left" value="${escapeHtml(clinic.googleReviewUrl || '')}" placeholder="https://g.page/r/..." />
          <span class="field-hint">برای پیامک «درخواست نظر» استفاده می‌شود؛ دعوت باید از همهٔ بیماران باشد (بدون فیلتر).</span>
        </div>
        <button class="btn btn-sm btn-soft" id="saveReviewUrl" type="button" style="margin-top:8px">${icon('check')} ذخیرهٔ لینک نظر</button>
      </div>
    </div>

    <div class="card card-pad" style="max-width:620px">
      <div class="card-head"><div class="card-title">تغییر رمز عبور</div></div>
      <div class="form-grid">
        <div class="field span-2"><label>رمز فعلی</label><input class="input" type="password" id="pwCurrent" autocomplete="current-password" /></div>
        <div class="field"><label>رمز جدید (حداقل ۸ کاراکتر)</label><input class="input" type="password" id="pwNext" autocomplete="new-password" /></div>
        <div class="field"><label>تکرار رمز جدید</label><input class="input" type="password" id="pwRepeat" autocomplete="new-password" /></div>
      </div>
      <button class="btn btn-primary" id="savePassword" style="margin-top:16px">${icon('shield')} تغییر رمز</button>
    </div>`;

  /* ─── انواع ویزیت و خدمات ─── */
  const typesHost = $('#typesHost', host);
  const servicesHost = $('#servicesHost', host);

  function typeRow(t = {}) {
    const row = document.createElement('div');
    row.className = 'vt-row';
    row.dataset.key = t.key || `custom${Date.now()}${Math.random().toString(36).slice(2, 5)}`;
    row.style.cssText = 'display:grid;grid-template-columns:1.2fr 1.6fr 70px auto;gap:8px;align-items:center';
    row.innerHTML = `
      <input class="input t-label" placeholder="عنوان" value="${escapeHtml(t.label || '')}" />
      <input class="input t-desc" placeholder="توضیح کوتاه" value="${escapeHtml(t.description || '')}" />
      <input class="input t-slots" type="number" min="1" max="6" title="تعداد اسلات" value="${t.slots || 1}" />
      <button class="btn btn-sm btn-ghost btn-icon" title="حذف">${icon('trash')}</button>`;
    row.querySelector('button').addEventListener('click', () => row.remove());
    return row;
  }

  function serviceRow(sv = {}) {
    const row = document.createElement('div');
    row.className = 'svc-row';
    row.dataset.key = sv.key || `svc${Date.now()}${Math.random().toString(36).slice(2, 5)}`;
    row.style.cssText = 'display:grid;grid-template-columns:1.1fr 1.8fr auto;gap:8px;align-items:center';
    row.innerHTML = `
      <input class="input s-title" placeholder="عنوان خدمت" value="${escapeHtml(sv.title || '')}" />
      <input class="input s-desc" placeholder="توضیح" value="${escapeHtml(sv.description || '')}" />
      <button class="btn btn-sm btn-ghost btn-icon" title="حذف">${icon('trash')}</button>`;
    row.querySelector('button').addEventListener('click', () => row.remove());
    return row;
  }

  (visitTypes || []).forEach((t) => typesHost.append(typeRow(t)));
  (services || []).forEach((sv) => servicesHost.append(serviceRow(sv)));

  $('#addType', host).addEventListener('click', () => typesHost.append(typeRow()));
  $('#addService', host).addEventListener('click', () => servicesHost.append(serviceRow()));

  $('#saveTypes', host).addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    const rows = $$('.vt-row', typesHost);
    const payload = rows.map((r) => ({
      key: r.dataset.key,
      label: r.querySelector('.t-label').value.trim(),
      description: r.querySelector('.t-desc').value.trim(),
      slots: Number(r.querySelector('.t-slots').value) || 1,
    }));
    if (!payload.length || payload.some((t) => !t.label)) {
      toast('عنوان همهٔ انواع ویزیت را وارد کنید.', 'warn');
      return;
    }
    setBusy(btn, true, 'ذخیره…');
    try {
      await api.put('/api/admin/settings', { visitTypes: payload });
      toast('انواع ویزیت ذخیره شد.', 'success');
      loadSettings(true);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(btn, false);
    }
  });

  $('#saveServices', host).addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    const payload = $$('.svc-row', servicesHost).map((r) => ({
      key: r.dataset.key,
      title: r.querySelector('.s-title').value.trim(),
      description: r.querySelector('.s-desc').value.trim(),
    }));
    if (payload.some((p) => !p.title)) {
      toast('عنوان همهٔ خدمات را وارد کنید.', 'warn');
      return;
    }
    setBusy(btn, true, 'ذخیره…');
    try {
      await api.put('/api/admin/settings', { services: payload });
      toast('خدمات ذخیره شد.', 'success');
      loadSettings(true);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(btn, false);
    }
  });

  /* ─── اطلاعات مطب ─── */
  $('#saveClinic', host).addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    setBusy(btn, true, 'ذخیره…');
    try {
      await api.put('/api/admin/settings', {
        clinic: {
          doctorName: $('#cName', host).value.trim(),
          specialty: $('#cSpecialty', host).value.trim(),
          tagline: $('#cTagline', host).value.trim(),
          address: $('#cAddress', host).value.trim(),
          city: $('#cCity', host).value.trim(),
          phone: $('#cPhone', host).value.trim(),
          whatsapp: $('#cWhatsapp', host).value.trim(),
          instagram: $('#cInstagram', host).value.trim(),
          latitude: $('#cLat', host).value.trim(),
          longitude: $('#cLng', host).value.trim(),
          about: $('#cAbout', host).value.trim(),
          credentials: $('#cCredentials', host)
            .value.split('\n')
            .map((x) => x.trim())
            .filter(Boolean),
          insurance: $('#cInsurance', host)
            .value.split('\n')
            .map((x) => x.trim())
            .filter(Boolean),
        },
      });
      toast('اطلاعات مطب ذخیره شد.', 'success');
      loadSettings(true);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(btn, false);
    }
  });

  /* ─── ساعت کاری ─── */
  $$('.day-chip', host).forEach((chip) => {
    chip.addEventListener('click', () => chip.classList.toggle('is-on'));
  });

  $('#saveSchedule', host).addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    const workDays = $$('.day-chip.is-on', host).map((c) => Number(c.dataset.day));
    setBusy(btn, true, 'ذخیره…');
    try {
      await api.put('/api/admin/settings', {
        schedule: {
          workDays,
          startMinute: timeToMinutes($('#sStart', host).value),
          endMinute: timeToMinutes($('#sEnd', host).value),
          slotMinutes: Number($('#sSlot', host).value),
        },
      });
      toast('ساعت کاری ذخیره شد.', 'success');
      loadSettings(true);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(btn, false);
    }
  });

  /* ─── قوانین رزرو ─── */
  $('#saveBooking', host).addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    setBusy(btn, true, 'ذخیره…');
    try {
      await api.put('/api/admin/settings', {
        booking: {
          maxAdvanceDays: Number($('#bMax', host).value),
          minNoticeMinutes: Number($('#bNotice', host).value),
          acceptOnline: $('#bOnline', host).checked,
          allowSameDay: $('#bSameDay', host).checked,
          requireNationalCode: $('#bNc', host).checked,
          allowReschedule: $('#bMove', host).checked,
          requireIntake: $('#bIntake', host).checked,
          maxReschedules: Number($('#bMoves', host).value),
          prepNote: $('#bPrep', host).value.trim(),
        },
      });
      toast('قوانین رزرو ذخیره شد. ', 'success');
      loadSettings(true);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(btn, false);
    }
  });


  /* ─── پیامک ─── */
  const loadSmsLog = async () => {
    const box = $('#smsLogBox', host);
    if (!box) return;
    try {
      const res = await api.get('/api/admin/sms/log');
      if (!res.log?.length) {
        box.innerHTML = '<p class="text-xs muted">تاریخچه‌ای ثبت نشده است.</p>';
        return;
      }
      const statusLabel = { sent: 'ارسال شد', logged: 'آزمایشی (ثبت شد)', failed: 'ناموفق', invalid: 'شمارهٔ نامعتبر' };
      const rows = res.log
        .slice(0, 12)
        .map(
          (r) => `<tr>
            <td class="text-xs">${escapeHtml(new Date(r.createdAt).toLocaleString('fa-IR'))}</td>
            <td class="text-xs" style="direction:ltr">${escapeHtml(r.phone)}</td>
            <td class="text-xs">${{ otp: 'کد ورود', booking: 'تأیید بیمار', clinic: 'اطلاع مطب', test: 'آزمایشی' }[r.purpose] || r.purpose}</td>
            <td><span class="badge ${r.status === 'failed' || r.status === 'invalid' ? 'badge-no_show' : 'badge-done'}">${escapeHtml(statusLabel[r.status] || r.status)}</span></td>
            <td class="text-xs" style="max-width:320px">${escapeHtml((r.text || '').replace(/\n/g, ' / ').slice(0, 70))}</td>
          </tr>`
        )
        .join('');
      box.innerHTML = `<div class="table-wrap"><table class="data" style="min-width:0">
        <thead><tr><th>زمان</th><th>گیرنده</th><th>نوع</th><th>وضعیت</th><th>متن</th></tr></thead>
        <tbody>${rows}</tbody></table></div>`;
    } catch (err) {
      box.innerHTML = `<p class="text-xs" style="color:var(--danger)">${escapeHtml(err.message)}</p>`;
    }
  };

  $('#saveSms', host)?.addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    setBusy(btn, true, 'ذخیره…');
    try {
      await api.put('/api/admin/settings', {
        sms: {
          enabled: $('#smsEnabled', host).checked,
          provider: $('#smsProvider', host).value,
          apiKey: $('#smsApiKey', host).value.trim(),
          sender: $('#smsSender', host).value.trim(),
          notifyMobile: $('#smsNotify', host).value.trim(),
          sendConfirmation: $('#smsConfirm', host).checked,
          webhookUrl: $('#smsWebhook', host).value.trim(),
          templates: {
            otp: $('#tplOtp', host).value,
            booking: $('#tplBooking', host).value,
            clinic: $('#tplClinic', host).value,
            reminder: $('#tplReminder', host).value,
            cancelled: $('#tplCancelled', host).value,
            postop: $('#tplPostop', host).value,
            recall: $('#tplRecall', host).value,
            waitlist: $('#tplWaitlist', host).value,
          },
          confirmLineTemplate: $('#tplConfirmLine', host).value,
        },
      });
      toast('تنظیمات پیامک ذخیره شد. ', 'success');
      await loadSettings(true);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(btn, false);
    }
  });

  $('#testSms', host)?.addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    const to = $('#smsTestTo', host).value.trim();
    if (!/^09\d{9}$/.test(to.replace(/\D/g, ''))) {
      toast('شمارهٔ آزمایشی را درست وارد کنید (۱۱ رقم با ۰۹).', 'warn');
      return;
    }
    setBusy(btn, true, 'در حال ارسال…');
    try {
      const res = await api.post('/api/admin/sms/test', { to });
      toast(
        res.result?.dev
          ? 'حالت آزمایشی: پیام در تاریخچه ثبت شد (برای ارسال واقعی، «فعال» را روشن و کلید API را وارد کنید).'
          : 'پیام آزمایشی ارسال شد.',
        res.result?.ok ? 'success' : 'error',
        6000
      );
      await loadSmsLog();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(btn, false);
    }
  });

  $('#refreshSmsLog', host)?.addEventListener('click', loadSmsLog);
  loadSmsLog();

  /* ─── یادآوری، اتوماسیون، مالی و زبان ─── */
  const postOpHost = $('#postOpHost', host);
  const plans = reminders.postOpPlans || {};
  const planKeys = [...new Set([...(visitTypes || []).map((t) => t.key), ...Object.keys(plans)])];
  for (const key of planKeys) {
    const type = (visitTypes || []).find((t) => t.key === key);
    const rows = postOpRows(plans[key] || []);
    const wrap = document.createElement('div');
    wrap.className = 'faq-row';
    wrap.dataset.key = key;
    wrap.innerHTML = `<label style="font-size:12.5px;color:var(--text-dim)">${escapeHtml(
      type?.label || key
    )}</label><textarea class="textarea po-plan" rows="3" placeholder="3|سه روز از ویزیت شما گذشته است…">${escapeHtml(rows)}</textarea>`;
    postOpHost.append(wrap);
  }

  const saveSection = async (event, payload, message) => {
    const btn = event.currentTarget;
    setBusy(btn, true, 'ذخیره…');
    try {
      await api.put('/api/admin/settings', payload);
      toast(message, 'success');
      await loadSettings(true);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(btn, false);
    }
  };

  $('#saveReminders', host)?.addEventListener('click', (event) => {
    const plansPayload = {};
    $$('.po-plan', postOpHost).forEach((node) => {
      const key = node.closest('.faq-row').dataset.key;
      plansPayload[key] = node.value
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [day, ...rest] = line.split('|');
          return { day: Number(day) || 1, text: rest.join('|').trim() };
        })
        .filter((s) => s.text);
    });
    saveSection(
      event,
      {
        reminders: {
          enabled: $('#rmEnabled', host).checked,
          confirmLinks: $('#rmConfirm', host).checked,
          postOp: $('#rmPostOp', host).checked,
          recall: $('#rmRecall', host).checked,
          hoursBefore: $('#rmHours', host)
            .value.split(',')
            .map((v) => Number(v.trim()))
            .filter(Boolean),
          recallAfterDays: Number($('#rmRecallDays', host).value),
          postOpPlans: plansPayload,
        },
      },
      'تنظیمات یادآوری ذخیره شد. '
    );
  });

  $('#saveMaintenance', host)?.addEventListener('click', (event) => {
    saveSection(
      event,
      {
        automation: { autoNoShow: $('#mtNoShow', host).checked },
        holidays: {
          auto: $('#mtHoliday', host).checked,
          years: $('#mtYears', host)
            .value.split(',')
            .map((v) => Number(v.trim()))
            .filter(Boolean),
        },
        backup: { enabled: $('#mtBackup', host).checked, keep: Number($('#mtKeep', host).value) },
      },
      'تنظیمات نگه‌داری ذخیره شد. '
    );
  });

  $('#applyHolidays', host)?.addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    const years = $('#mtYears', host)
      .value.split(',')
      .map((v) => Number(v.trim()))
      .filter(Boolean);
    setBusy(btn, true, 'در حال افزودن…');
    try {
      const res = await api.post('/api/admin/holidays/apply', { years });
      toast(`${fa(res.added)} تعطیل رسمی افزوده شد. `, 'success', 6000);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(btn, false);
    }
  });

  $('#runNoShow', host)?.addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    setBusy(btn, true, 'در حال اعمال…');
    try {
      const res = await api.post('/api/admin/appointments/no-show-past', {});
      toast(`${fa(res.updated)} نوبت به «عدم مراجعه» تغییر کرد. `, 'success', 6000);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(btn, false);
    }
  });

  $('#runBackup', host)?.addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    setBusy(btn, true, 'در حال بکاپ…');
    try {
      const res = await api.post('/api/admin/backups', {});
      toast(`بکاپ ساخته شد: ${res.backup?.name || ''} `, 'success', 6000);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(btn, false);
    }
  });

  $('#saveFinance', host)?.addEventListener('click', (event) =>
    saveSection(
      event,
      {
        finance: {
          enabled: $('#fnEnabled', host).checked,
          defaultFee: Number($('#fnFee', host).value) || 0,
          insurances: $('#fnInsurances', host)
            .value.split(/[،,]/)
            .map((v) => v.trim())
            .filter(Boolean),
        },
      },
      'تنظیمات مالی ذخیره شد. '
    )
  );

  $('#saveExtra', host)?.addEventListener('click', (event) =>
    saveSection(event, { kurdish: { enabled: $('#kuEnabled', host).checked } }, 'تنظیمات زبان ذخیره شد. ')
  );

  $('#saveReviewUrl', host)?.addEventListener('click', (event) =>
    saveSection(event, { clinic: { googleReviewUrl: $('#clReview', host).value.trim() } }, 'لینک نظر گوگل ذخیره شد. ')
  );

  /* ─── نظرات ─── */
  $('#saveReviews', host)?.addEventListener('click', async (event) => {    const btn = event.currentTarget;
    setBusy(btn, true, 'ذخیره…');
    try {
      await api.put('/api/admin/settings', {
        reviews: {
          enabled: $('#rvEnabled', host).checked,
          autoApprove: $('#rvAuto', host).checked,
          showVerifiedBadge: $('#rvVerified', host).checked,
          nameStyle: $('#rvNameStyle', host).value,
          minLength: Number($('#rvMin', host).value),
          thankYou: $('#rvThankYou', host).value.trim(),
        },
      });
      toast('تنظیمات نظرات ذخیره شد.', 'success');
      await loadSettings(true);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(btn, false);
    }
  });

  /* ─── سئو ─── */
  const faqHost = $('#faqHost', host);

  function faqRow(item = {}) {
    const row = document.createElement('div');
    row.className = 'faq-row';
    row.style.cssText = 'display:grid;grid-template-columns:1fr auto;gap:8px;align-items:start';
    row.innerHTML = `
      <input class="input f-q" placeholder="پرسش" value="${escapeHtml(item.q || '')}" />
      <button class="btn btn-sm btn-ghost btn-icon" title="حذف" type="button">${icon('trash')}</button>
      <textarea class="textarea f-a" rows="2" placeholder="پاسخ" style="grid-column:1 / -1">${escapeHtml(item.a || '')}</textarea>`;
    row.querySelector('button').addEventListener('click', () => row.remove());
    return row;
  }

  (seo.faq || []).forEach((f) => faqHost.append(faqRow(f)));
  $('#addFaq', host)?.addEventListener('click', () => faqHost.append(faqRow()));

  const loadSeoReport = async () => {
    const box = $('#seoReportBox', host);
    if (!box) return;
    try {
      const res = await api.get('/api/admin/seo');
      const r = res.report;
      const rows = r.checks
        .map(
          (c) => `<div class="seo-check ${c.ok ? 'is-ok' : 'is-todo'}">
            <span class="seo-check-mark">${c.ok ? '✓' : '!'}</span>
            <span>${escapeHtml(c.label)}</span>
          </div>`
        )
        .join('');
      box.innerHTML = `
        <div class="seo-score">
          <div class="seo-score-ring" style="--score:${r.score}"><b>${fa(r.score)}٪</b></div>
          <div>
            <b>وضعیت آمادگی سایت برای گوگل</b>
            <div class="text-xs muted" style="margin-top:2px">
              هر موردی که «!» دارد را کامل کنید؛ موارد لازم در فایل <code>docs/SEO.md</code> توضیح داده شده است.
            </div>
            <div class="text-xs muted" style="margin-top:4px;direction:ltr;text-align:right">${escapeHtml(r.canonical)}</div>
          </div>
        </div>
        <div class="seo-checks">${rows}</div>`;
    } catch (err) {
      box.innerHTML = `<p class="text-xs" style="color:var(--danger)">${escapeHtml(err.message)}</p>`;
    }
  };

  $('#saveSeo', host)?.addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    const faq = $$('.faq-row', faqHost)
      .map((r) => ({ q: r.querySelector('.f-q').value.trim(), a: r.querySelector('.f-a').value.trim() }))
      .filter((f) => f.q && f.a);

    setBusy(btn, true, 'ذخیره…');
    try {
      await api.put('/api/admin/settings', {
        seo: {
          siteUrl: $('#seoSiteUrl', host).value.trim(),
          googleVerification: $('#seoVerification', host).value.trim(),
          keywords: $('#seoKeywords', host).value.trim(),
          ogImage: $('#seoOgImage', host).value.trim(),
          indexable: $('#seoIndexable', host).checked,
          faq,
        },
      });
      toast('تنظیمات سئو ذخیره شد.', 'success');
      await loadSettings(true);
      await loadSeoReport();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(btn, false);
    }
  });

  $('#refreshSeo', host)?.addEventListener('click', loadSeoReport);
  loadSeoReport();

  /* ─── رمز عبور ─── */
  $('#savePassword', host).addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    const current = $('#pwCurrent', host).value;
    const next = $('#pwNext', host).value;
    const repeat = $('#pwRepeat', host).value;

    if (next.length < 8) return toast('رمز جدید باید حداقل ۸ کاراکتر باشد.', 'warn');
    if (next !== repeat) return toast('تکرار رمز جدید مطابقت ندارد.', 'warn');

    setBusy(btn, true, 'در حال تغییر…');
    try {
      await api.post('/api/admin/password', { current, next });
      toast('رمز عبور تغییر کرد.', 'success');
      $('#pwCurrent', host).value = '';
      $('#pwNext', host).value = '';
      $('#pwRepeat', host).value = '';
      loadSettings(true);
      host.querySelector('.card-pad [style*="245,181,68"]')?.remove();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(btn, false);
    }
  });
}

function timeToMinutes(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** طرح مراقبت پس از ویزیت → متن چندخطی «روز|متن» */
function postOpRows(plan) {
  if (!Array.isArray(plan)) return '';
  return plan.map((step) => `${Number(step?.day) || 1}|${String(step?.text || '')}`).join('\n');
}