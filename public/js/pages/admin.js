// Admin console: marketplace analytics, moderation queue, user management,
// live business-policy editor and the audit log.
import { html, raw, mount, $ } from '../ui/dom.js';
import { api } from '../api.js';
import { go } from '../router.js';
import { thumb, empty, badge, notice, stars } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { columnChart, hbars } from '../ui/chart.js';
import { money, moneyShort, FORMAT_LABEL, LISTING_STATUS, ORDER_STATUS, date, ago, dateTime } from '../ui/format.js';
import { toast, openDialog, confirmDialog, withBusy } from '../ui/overlay.js';

const TABS = [['', 'Overview', 'chart'], ['listings', 'Listings', 'disc'], ['users', 'Users', 'users'], ['policies', 'Policies', 'sliders'], ['audit', 'Audit log', 'log']];

export async function render(el, ctx) {
  const tab = ctx.params.tab || '';
  const { total: flagged } = await api('/admin/listings', { query: { flagged: true, limit: 1 } });
  mount(el, html`<div class="wrap page"><div class="workspace">
    <nav class="sidenav" aria-label="Admin"><div class="title">Admin</div>
      ${TABS.map(([k, l, i]) => html`<a href="#/admin${k ? `/${k}` : ''}" aria-current="${tab === k ? 'page' : null}">${raw(icon(i, 18))}${l}${k === 'listings' && flagged ? html`<span class="badge warn">${flagged}</span>` : ''}</a>`)}</nav>
    <section id="pane"></section></div></div>`);
  const pane = $('#pane', el);
  return ({ '': overview, listings, users, policies, audit }[tab] || overview)(pane, ctx);
}

