// Tiny templating: html`` escapes every interpolated value unless it is
// wrapped in raw(). Arrays are joined. Keeps the app framework-free and safe
// against injected markup from listing titles, reviews, etc.
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s ?? ''));

const render = (v) => {
  if (v == null || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  return esc(v);
};

export function html(strings, ...values) {
  let out = strings[0];
  values.forEach((v, i) => { out += render(v) + strings[i + 1]; });
  return new Raw(out);
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function mount(el, content) {
  el.innerHTML = String(content);
  return el;
}

/** Collect a form into a plain object; numeric/boolean coercion is done by callers. */
export function formData(form) {
  const fd = new FormData(form);
  const out = {};
  for (const [k, v] of fd.entries()) {
    if (k.endsWith('[]')) (out[k.slice(0, -2)] ||= []).push(v);
    else out[k] = typeof v === 'string' ? v.trim() : v;
  }
  return out;
}

/** Show server validation errors next to the matching fields. */
export function showFieldErrors(form, err) {
  $$('.error', form).forEach((e) => e.remove());
  $$('[aria-invalid]', form).forEach((e) => e.removeAttribute('aria-invalid'));
  const details = err?.details;
  let placed = false;
  if (Array.isArray(details)) {
    for (const d of details) {
      const input = d.field && form.querySelector(`[name="${CSS.escape(d.field.split('.').pop())}"]`);
      if (input) {
        input.setAttribute('aria-invalid', 'true');
        const p = document.createElement('p');
        p.className = 'error';
        p.textContent = d.message;
        input.closest('.field')?.append(p);
        if (!placed) input.focus();
        placed = true;
      }
    }
  }
  return placed;
}

export const debounce = (fn, ms = 250) => {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
};
