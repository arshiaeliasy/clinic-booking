/** ابزارهای مشترک رابط کاربری: انتخابگر، رقمی‌سازی، اعلان، مودال، تاریخ فارسی */

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') {
      // نام رویداد در DOM حساس به بزرگی/کوچکی حرف است: onClick → click
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else node.setAttribute(k, v);
  }
  for (const child of [].concat(children)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export const icon = (name, cls = 'icon') =>
  `<svg class="${cls}" aria-hidden="true"><use href="#i-${name}" /></svg>`;

/* ─── ارقام و متن ─────────────────────────────────────────────────────── */
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

export const fa = (input) => String(input ?? '').replace(/[0-9]/g, (d) => FA_DIGITS[Number(d)]);
export const en = (input) =>
  String(input ?? '')
    .replace(/[۰-۹]/g, (d) => String(FA_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

export function escapeHtml(str) {
  return String(str ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
}

export function debounce(fn, wait = 300) {
  let t = null;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), wait);
  };
}

/* ─── اعلان ───────────────────────────────────────────────────────────── */
let toastHost = null;

export function toast(message, type = 'success', timeout = 4200) {
  if (!toastHost) {
    toastHost = document.getElementById('toastStack');
    if (!toastHost) {
      toastHost = el('div', { class: 'toast-stack', id: 'toastStack' });
      document.body.append(toastHost);
    }
  }
  const iconName = type === 'error' ? 'alert' : type === 'warn' ? 'alert' : 'check-circle';
  const node = el('div', { class: `toast toast-${type}`, html: `${icon(iconName)}<div>${escapeHtml(message)}</div>` });
  toastHost.append(node);
  const remove = () => {
    node.classList.add('out');
    setTimeout(() => node.remove(), 260);
  };
  setTimeout(remove, timeout);
  node.addEventListener('click', remove);
  return remove;
}

/* ─── مودال ───────────────────────────────────────────────────────────── */
export function openModal({ title, body, footer, width = '560px', onClose } = {}) {
  const backdrop = el('div', { class: 'modal-backdrop' });
  const box = el('div', { class: 'modal', style: `width:min(${width}, 100%)`, role: 'dialog', 'aria-modal': 'true' });

  const head = el('div', { class: 'modal-head' }, [
    el('div', { class: 'card-title', text: title || '' }),
    el('button', { class: 'btn btn-ghost btn-icon', 'aria-label': 'بستن', html: icon('close'), onClick: close }),
  ]);

  const bodyNode = el('div', { class: 'modal-body' });
  if (typeof body === 'string') bodyNode.innerHTML = body;
  else if (body) bodyNode.append(body);

  box.append(head, bodyNode);
  if (footer) {
    const foot = el('div', { class: 'modal-foot' });
    foot.append(...[].concat(footer));
    box.append(foot);
  }
  backdrop.append(box);

  function close() {
    backdrop.remove();
    document.removeEventListener('keydown', onKey);
    onClose?.();
  }

  function onKey(e) {
    if (e.key === 'Escape') close();
  }

  backdrop.addEventListener('mousedown', (e) => {
    if (e.target === backdrop) close();
  });
  document.addEventListener('keydown', onKey);
  document.body.append(backdrop);

  return { close, box, body: bodyNode };
}

export function confirmDialog({ title, message, confirmText = 'تأیید', danger = true } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const modal = openModal({
      title,
      width: '440px',
      body: el('p', { class: 'dim', text: message }),
      footer: [
        el('button', {
          class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`,
          text: confirmText,
          onClick: () => {
            settled = true;
            modal.close();
            resolve(true);
          },
        }),
        el('button', {
          class: 'btn btn-ghost',
          text: 'انصراف',
          onClick: () => {
            settled = true;
            modal.close();
            resolve(false);
          },
        }),
      ],
      onClose: () => {
        if (!settled) resolve(false);
      },
    });
  });
}

/* ─── دکمهٔ بارگذاری ──────────────────────────────────────────────────── */
export function setBusy(btn, busy, textWhenBusy = 'لطفاً صبر کنید…') {
  if (!btn) return;
  if (busy) {
    btn.dataset.originalHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span> ${textWhenBusy}`;
  } else {
    btn.disabled = false;
    if (btn.dataset.originalHtml) btn.innerHTML = btn.dataset.originalHtml;
  }
}

/* ─── وضعیت نوبت ──────────────────────────────────────────────────────── */
export const STATUS_META = {
  pending: { label: 'در انتظار تأیید', cls: 'badge-pending' },
  confirmed: { label: 'تأیید شده', cls: 'badge-confirmed' },
  done: { label: 'انجام شد', cls: 'badge-done' },
  cancelled: { label: 'لغو شده', cls: 'badge-cancelled' },
  no_show: { label: 'عدم مراجعه', cls: 'badge-no_show' },
};

export const statusBadge = (status) => {
  const meta = STATUS_META[status] || { label: status, cls: '' };
  return `<span class="badge ${escapeHtml(meta.cls)}">${escapeHtml(meta.label)}</span>`;
};

/* ─── کپی ─────────────────────────────────────────────────────────────── */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('کپی شد', 'success', 2000);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    try {
      document.execCommand('copy');
      toast('کپی شد', 'success', 2000);
    } catch {
      toast('کپی انجام نشد؛ مقدار را دستی انتخاب کنید.', 'error');
    }
    ta.remove();
  }
}

/* ─── افکت ورود ───────────────────────────────────────────────────────── */
export function initReveal() {
  const nodes = $$('.reveal');
  if (!nodes.length) return;
  if (!('IntersectionObserver' in window)) {
    nodes.forEach((n) => n.classList.add('is-visible'));
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          io.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.12, rootMargin: '0px 0px -40px 0px' }
  );
  nodes.forEach((n) => io.observe(n));
}

/* ─── بازه‌های زمانی ──────────────────────────────────────────────────── */
export const WEEKDAYS_FA = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'];

export function hoursText(minutes) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}