async function overview(pane) {
  const d = await api('/admin/dashboard');
  const pct = (a, b) => (b ? Math.round(((a - b) / b) * 100) : null);
  const gd = pct(d.kpi.gmv, d.kpi.prev_gmv), od = pct(d.kpi.orders, d.kpi.prev_orders);
  const delta = (v) => (v == null ? '' : html`<span class="delta ${v >= 0 ? 'up' : 'down'}">${v >= 0 ? '▲' : '▼'} ${Math.abs(v)}% vs previous 30 days</span>`);
  const byStatus = Object.fromEntries(d.orders_by_status.map((s) => [s.status, s.n]));
  const listingsBy = Object.fromEntries(d.listings_by_status.map((s) => [s.status, s.n]));
  mount(pane, html`<div class="section-head"><div><h1>Marketplace overview</h1><p class="muted" style="margin-top:6px">Last 30 days</p></div><button class="btn sm" data-jobs>${raw(icon('refresh', 16))}Run scheduled jobs now</button></div>
    ${d.kpi.late_shipments || listingsBy.pending_review ? html`<div class="stack" style="--gap:10px;margin-bottom:18px">
      ${listingsBy.pending_review ? notice(html`<b>${listingsBy.pending_review} ${listingsBy.pending_review === 1 ? 'listing is' : 'listings are'} waiting for review.</b> <a href="#/admin/listings?flagged=true">Open the queue</a>`, 'warn') : ''}
      ${d.kpi.late_shipments ? notice(html`${d.kpi.late_shipments} paid ${d.kpi.late_shipments === 1 ? 'item has' : 'items have'} not shipped within the shipping deadline.`, 'danger') : ''}</div>` : ''}
    <div class="grid cols-4" style="margin-bottom:20px">
      <div class="panel kpi"><span class="l">Gross sales (GMV)</span><span class="v">${moneyShort(d.kpi.gmv)}</span>${delta(gd)}</div>
      <div class="panel kpi"><span class="l">Commission earned</span><span class="v">${moneyShort(d.kpi.revenue)}</span><span class="small muted">at ${d.kpi.take_rate_pct}% current rate</span></div>
      <div class="panel kpi"><span class="l">Paid orders</span><span class="v">${d.kpi.orders}</span>${delta(od)}</div>
      <div class="panel kpi"><span class="l">Active buyers</span><span class="v">${d.kpi.buyers}</span><span class="small muted">placed an order</span></div>
    </div>
    <div class="panel" style="margin-bottom:20px"><div class="panel-head"><h2 class="h3">Daily gross sales</h2></div><div id="gmv"></div></div>
    <div class="grid cols-3" style="margin-bottom:20px">
      <div class="panel"><h2 class="h3" style="margin-bottom:14px">Sales by format</h2>${raw(hbars(d.by_format.map((f) => ({ label: FORMAT_LABEL[f.format], value: f.gmv, display: moneyShort(f.gmv) }))))}</div>
      <div class="panel"><h2 class="h3" style="margin-bottom:14px">Top genres (units)</h2>${raw(hbars(d.top_genres.map((g) => ({ label: g.name, value: g.units })), { color: 'var(--ink)' }))}</div>
      <div class="panel"><h2 class="h3" style="margin-bottom:14px">Orders by status</h2><table class="data"><tbody>${Object.entries(ORDER_STATUS).map(([k, v]) => html`<tr><td>${badge(v)}</td><td class="r num">${byStatus[k] || 0}</td></tr>`)}</tbody></table></div>
    </div>
    <div class="panel"><h2 class="h3" style="margin-bottom:12px">Top sellers (all time)</h2><div class="table-wrap" style="border:0"><table class="data stack"><thead><tr><th>Shop</th><th>Rating</th><th class="r">Records sold</th><th class="r">Gross sales</th></tr></thead><tbody>
      ${d.top_sellers.map((s) => html`<tr><td class="cell-first"><a href="#/seller/${s.id}"><b>${s.shop_name}</b></a> ${s.verified ? html`<span class="verified">${raw(icon('shield', 14))}</span>` : ''}</td><td data-l="Rating">${stars(s.rating)}</td><td data-l="Sold" class="r num">${s.units}</td><td data-l="Gross" class="r money">${money(s.gmv)}</td></tr>`)}</tbody></table></div></div>`);
  columnChart($('#gmv', pane), d.daily.map((x) => ({ label: x.day.slice(5).replace('-', '/'), full: date(x.day + 'T12:00:00'), value: x.gmv })), { format: moneyShort, ariaLabel: 'Daily gross sales, last 30 days' });
  pane.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-jobs]');
    if (t) await withBusy(t, async () => { const { result } = await api('/admin/jobs/run', { method: 'POST' }); toast(`Jobs ran: ${result.expired} orders expired, ${result.delivered} items delivered, ${result.pruned} stale cart items removed.`, { type: 'ok' }); });
  });
}

