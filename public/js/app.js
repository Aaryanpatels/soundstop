// SoundStop front end: shell, routing and auth guards. No framework, no build step.
import { html, raw, esc, $, mount } from './ui/dom.js';
import { icon } from './ui/icons.js';
import { logoSVG } from './ui/cover.js';
import { store } from './store.js';
import { session } from './api.js';
import { route, resolve, go, parseHash } from './router.js';
import { toast } from './ui/overlay.js';
import { loading, errorView } from './ui/components.js';
import { openCart } from './pages/cart.js';

import * as home from './pages/home.js';
import * as browse from './pages/browse.js';
import * as record from './pages/record.js';
import * as seller from './pages/seller.js';
import * as auth from './pages/auth.js';
import * as checkout from './pages/checkout.js';
import * as orders from './pages/orders.js';
import * as account from './pages/account.js';
import * as sell from './pages/sell.js';
import * as admin from './pages/admin.js';
import * as policies from './pages/policies.js';

// ── Routes ──────────────────────────────────────────────────────────────────
route('/', home.render);
route('/browse', browse.render);
route('/record/:id', record.render);
route('/seller/:id', seller.render);
route('/login', auth.renderLogin, { guestOnly: true, bare: true });
route('/register', auth.renderRegister, { guestOnly: true, bare: true });
route('/checkout', checkout.render, { auth: true });
route('/orders', orders.renderList, { auth: true });
route('/orders/:id', orders.renderDetail, { auth: true });
route('/account', account.render, { auth: true });
route('/account/:tab', account.render, { auth: true });
route('/sell', sell.render, { auth: true });
route('/sell/:tab', sell.render, { auth: true });
route('/sell/:tab/:id', sell.render, { auth: true });
route('/admin', admin.render, { admin: true });
route('/admin/:tab', admin.render, { admin: true });
route('/policies', policies.render);

// ── Shell ───────────────────────────────────────────────────────────────────
function renderHeader() {
  const { user, cartCount, unread } = store.state;
  const { path, query } = parseHash();
  const active = (p) => (path === p || path.startsWith(p + '/') ? 'page' : null);
  mount($('#header'), html`<div class="wrap bar">
    <a class="brand" href="#/" aria-label="SoundStop home">${raw(logoSVG)}<span class="brand-word">SoundStop</span></a>
    <form class="search" role="search" id="site-search">
      <span class="icon">${raw(icon('search', 18))}</span>
      <label class="sr-only" for="q">Search records</label>
      <input id="q" name="q" type="search" placeholder="Search artist, album, label or barcode" value="${path === '/browse' ? query.q || '' : ''}" autocomplete="off">
      <button type="submit" aria-label="Search">${raw(icon('search', 17))}</button>
    </form>
    <nav class="nav" aria-label="Main">
      <a href="#/browse" aria-current="${active('/browse')}">${raw(icon('disc'))}<span class="label">Browse</span></a>
      ${user?.role === 'admin'
        ? html`<a href="#/admin" aria-current="${active('/admin')}">${raw(icon('shield'))}<span class="label">Admin</span></a>`
        : html`<a href="#/sell" aria-current="${active('/sell')}">${raw(icon('store'))}<span class="label">${user?.seller_id ? 'My shop' : 'Sell'}</span></a>`}
      ${user ? html`
        <a href="#/account/notifications" aria-label="Notifications${unread ? `, ${unread} unread` : ''}">${raw(icon('bell'))}${unread ? html`<span class="count">${unread > 99 ? '99+' : unread}</span>` : ''}</a>
        ${user.role !== 'admin' ? html`<button class="navbtn" data-cart aria-label="Cart, ${cartCount} items">${raw(icon('cart'))}<span class="label">Cart</span>${cartCount ? html`<span class="count">${cartCount}</span>` : ''}</button>` : ''}
        <div class="menu" id="account-menu">
          <button class="navbtn" aria-haspopup="true" aria-expanded="false" data-menu>${raw(icon('user'))}<span class="label clamp-1" style="max-width:9em">${user.display_name.split(' ')[0]}</span></button>
          <div class="menu-panel" role="menu">
            <div class="who"><b>${user.display_name}</b><div class="muted small">${user.email}</div></div>
            ${user.role !== 'admin' ? html`<a role="menuitem" href="#/orders">${raw(icon('package', 18))}Orders</a>
            <a role="menuitem" href="#/account/want-list">${raw(icon('heart', 18))}Want list</a>` : ''}
            <a role="menuitem" href="#/account">${raw(icon('user', 18))}Account</a>
            ${user.seller_id ? html`<a role="menuitem" href="#/sell">${raw(icon('store', 18))}Seller dashboard</a>` : ''}
            <a role="menuitem" href="#/policies">${raw(icon('book', 18))}Marketplace policies</a>
            <button role="menuitem" data-signout>${raw(icon('logout', 18))}Sign out</button>
          </div>
        </div>` : html`
        <a href="#/login">${raw(icon('user'))}<span class="label">Sign in</span></a>`}
    </nav></div>`);
}

