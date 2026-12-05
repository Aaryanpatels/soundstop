import { html, raw, mount, formData, showFieldErrors } from '../ui/dom.js';
import { api } from '../api.js';
import { store } from '../store.js';
import { mediaSVG } from '../ui/cover.js';
import { toast } from '../ui/overlay.js';
import { icon } from '../ui/icons.js';

const DEMO = [
  ['maya@soundstop.test', 'Demo1234', 'Buyer', 'Maya has past orders, a want list and saved addresses'],
  ['groove@soundstop.test', 'Demo1234', 'Seller', 'Needle Drop Records, with orders waiting to ship'],
  ['fresh@soundstop.test', 'Demo1234', 'New seller', 'Fresh Pressings: unverified, so price reviews apply'],
  ['admin@soundstop.test', 'Admin1234', 'Admin', 'Moderation queue, users, policies and analytics'],
];

const side = (title, text) => html`<div class="side"><div class="disc">${raw(mediaSVG('vinyl', 'auth'))}</div>
  <h1 class="display" style="font-size:clamp(2rem,3.6vw,3rem);max-width:12ch;position:relative">${title}</h1><p style="max-width:40ch;font-size:1.1rem;opacity:.9;position:relative">${text}</p></div>`;

async function firebaseButton(el, next) {
  const cfg = store.state.config?.firebase;
  if (!cfg) return;
  const host = el.querySelector('#firebase');
  host.innerHTML = '<button type="button" class="btn block" data-google>Continue with Google</button><p class="small muted" style="text-align:center">or use your email</p>';
  host.querySelector('[data-google]').onclick = async () => {
    try {
      const { initializeApp } = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js');
      const { getAuth, GoogleAuthProvider, signInWithPopup } = await import('https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js');
      const app = initializeApp(cfg);
      const cred = await signInWithPopup(getAuth(app), new GoogleAuthProvider());
      const idToken = await cred.user.getIdToken();
      const out = await api('/auth/firebase', { method: 'POST', body: { idToken, display_name: cred.user.displayName } });
      store.signIn(out);
      location.hash = next;
    } catch (err) { toast(err.message || 'Google sign-in failed.', { type: 'error' }); }
  };
}

export async function renderLogin(el, { query }) {
  const next = query.next || '#/';
  mount(el, html`<div class="auth">${side('Welcome back to the bins.', 'Sign in to check out, track orders and manage your shop.')}
    <div class="main"><form novalidate id="login" class="stack" style="--gap:16px">
      <div><h2 class="h1">Sign in</h2><p class="muted" style="margin-top:6px">New here? <a href="#/register${next !== '#/' ? `?next=${encodeURIComponent(next)}` : ''}">Create an account</a></p></div>
      <div id="firebase"></div>
      <div class="field"><label for="email">Email</label><input class="input" id="email" name="email" type="email" autocomplete="email" required></div>
      <div class="field"><label for="password">Password</label><input class="input" id="password" name="password" type="password" autocomplete="current-password" required></div>
      <div id="form-error"></div>
      <button class="btn primary lg block" type="submit">Sign in</button>
      <div class="stack" style="--gap:8px;margin-top:8px"><p class="label-text">Demo accounts</p>
        <div class="demo-accounts">${DEMO.map(([e, p, role, hint]) => html`<button type="button" data-demo="${e}" data-pw="${p}"><span><b>${role}</b> <span class="small muted">${e}</span><span class="small muted" style="display:block">${hint}</span></span><span aria-hidden="true">${raw(icon('chevron', 18))}</span></button>`)}</div>
      </div>
    </form></div></div>`);
  firebaseButton(el, next);
  const form = el.querySelector('#login');
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-demo]');
    if (!b) return;
    form.email.value = b.dataset.demo; form.password.value = b.dataset.pw;
    form.requestSubmit();
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    el.querySelector('#form-error').innerHTML = '';
    try {
      const out = await api('/auth/login', { method: 'POST', body: formData(form) });
      location.hash = next;
      store.signIn(out);
      toast(`Signed in as ${out.user.display_name}.`, { type: 'ok' });
    } catch (err) {
      if (!showFieldErrors(form, err)) el.querySelector('#form-error').innerHTML = `<div class="notice danger">${err.message.replace(/</g, '&lt;')}</div>`;
    } finally { btn.disabled = false; }
  });
}

export async function renderRegister(el, { query }) {
  const next = query.next || '#/';
  mount(el, html`<div class="auth">${side('Start your collection.', 'Buy from independent shops, save searches to your want list, or open a shop of your own.')}
    <div class="main"><form novalidate id="register" class="stack" style="--gap:16px">
      <div><h2 class="h1">Create an account</h2><p class="muted" style="margin-top:6px">Already have one? <a href="#/login">Sign in</a></p></div>
      <div id="firebase"></div>
      <div class="field"><label for="display_name">Your name</label><input class="input" id="display_name" name="display_name" autocomplete="name" required minlength="2"></div>
      <div class="field"><label for="email">Email</label><input class="input" id="email" name="email" type="email" autocomplete="email" required></div>
      <div class="field"><label for="password">Password</label><input class="input" id="password" name="password" type="password" autocomplete="new-password" required minlength="8"><p class="hint">At least 8 characters, with a letter and a number.</p></div>
      <div id="form-error"></div>
      <button class="btn primary lg block" type="submit">Create account</button>
    </form></div></div>`);
  firebaseButton(el, next);
  const form = el.querySelector('#register');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const out = await api('/auth/register', { method: 'POST', body: formData(form) });
      location.hash = next;
      store.signIn(out);
      toast('Account created. Welcome to SoundStop.', { type: 'ok' });
    } catch (err) {
      if (!showFieldErrors(form, err)) el.querySelector('#form-error').innerHTML = `<div class="notice danger">${err.message.replace(/</g, '&lt;')}</div>`;
    } finally { btn.disabled = false; }
  });
}