async function listings(pane, { query }) {
  const flagged = query.flagged === 'true';
  const status = query.status || '';
  const { listings: rows, total } = await api('/admin/listings', { query: { q: query.q, status, flagged: flagged || undefined, limit: 100 } });
  mount(pane, html`<div class="section-head"><div><h1>Listings</h1><p class="muted" style="margin-top:6px">${total} ${total === 1 ? 'listing' : 'listings'}</p></div></div>
    <div class="row between" style="margin-bottom:16px">
      <div class="seg">${[['', '', 'All'], ['true', '', 'Needs review'], ['', 'active', 'Live'], ['', 'removed', 'Removed']].map(([f, s, l]) => html`<a href="#/admin/listings?${new URLSearchParams({ ...(f && { flagged: f }), ...(s && { status: s }) })}" aria-current="${flagged === (f === 'true') && status === s ? 'page' : null}">${l}</a>`)}</div>
      <form id="aq" role="search"><label class="sr-only" for="aqi">Search listings</label><input id="aqi" class="input" name="q" placeholder="Search title, artist or seller" value="${query.q || ''}" style="min-width:260px"></form>
    </div>
    ${rows.length ? html`<div class="table-wrap"><table class="data stack"><thead><tr><th>Listing</th><th>Seller</th><th class="r">Price</th><th>Status</th><th></th></tr></thead><tbody>
      ${rows.map((p) => html`<tr><td class="cell-first"><div class="cell-item">${thumb(p)}<div><a href="#/record/${p.id}"><b class="clamp-1">${p.title}</b></a><div class="small muted">${p.artist} · ${FORMAT_LABEL[p.format]} · ${p.media_condition} · listed ${ago(p.created_at)}</div></div></div></td>
        <td data-l="Seller"><a href="#/seller/${p.seller_id}">${p.seller_name}</a>${p.seller_verified ? ' ✓' : ''}</td><td data-l="Price" class="r money">${money(p.price_cents)}</td>
        <td data-l="Status">${badge(LISTING_STATUS[p.status])}${p.flag_reason ? html`<div class="small muted" style="max-width:30ch">${p.flag_reason}</div>` : ''}${p.removal_reason ? html`<div class="small" style="color:var(--danger);max-width:30ch">${p.removal_reason}</div>` : ''}</td>
        <td class="r nowrap">${p.status === 'pending_review' ? html`<button class="btn sm primary" data-approve="${p.id}">Approve</button> ` : ''}
          ${p.status === 'removed' ? html`<button class="btn sm" data-restore="${p.id}">Restore</button>` : html`<button class="btn sm danger" data-remove="${p.id}" data-title="${p.artist} – ${p.title}" data-seller="${p.seller_name}">Remove listing</button>`}</td></tr>`)}
    </tbody></table></div>` : empty({ title: flagged ? 'The review queue is empty' : 'No listings match', text: flagged ? 'Listings flagged by the price checks appear here.' : '' })}`);
  $('#aq', pane).addEventListener('submit', (e) => { e.preventDefault(); go(`#/admin/listings?${new URLSearchParams({ ...(flagged && { flagged: 'true' }), ...(status && { status }), q: e.target.q.value })}`); });
  pane.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.remove) {
      const reason = await confirmDialog({ title: 'Remove this listing?', message: `"${t.dataset.title}" from ${t.dataset.seller} will be hidden from buyers and removed from carts. Past orders keep their details. The seller sees your reason.`, confirmLabel: 'Remove listing', danger: true, reason: true, reasonLabel: 'Reason for removal', reasonHint: 'For example: counterfeit pressing, misleading grade, prohibited item.' });
      if (reason) await withBusy(t, () => api(`/admin/listings/${t.dataset.remove}/remove`, { method: 'POST', body: { reason } })).then(() => { toast('Listing removed and the seller notified.', { type: 'ok' }); go(location.hash); });
    }
    if (t.dataset.restore) await withBusy(t, () => api(`/admin/listings/${t.dataset.restore}/restore`, { method: 'POST', body: {} })).then(() => { toast('Listing restored.'); go(location.hash); });
    if (t.dataset.approve) await withBusy(t, () => api(`/admin/listings/${t.dataset.approve}/approve`, { method: 'POST' })).then(() => { toast('Approved. The listing is live.', { type: 'ok' }); go(location.hash); });
  });
}