function renderFooter() {
  mount($('#footer'), html`<div class="wrap cols">
    <div><a class="brand" href="#/" style="color:var(--ink);font-size:1.1rem">${raw(logoSVG)}<span>SoundStop</span></a>
      <p style="margin-top:12px;max-width:34ch">A marketplace for vinyl, CDs and cassettes, graded on the Goldmine scale by independent sellers.</p></div>
    <div><h4>Shop</h4><a href="#/browse?format=vinyl">Vinyl</a><a href="#/browse?format=cd">CDs</a><a href="#/browse?format=cassette">Cassettes</a><a href="#/browse?sort=newest">New arrivals</a></div>
    <div><h4>Sell</h4><a href="#/sell">Open a shop</a><a href="#/policies?q=commission">Fees</a><a href="#/policies?q=shipping">Shipping rules</a></div>
    <div><h4>Help</h4><a href="#/policies">Marketplace policies</a><a href="#/policies?q=cancel">Cancellations</a><a href="#/policies?q=review">Reviews</a></div>
  </div><div class="wrap" style="margin-top:28px">Software Engineering team project · Group 3 · Demo data only, no real payments.</div>`);
}

function renderBanner() {
  if (store.state.config?.preview) {
    mount($('#banner'), html`<div class="preview-banner">Live preview: the full app runs in your browser with demo data. Changes reset when you reload.</div>`);
  }
}

// ── Navigation ──────────────────────────────────────────────────────────────
let cleanup = null;
let navToken = 0;
async function navigate() {
  const r = resolve();
  // Fresh <main> per page so listeners bound by the previous page are dropped.
  const old = $('#main');
  const main = old.cloneNode(false);
  old.replaceWith(main);
  renderHeader();
  if (typeof cleanup === 'function') { try { cleanup(); } catch { /* ignore */ } }
  cleanup = null;
  const my = ++navToken;
  if (!r) { mount(main, errorView({ status: 404, message: 'That page does not exist.' })); return; }
  const { user } = store.state;
  if ((r.auth || r.admin) && !user) { go(`#/login?next=${encodeURIComponent(location.hash)}`); return; }
  if (r.admin && user.role !== 'admin') { mount(main, errorView({ status: 403, message: 'This area is for SoundStop admins.' })); return; }
  if (r.guestOnly && user) { go(r.query.next || '#/'); return; }
  $('#footer').hidden = !!r.bare;
  mount(main, loading());
  try {
    const out = await r.handler(main, { params: r.params, query: r.query, path: r.path, user, isCurrent: () => my === navToken });
    if (my === navToken) cleanup = out;
  } catch (err) {
    console.error(err);
    if (my === navToken) mount(main, errorView(err));
  }
  if (my === navToken && !location.hash.includes('#main')) window.scrollTo({ top: 0, behavior: 'instant' });
}

// ── Global events ───────────────────────────────────────────────────────────
document.addEventListener('submit', (e) => {
  if (e.target.id !== 'site-search') return;
  e.preventDefault();
  const q = e.target.q.value.trim();
  go(`#/browse${q ? `?q=${encodeURIComponent(q)}` : ''}`);
});
document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-menu], [data-signout], [data-cart]');
  const menu = $('#account-menu');
  if (menu && !e.target.closest('#account-menu')) { menu.removeAttribute('data-open'); menu.querySelector('[data-menu]')?.setAttribute('aria-expanded', 'false'); }
  if (!t) return;
  if (t.matches('[data-menu]')) {
    const open = !menu.hasAttribute('data-open');
    menu.toggleAttribute('data-open', open);
    t.setAttribute('aria-expanded', String(open));
  } else if (t.matches('[data-signout]')) {
    store.signOut();
    toast('Signed out.');
    go('#/');
  } else if (t.matches('[data-cart]')) {
    openCart();
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) { e.preventDefault(); $('#q')?.focus(); }
  if (e.key === 'Escape') $('#account-menu')?.removeAttribute('data-open');
});
// Real cover art that fails to load falls back to the drawn sleeve underneath.
document.addEventListener('error', (e) => { if (e.target?.matches?.('img[data-cover]')) e.target.remove(); }, true);
session.onExpired(() => { store.signOut(); toast('Your session expired. Sign in again.', { type: 'error' }); });

let lastUser = undefined;
store.subscribe((s) => {
  renderHeader();
  const uid = s.user?.id ?? null;
  if (lastUser !== undefined && uid !== lastUser) navigate();
  lastUser = uid;
});
window.addEventListener('hashchange', navigate);
setInterval(() => store.refreshCounts(), 45000);

await store.init();
lastUser = store.state.user?.id ?? null;
renderBanner();
renderFooter();
navigate();
