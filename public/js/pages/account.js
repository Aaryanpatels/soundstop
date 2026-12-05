import { html, raw, mount, $, formData, showFieldErrors } from '../ui/dom.js';
import { api } from '../api.js';
import { store } from '../store.js';
import { go } from '../router.js';
import { empty } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { money, FORMAT_LABEL, ago, date } from '../ui/format.js';
import { toast, confirmDialog, withBusy } from '../ui/overlay.js';

const TABS = [['profile', 'Profile', 'user'], ['addresses', 'Addresses', 'truck'], ['want-list', 'Want list', 'heart'], ['notifications', 'Notifications', 'bell']];

export async function render(el, { params }) {
  const tab = params.tab || 'profile';
  const user = store.state.user;
  const nav = html`<nav class="sidenav" aria-label="Account"><div class="title">Account</div>
    ${TABS.filter(([k]) => user.role !== 'admin' || ['profile', 'notifications'].includes(k)).map(([k, l, i]) => html`<a href="#/account/${k}" aria-current="${tab === k ? 'page' : null}">${raw(icon(i, 18))}${l}${k === 'notifications' && store.state.unread ? html`<span class="badge brand">${store.state.unread}</span>` : ''}</a>`)}
    <a href="#/orders">${raw(icon('package', 18))}Orders</a></nav>`;
  let body = '';

  if (tab === 'profile') {
    body = html`<h1 style="margin-bottom:20px">Profile</h1>
      <form class="panel stack" id="profile" style="--gap:16px;max-width:560px" novalidate>
        <div class="field"><label for="dn">Display name</label><input class="input" id="dn" name="display_name" value="${user.display_name}" required minlength="2" maxlength="60"></div>
        <div class="field"><span class="label-text">Email</span><p>${user.email}</p></div>
        <div class="field"><span class="label-text">Account type</span><p style="text-transform:capitalize">${user.role}${user.shop_name ? html` · <a href="#/seller/${user.seller_id}">${user.shop_name}</a>` : ''}</p></div>
        <div><button class="btn primary" type="submit">Save changes</button></div>
      </form>
      ${!user.seller_id && user.role !== 'admin' ? html`<div class="panel flat" style="margin-top:20px;max-width:560px"><h2 class="h3">Sell your records</h2><p class="muted" style="margin:6px 0 14px">Open a shop to list records and reach collectors across the country.</p><a class="btn" href="#/sell">Open a shop</a></div>` : ''}`;
  } else if (tab === 'addresses') {
    const { addresses } = await api('/me/addresses');
    body = html`<h1 style="margin-bottom:20px">Addresses</h1>
      <div class="grid cols-2" style="margin-bottom:24px">${addresses.map((a) => html`<div class="panel"><div class="row between top"><div><b>${a.full_name}</b> ${a.is_default ? html`<span class="badge ok">Default</span>` : ''}
        <p class="muted" style="margin-top:6px">${a.line1}${a.line2 ? `, ${a.line2}` : ''}<br>${a.city}, ${a.state} ${a.postal_code}</p></div>
        <button class="btn ghost sm icon" data-del-address="${a.id}" aria-label="Delete address">${raw(icon('trash', 16))}</button></div></div>`)}</div>
      <form class="panel form-grid" id="address" novalidate style="max-width:720px"><h2 class="h3 span-6">Add an address</h2>
        <div class="field span-6"><label for="a1">Full name</label><input class="input" id="a1" name="full_name" value="${user.display_name}"></div>
        <div class="field span-4"><label for="a2">Street address</label><input class="input" id="a2" name="line1"></div>
        <div class="field span-2"><label for="a3">Apt, suite</label><input class="input" id="a3" name="line2"></div>
        <div class="field span-3"><label for="a4">City</label><input class="input" id="a4" name="city"></div>
        <div class="field" style="grid-column:span 1"><label for="a5">State</label><input class="input" id="a5" name="state" maxlength="2" style="text-transform:uppercase"></div>
        <div class="field span-2"><label for="a6">ZIP code</label><input class="input" id="a6" name="postal_code" inputmode="numeric"></div>
        <label class="check span-6"><input type="checkbox" name="is_default">Make this my default address</label>
        <div class="span-6"><button class="btn primary" type="submit">Save address</button></div></form>`;
  } else if (tab === 'want-list') {
    const { wants } = await api('/want-list');
    body = html`<h1>Want list</h1><p class="muted" style="margin:6px 0 20px;max-width:60ch">Save a search and we notify you the moment a matching copy is listed. Matching uses the same search as the catalog.</p>
      <form class="panel form-grid" id="want" novalidate style="margin-bottom:24px">
        <div class="field span-3"><label for="wq">Artist, album or label</label><input class="input" id="wq" name="query" placeholder="Alice Coltrane" required></div>
        <div class="field span-1" style="grid-column:span 1"><label for="wf">Format</label><select class="select" id="wf" name="format"><option value="">Any</option><option value="vinyl">Vinyl</option><option value="cd">CD</option><option value="cassette">Cassette</option></select></div>
        <div class="field span-2"><label for="wp">Max price</label><div class="input-prefix"><span>$</span><input class="input" id="wp" name="max_price" inputmode="decimal" placeholder="Any"></div></div>
        <div class="span-6"><button class="btn primary" type="submit">${raw(icon('plus', 18))}Add to want list</button></div></form>
      ${wants.length ? html`<div class="table-wrap"><table class="data stack"><thead><tr><th>Search</th><th>Format</th><th>Max price</th><th>In stock now</th><th>Last match</th><th></th></tr></thead><tbody>
        ${wants.map((w) => html`<tr><td class="cell-first"><b>${w.query}</b></td><td data-l="Format">${w.format ? FORMAT_LABEL[w.format] : 'Any'}</td><td data-l="Max price">${w.max_price_cents ? money(w.max_price_cents) : 'Any'}</td>
          <td data-l="In stock now">${w.matches ? html`<a href="#/browse?q=${encodeURIComponent(w.query)}${w.format ? `&format=${w.format}` : ''}${w.max_price_cents ? `&max_price=${w.max_price_cents}` : ''}">${w.matches} ${w.matches === 1 ? 'copy' : 'copies'}</a>` : html`<span class="muted">None yet</span>`}</td>
          <td data-l="Last match">${w.last_matched_at ? ago(w.last_matched_at) : '—'}</td><td class="r"><button class="btn ghost sm" data-del-want="${w.id}">Remove</button></td></tr>`)}</tbody></table></div>`
        : empty({ title: 'Your want list is empty', text: 'Add an artist or album above. We will tell you when a copy shows up.' })}`;
  } else if (tab === 'notifications') {
    const { notifications } = await api('/notifications');
    body = html`<div class="section-head"><h1>Notifications</h1>${notifications.some((n) => !n.read_at) ? html`<button class="btn sm" data-read-all>Mark all as read</button>` : ''}</div>
      ${notifications.length ? html`<div class="panel" style="padding-block:4px">${notifications.map((n) => html`<a class="notif ${n.read_at ? '' : 'unread'}" href="${n.link || '#/account/notifications'}" data-nid="${n.id}"><span class="u"></span>
        <div><b>${n.title}</b>${n.body ? html`<p class="small muted">${n.body}</p>` : ''}<p class="small muted">${ago(n.created_at)}</p></div></a>`)}</div>`
        : empty({ title: 'Nothing new', text: 'Order updates, sales and want-list matches show up here.' })}`;
  }

  mount(el, html`<div class="wrap page"><div class="workspace">${nav}<section>${body}</section></div></div>`);

  el.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const btn = form.querySelector('[type=submit]');
    const v = formData(form);
    try {
      await withBusy(btn, async () => {
        try {
          if (form.id === 'profile') { const { user: u } = await api('/me', { method: 'PATCH', body: v }); store.setUser(u); toast('Profile saved.', { type: 'ok' }); }
          if (form.id === 'address') { await api('/me/addresses', { method: 'POST', body: { ...v, line2: v.line2 || null, state: (v.state || '').toUpperCase(), is_default: !!v.is_default } }); toast('Address saved.', { type: 'ok' }); go('#/account/addresses'); }
          if (form.id === 'want') { await api('/want-list', { method: 'POST', body: { query: v.query, format: v.format || null, max_price_cents: v.max_price ? Math.round(parseFloat(v.max_price) * 100) : null } }); toast('Added to your want list.', { type: 'ok' }); go('#/account/want-list'); }
        } catch (err) { if (showFieldErrors(form, err)) { err.message = 'Check the highlighted fields.'; } throw err; }
      });
    } catch { /* toasted */ }
  });
  el.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-del-address], [data-del-want], [data-read-all], [data-nid]');
    if (!t) return;
    if (t.dataset.nid) { api('/notifications/read', { method: 'POST', body: { ids: [Number(t.dataset.nid)] } }).then(() => store.refreshCounts()); return; }
    if (t.dataset.delAddress && await confirmDialog({ title: 'Delete this address?', message: 'Past orders keep their shipping details.', confirmLabel: 'Delete', danger: true })) {
      await withBusy(t, () => api(`/me/addresses/${t.dataset.delAddress}`, { method: 'DELETE' })); go('#/account/addresses');
    }
    if (t.dataset.delWant) { await withBusy(t, () => api(`/want-list/${t.dataset.delWant}`, { method: 'DELETE' })); go('#/account/want-list'); }
    if (t.matches('[data-read-all]')) { await api('/notifications/read', { method: 'POST', body: {} }); await store.refreshCounts(); go('#/account/notifications'); }
  });
  void $; void date;
}