async function users(pane, { query }) {
  const { users: rows } = await api('/admin/users', { query: { q: query.q, role: query.role, status: query.status } });
  mount(pane, html`<div class="section-head"><h1>Users</h1></div>
    <div class="row between" style="margin-bottom:16px">
      <div class="seg">${[['', '', 'All'], ['seller', '', 'Sellers'], ['buyer', '', 'Buyers'], ['', 'suspended', 'Suspended']].map(([r, s, l]) => html`<a href="#/admin/users?${new URLSearchParams({ ...(r && { role: r }), ...(s && { status: s }) })}" aria-current="${(query.role || '') === r && (query.status || '') === s ? 'page' : null}">${l}</a>`)}</div>
      <form id="uq" role="search"><label class="sr-only" for="uqi">Search users</label><input id="uqi" class="input" name="q" placeholder="Search name, email or shop" value="${query.q || ''}" style="min-width:260px"></form>
    </div>
    <div class="table-wrap"><table class="data stack"><thead><tr><th>User</th><th>Role</th><th class="r">Orders</th><th>Shop</th><th>Status</th><th></th></tr></thead><tbody>
      ${rows.map((u) => html`<tr><td class="cell-first"><b>${u.display_name}</b><div class="small muted">${u.email} · joined ${date(u.created_at)}</div></td>
        <td data-l="Role" style="text-transform:capitalize">${u.role}</td><td data-l="Orders" class="r num">${u.orders}</td>
        <td data-l="Shop">${u.seller_id ? html`<a href="#/seller/${u.seller_id}">${u.shop_name}</a> <span class="small muted">${u.active_listings} live</span> ${u.verified ? html`<span class="verified">${raw(icon('shield', 14))}Verified</span>` : ''}` : '—'}</td>
        <td data-l="Status">${u.status === 'active' ? badge(['Active', 'ok']) : badge(['Suspended', 'danger'])}${u.suspended_reason ? html`<div class="small muted" style="max-width:26ch">${u.suspended_reason}</div>` : ''}</td>
        <td class="r nowrap">${u.seller_id ? html`<button class="btn sm" data-verify="${u.seller_id}" data-v="${!u.verified}">${u.verified ? 'Unverify' : 'Verify shop'}</button> ` : ''}
          ${u.role !== 'admin' ? (u.status === 'active' ? html`<button class="btn sm danger" data-suspend="${u.id}" data-name="${u.display_name}">Suspend</button>` : html`<button class="btn sm" data-reinstate="${u.id}">Reinstate</button>`) : ''}</td></tr>`)}
    </tbody></table></div>`);
  $('#uq', pane).addEventListener('submit', (e) => { e.preventDefault(); go(`#/admin/users?q=${encodeURIComponent(e.target.q.value)}`); });
  pane.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.suspend) {
      const reason = await confirmDialog({ title: `Suspend ${t.dataset.name}?`, message: 'They are signed out, cannot sign in, and their listings are hidden from buyers. Order history is kept.', confirmLabel: 'Suspend account', danger: true, reason: true, reasonLabel: 'Reason (shown to the user)' });
      if (reason) await withBusy(t, () => api(`/admin/users/${t.dataset.suspend}/status`, { method: 'POST', body: { status: 'suspended', reason } })).then(() => { toast('Account suspended.'); go(location.hash); });
    }
    if (t.dataset.reinstate) await withBusy(t, () => api(`/admin/users/${t.dataset.reinstate}/status`, { method: 'POST', body: { status: 'active' } })).then(() => { toast('Account reinstated.', { type: 'ok' }); go(location.hash); });
    if (t.dataset.verify) await withBusy(t, () => api(`/admin/sellers/${t.dataset.verify}/verify`, { method: 'POST', body: { verified: t.dataset.v === 'true' } })).then(() => { toast(t.dataset.v === 'true' ? 'Shop verified.' : 'Verification removed.'); go(location.hash); });
  });
}

const fmtValue = (p) => {
  if (p.value_type === 'money') return money(p.value);
  if (p.value_type === 'json') return null;
  if (p.key.endsWith('_pct')) return `${p.value}%`;
  if (p.key.endsWith('_minutes')) return `${p.value} min`;
  if (p.key.endsWith('_hours')) return `${p.value} h`;
  if (p.key.endsWith('_days')) return `${p.value} days`;
  if (p.key.endsWith('_multiplier')) return `${p.value}×`;
  return String(p.value);
};

