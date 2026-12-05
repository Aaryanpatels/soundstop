// Toasts, modal dialogs (native <dialog>, focus-trapped by the browser) and drawers.
import { html, esc, raw, $ } from './dom.js';
import { icon } from './icons.js';

export function toast(message, { type = 'info', timeout = 4200 } = {}) {
  let host = $('.toasts');
  if (!host) { host = document.createElement('div'); host.className = 'toasts'; host.setAttribute('role', 'status'); host.setAttribute('aria-live', 'polite'); document.body.append(host); }
  const el = document.createElement('div');
  el.className = `toast ${type === 'error' ? 'error' : ''}`;
  el.innerHTML = `${icon(type === 'error' ? 'alert' : type === 'ok' ? 'check' : 'info', 18)}<span>${esc(message)}</span><button class="x" aria-label="Dismiss">${icon('x', 16)}</button>`;
  el.querySelector('.x').onclick = () => el.remove();
  host.append(el);
  setTimeout(() => el.remove(), timeout);
}

/**
 * Open a dialog. `body` is markup; if it contains a <form>, submitting calls
 * onSubmit(form). Return false (or throw) from onSubmit to keep it open.
 */
export function openDialog({ title, body, submitLabel, cancelLabel = 'Cancel', danger = false, onSubmit, wide = false }) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'modal';
    if (wide) d.style.width = 'min(760px, calc(100vw - 24px))';
    d.innerHTML = String(html`<form method="dialog" novalidate>
      <div class="m-head"><h2 class="h3">${title}</h2><button type="button" class="btn ghost sm icon" data-close aria-label="Close">${raw(icon('x', 18))}</button></div>
      <div class="m-body">${raw(body)}</div>
      <div class="m-foot">
        ${cancelLabel ? html`<button type="button" class="btn" data-close>${cancelLabel}</button>` : ''}
        ${submitLabel ? html`<button type="submit" class="btn ${danger ? 'danger solid' : 'primary'}">${submitLabel}</button>` : ''}
      </div></form>`);
    document.body.append(d);
    const form = d.querySelector('form');
    const close = (v) => { d.close(); d.remove(); resolve(v); };
    d.addEventListener('cancel', (e) => { e.preventDefault(); close(null); });
    d.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => close(null)));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = form.querySelector('[type=submit]');
      if (!onSubmit) return close(true);
      btn.disabled = true;
      const label = btn.innerHTML;
      btn.innerHTML = '<span class="spin"></span>' + label;
      try {
        const out = await onSubmit(form, d);
        if (out !== false) close(out ?? true);
      } finally { if (btn.isConnected) { btn.disabled = false; btn.innerHTML = label; } }
    });
    d.showModal();
    d.querySelector('input, textarea, select')?.focus();
    d.form = form;
  });
}

export function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false, reason = false, reasonLabel = 'Reason', reasonHint = '' }) {
  return openDialog({
    title,
    submitLabel: confirmLabel,
    danger,
    body: String(html`<p class="muted">${message}</p>
      ${reason ? html`<div class="field" style="margin-top:14px"><label for="dlg-reason">${reasonLabel}</label>
        <textarea class="textarea" id="dlg-reason" name="reason" required minlength="5" maxlength="500"></textarea>
        ${reasonHint ? html`<p class="hint">${reasonHint}</p>` : ''}</div>` : ''}`),
    onSubmit: (form) => {
      if (!reason) return true;
      const v = form.reason.value.trim();
      if (v.length < 5) {
        form.reason.setAttribute('aria-invalid', 'true');
        if (!form.querySelector('.error')) form.reason.insertAdjacentHTML('afterend', '<p class="error">Give a reason of at least 5 characters.</p>');
        form.reason.focus();
        return false;
      }
      return v;
    },
  });
}

/** Right-hand drawer; returns { el, body, foot, close }. */
export function openDrawer({ title, onClose }) {
  let d = $('#drawer');
  if (!d) { d = document.createElement('div'); d.id = 'drawer'; d.className = 'drawer'; document.body.append(d); }
  d.innerHTML = `<div class="scrim" data-x></div><aside class="sheet" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
    <div class="d-head"><h2 class="h3" id="drawer-title">${esc(title)}</h2><button class="btn ghost sm icon" data-x aria-label="Close">${icon('x', 18)}</button></div>
    <div class="d-body"></div><div class="d-foot"></div></aside>`;
  d.setAttribute('data-open', '');
  const prev = document.activeElement;
  const close = () => { d.removeAttribute('data-open'); document.removeEventListener('keydown', onKey); prev?.focus?.(); onClose?.(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  d.querySelectorAll('[data-x]').forEach((x) => (x.onclick = close));
  setTimeout(() => d.querySelector('.d-head button')?.focus(), 30);
  return { el: d, body: d.querySelector('.d-body'), foot: d.querySelector('.d-foot'), close };
}

/** Wrap an async button action with a spinner and error toast. */
export async function withBusy(btn, fn) {
  if (btn?.disabled) return;
  const label = btn?.innerHTML;
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spin"></span>' + label; }
  try { return await fn(); }
  catch (err) { toast(err.message || 'Something went wrong.', { type: 'error' }); throw err; }
  finally { if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = label; } }
}