async function policies(pane) {
  const { policies: rows } = await api('/admin/policies');
  const cats = [...new Set(rows.map((p) => p.category))];
  mount(pane, html`<div class="section-head"><div><h1>Business policies</h1><p class="muted" style="margin-top:6px;max-width:62ch">Every rule SoundStop enforces lives here. Changes apply within seconds, are validated, and are recorded in the audit log.</p></div><a class="btn ghost" href="#/policies">View public page</a></div>
    ${cats.map((c) => html`<h2 class="h3" style="margin:26px 0 12px">${c}</h2><div class="grid cols-2">${rows.filter((p) => p.category === c).map((p) => html`<div class="policy-card">
      <div class="row between top"><b>${p.label}</b>${fmtValue(p) ? html`<span class="money" style="font-size:1.15rem">${fmtValue(p)}</span>` : ''}</div>
      <p class="small muted">${p.description}</p>
      ${p.value_type === 'json' ? html`<code class="code" style="display:block;white-space:pre-wrap">${JSON.stringify(p.value)}</code>` : ''}
      <div class="row between"><span class="small muted">Updated ${ago(p.updated_at)}</span><button class="btn sm" data-edit="${p.key}">Change</button></div></div>`)}</div>`)}`);
  pane.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-edit]');
    if (!t) return;
    const p = rows.find((x) => x.key === t.dataset.edit);
    const isJson = p.value_type === 'json';
    const isMoney = p.value_type === 'money';
    await openDialog({
      title: p.label, submitLabel: 'Save policy', wide: isJson,
      body: String(html`<p class="small muted" style="margin-bottom:14px">${p.description}</p>
        <div class="field"><label for="pv">${isJson ? 'Value (JSON)' : isMoney ? 'Amount in dollars' : 'Value'}</label>
          ${isJson ? html`<textarea class="code" id="pv" name="value">${JSON.stringify(p.value, null, 2)}</textarea>`
            : html`<div class="${isMoney ? 'input-prefix' : ''}">${isMoney ? html`<span>$</span>` : ''}<input class="input" id="pv" name="value" inputmode="decimal" value="${isMoney ? (p.value / 100).toFixed(2) : p.value}"></div>`}
          ${p.constraints?.min != null ? html`<p class="hint">Allowed: ${isMoney ? money(p.constraints.min) : p.constraints.min} to ${isMoney ? money(p.constraints.max) : p.constraints.max}</p>` : ''}</div>
        <div class="field" style="margin-top:12px"><label for="pr">Why are you changing it? (audit log)</label><input class="input" id="pr" name="reason" maxlength="300"></div>`),
      onSubmit: async (form) => {
        let value;
        try {
          value = isJson ? JSON.parse(form.value.value) : isMoney ? Math.round(parseFloat(form.value.value) * 100) : Number(form.value.value);
        } catch { toast('That is not valid JSON.', { type: 'error' }); return false; }
        try { await api(`/admin/policies/${p.key}`, { method: 'PUT', body: { value, reason: form.reason.value || undefined } }); toast(`${p.label} updated.`, { type: 'ok' }); go(location.hash); }
        catch (err) { toast(err.message, { type: 'error' }); return false; }
      },
    });
  });
}

async function audit(pane) {
  const { actions } = await api('/admin/audit');
  mount(pane, html`<div class="section-head"><h1>Audit log</h1></div>
    ${actions.length ? html`<div class="table-wrap"><table class="data stack"><thead><tr><th>When</th><th>Admin</th><th>Action</th><th>Target</th><th>Reason / change</th></tr></thead><tbody>
      ${actions.map((a) => html`<tr><td class="cell-first nowrap">${dateTime(a.created_at)}</td><td data-l="Admin">${a.admin_name || 'System'}</td><td data-l="Action"><span class="badge">${a.action.replace(/_/g, ' ')}</span></td>
        <td data-l="Target">${a.target_type === 'product' ? html`<a href="#/record/${a.target_id}">Listing #${a.target_id}</a>` : a.target_type === 'policy' ? html`<code class="code">${a.target_id}</code>` : `${a.target_type} #${a.target_id}`}</td>
        <td data-l="Reason" style="max-width:42ch">${a.reason || '—'}</td></tr>`)}</tbody></table></div>` : empty({ title: 'No admin actions yet' })}`);
}
