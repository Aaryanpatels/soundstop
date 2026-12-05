// Seller workspace: onboarding, dashboard, listings, listing editor with
// MusicBrainz autofill, fulfillment queue and review replies.
import { html, raw, mount, $, $$, formData, showFieldErrors } from '../ui/dom.js';
import { api } from '../api.js';
import { store } from '../store.js';
import { go } from '../router.js';
import { thumb, empty, badge, notice, stars, sticker } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { columnChart } from '../ui/chart.js';
import { sleeveSVG } from '../ui/cover.js';
import { money, moneyShort, FORMAT_LABEL, GRADES, GRADE_LABEL, LISTING_STATUS, ITEM_STATUS, date, ago } from '../ui/format.js';
import { toast, openDialog, confirmDialog, withBusy } from '../ui/overlay.js';

const TABS = [['', 'Overview', 'chart'], ['listings', 'Listings', 'list'], ['new', 'New listing', 'plus'], ['orders', 'Orders', 'package'], ['reviews', 'Reviews', 'star'], ['shop', 'Shop settings', 'store']];

export async function render(el, ctx) {
  const user = store.state.user;
  if (user.role === 'admin') { go('#/admin'); return; }
  if (!user.seller_id) return onboarding(el);
  const tab = ctx.params.tab || '';
  const dash = tab === '' ? await api('/seller/dashboard') : null;
  const pendingBadge = dash?.to_ship?.pending;
  const nav = html`<nav class="sidenav" aria-label="Seller"><div class="title">${user.shop_name}</div>
    ${TABS.map(([k, l, i]) => html`<a href="#/sell${k ? `/${k}` : ''}" aria-current="${(tab === k || (tab === 'edit' && k === 'new')) ? 'page' : null}">${raw(icon(i, 18))}${l}${k === 'orders' && pendingBadge ? html`<span class="badge warn">${pendingBadge}</span>` : ''}</a>`)}
    <a href="#/seller/${user.seller_id}">${raw(icon('eye', 18))}View shop page</a></nav>`;
  mount(el, html`<div class="wrap page"><div class="workspace">${nav}<section id="pane"></section></div></div>`);
  const pane = $('#pane', el);
  const views = { '': overview, listings, new: editor, edit: editor, orders, reviews, shop };
  return (views[tab] || overview)(pane, { ...ctx, dash, user });
}

// ── Onboarding ──────────────────────────────────────────────────────────────
function onboarding(el) {
  mount(el, html`<div class="wrap page" style="max-width:760px">
    <h1 class="display" style="font-size:clamp(2rem,4vw,3rem)">Open your record shop</h1>
    <p class="lede" style="margin:14px 0 26px">Tell buyers who you are and where you ship from. You can start listing right after.</p>
    <form class="panel form-grid" id="onboard" novalidate>
      <div class="field span-6"><label for="sn">Shop name</label><input class="input" id="sn" name="shop_name" required minlength="3" maxlength="60" placeholder="e.g. Basement Crates"></div>
      <div class="field span-3"><label for="ss">Ships from (state)</label><input class="input" id="ss" name="ships_from_state" maxlength="2" placeholder="NJ" style="text-transform:uppercase"></div>
      <div class="field span-3"><label for="hd">Handling time</label><select class="select" id="hd" name="handling_days">${[1, 2, 3, 4, 5].map((d) => html`<option value="${d}" ${d === 2 ? 'selected' : ''}>${d} business ${d === 1 ? 'day' : 'days'}</option>`)}</select></div>
      <div class="field span-6"><label for="bio">About your shop</label><textarea class="textarea" id="bio" name="bio" maxlength="600" placeholder="How you grade, how you pack, what you specialise in."></textarea></div>
      <div class="span-6">${notice('New shops are unverified. Listings priced at or above the new-seller review amount are checked by an admin before they go live, and there is a limit on live listings until an admin verifies you. See the marketplace policies for the current numbers.')}</div>
      <div class="span-6"><button class="btn primary lg" type="submit">Open my shop</button></div>
    </form></div>`);
  $('#onboard', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target;
    const v = formData(form);
    try {
      const out = await api('/sellers', { method: 'POST', body: { ...v, ships_from_state: (v.ships_from_state || '').toUpperCase(), handling_days: Number(v.handling_days) } });
      store.signIn(out);
      toast(`${out.user.shop_name} is open. Add your first listing.`, { type: 'ok' });
      go('#/sell/new');
    } catch (err) { if (!showFieldErrors(form, err)) toast(err.message, { type: 'error' }); }
  });
}

// ── Overview ────────────────────────────────────────────────────────────────
function overview(pane, { dash: d, user }) {
  const inv = Object.fromEntries(d.inventory.map((i) => [i.status, i]));
  mount(pane, html`<div class="section-head"><div><h1>Overview</h1><p class="muted" style="margin-top:6px">Last 30 days · commission ${d.commission_rate_pct}%</p></div><a class="btn primary" href="#/sell/new">${raw(icon('plus', 18))}New listing</a></div>
    ${d.to_ship.overdue ? html`<div style="margin-bottom:16px">${notice(html`<b>${d.to_ship.overdue} ${d.to_ship.overdue === 1 ? 'item is' : 'items are'} past the ${d.ship_deadline_days}-day shipping deadline.</b> <a href="#/sell/orders">Ship now</a>`, 'danger')}</div>`
      : d.to_ship.pending ? html`<div style="margin-bottom:16px">${notice(html`${d.to_ship.pending} ${d.to_ship.pending === 1 ? 'item is' : 'items are'} waiting to ship. <a href="#/sell/orders">Go to orders</a>`, 'warn')}</div>` : ''}
    <div class="grid cols-4" style="margin-bottom:20px">
      <div class="panel kpi"><span class="l">Sales</span><span class="v">${moneyShort(d.kpi.gross)}</span><span class="small muted">${d.kpi.units} records</span></div>
      <div class="panel kpi"><span class="l">Your payout</span><span class="v">${moneyShort(d.kpi.payout)}</span><span class="small muted">after ${money(d.kpi.fees)} fees, incl. shipping</span></div>
      <div class="panel kpi"><span class="l">Rating</span><span class="v">${d.rating.avg ? d.rating.avg.toFixed(1) : '—'}</span><span class="small muted">${d.rating.n} reviews</span></div>
      <div class="panel kpi"><span class="l">Live listings</span><span class="v">${inv.active?.n || 0}</span><span class="small muted">${money(inv.active?.value || 0)} of stock</span></div>
    </div>
    <div class="panel" style="margin-bottom:20px"><div class="panel-head"><h2 class="h3">Daily sales</h2><span class="muted small">Item revenue, before fees</span></div><div id="chart"></div></div>
    <div class="grid cols-2">
      <div class="panel"><h2 class="h3" style="margin-bottom:12px">Best sellers</h2>
        ${d.top_items.length ? html`<table class="data"><tbody>${d.top_items.map((t) => html`<tr><td><b>${t.title}</b><div class="small muted">${t.artist} · ${FORMAT_LABEL[t.format]}</div></td><td class="r num">${t.units}×</td><td class="r money">${money(t.gross)}</td></tr>`)}</tbody></table>` : html`<p class="muted">No sales yet.</p>`}</div>
      <div class="panel"><h2 class="h3" style="margin-bottom:12px">Inventory</h2>
        <table class="data"><tbody>${['active', 'pending_review', 'sold_out', 'inactive', 'removed'].filter((s) => inv[s]).map((s) => html`<tr><td>${badge(LISTING_STATUS[s])}</td><td class="r num">${inv[s].n} listings</td><td class="r num">${inv[s].copies} copies</td></tr>`)}</tbody></table>
        <a class="link small" href="#/sell/listings" style="display:inline-block;margin-top:12px">Manage listings</a></div>
    </div>`);
  columnChart($('#chart', pane), d.daily.map((x) => ({ label: x.day.slice(5).replace('-', '/'), full: date(x.day + 'T12:00:00'), value: x.gross })), { format: (v) => moneyShort(v), ariaLabel: 'Daily sales for the last 30 days' });
  void user;
}

// ── Listings ────────────────────────────────────────────────────────────────
async function listings(pane, { query }) {
  const status = query.status || '';
  const { listings: rows } = await api('/seller/listings', { query: { status, q: query.q } });
  mount(pane, html`<div class="section-head"><h1>Listings</h1><a class="btn primary" href="#/sell/new">${raw(icon('plus', 18))}New listing</a></div>
    <div class="row between" style="margin-bottom:16px">
      <div class="seg">${[['', 'All'], ['active', 'Live'], ['pending_review', 'In review'], ['sold_out', 'Sold out'], ['inactive', 'Hidden'], ['removed', 'Removed']].map(([k, l]) => html`<a href="#/sell/listings${k ? `?status=${k}` : ''}" aria-current="${status === k ? 'page' : null}">${l}</a>`)}</div>
      <form id="lq" role="search"><input class="input" name="q" placeholder="Filter by title or artist" value="${query.q || ''}" style="min-width:240px"></form>
    </div>
    ${rows.length ? html`<div class="table-wrap"><table class="data stack"><thead><tr><th>Record</th><th>Grade</th><th class="r">Price</th><th class="r">Stock</th><th class="r">Sold</th><th>Status</th><th></th></tr></thead><tbody>
      ${rows.map((p) => html`<tr><td class="cell-first"><div class="cell-item">${thumb(p)}<div><a href="#/record/${p.id}"><b class="clamp-1">${p.title}</b></a><div class="small muted">${p.artist} · ${FORMAT_LABEL[p.format]}</div></div></div></td>
        <td data-l="Grade">${p.media_condition}${p.sleeve_condition ? ` / ${p.sleeve_condition}` : ''}</td><td data-l="Price" class="r money">${money(p.price_cents)}</td>
        <td data-l="Stock" class="r num">${p.quantity}</td><td data-l="Sold" class="r num">${p.sold}</td>
        <td data-l="Status">${badge(LISTING_STATUS[p.status])}${p.flag_reason ? html`<div class="small muted" style="max-width:26ch">${p.flag_reason}</div>` : ''}${p.removal_reason ? html`<div class="small" style="color:var(--danger);max-width:26ch">${p.removal_reason}</div>` : ''}</td>
        <td class="r nowrap">${p.status !== 'removed' ? html`<a class="btn sm" href="#/sell/edit/${p.id}">Edit</a>
          ${p.status === 'active' ? html`<button class="btn ghost sm" data-hide="${p.id}">Hide</button>` : p.status === 'inactive' ? html`<button class="btn ghost sm" data-show="${p.id}">Show</button>` : ''}
          <button class="btn ghost sm icon" data-del="${p.id}" aria-label="Delete listing">${raw(icon('trash', 16))}</button>` : ''}</td></tr>`)}
    </tbody></table></div>` : empty({ title: status || query.q ? 'No listings match' : 'No listings yet', text: 'List your first record in under a minute.', action: html`<a class="btn primary" href="#/sell/new">New listing</a>` })}`);
  $('#lq', pane).addEventListener('submit', (e) => { e.preventDefault(); go(`#/sell/listings?${new URLSearchParams({ ...(status && { status }), q: e.target.q.value })}`); });
  pane.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    const reload = () => go(location.hash);
    if (t.dataset.hide) await withBusy(t, () => api(`/products/${t.dataset.hide}`, { method: 'PUT', body: { status: 'inactive' } })).then(() => { toast('Listing hidden from buyers.'); reload(); });
    if (t.dataset.show) await withBusy(t, () => api(`/products/${t.dataset.show}`, { method: 'PUT', body: { status: 'active' } })).then(() => { toast('Listing is live again.', { type: 'ok' }); reload(); });
    if (t.dataset.del && await confirmDialog({ title: 'Delete this listing?', message: 'If it has order history it will be hidden instead, so past orders keep their details.', confirmLabel: 'Delete', danger: true })) {
      const out = await withBusy(t, () => api(`/products/${t.dataset.del}`, { method: 'DELETE' }));
      toast(out?.message || 'Listing deleted.'); reload();
    }
  });
}

// ── Editor ──────────────────────────────────────────────────────────────────
async function editor(pane, { params }) {
  const editing = params.tab === 'edit' && params.id;
  const [{ categories }, existing] = await Promise.all([api('/categories'), editing ? api(`/products/${params.id}`).then((r) => r.product) : null]);
  const p = existing || {};
  const lookupOn = store.state.config?.lookup?.musicbrainz;
  const opt = (g, sel) => html`<option value="${g}" ${sel === g ? 'selected' : ''}>${g} · ${GRADE_LABEL[g]}</option>`;
  mount(pane, html`<div class="section-head"><h1>${editing ? 'Edit listing' : 'New listing'}</h1>${editing ? html`<a class="btn ghost" href="#/record/${p.id}">View listing</a>` : ''}</div>
    ${!editing && lookupOn ? html`<section class="panel" style="margin-bottom:20px"><div class="panel-head"><div><h2 class="h3">Fill in from MusicBrainz</h2><p class="small muted">Type the barcode on the back of the sleeve, or the artist and title.</p></div>${raw(icon('wand', 22))}</div>
      <form id="lookup" class="form-grid" novalidate>
        <div class="field span-2"><label for="lb">Barcode</label><input class="input num" id="lb" name="barcode" inputmode="numeric" placeholder="075992731322"></div>
        <div class="field span-2"><label for="la">Artist</label><input class="input" id="la" name="artist"></div>
        <div class="field span-2"><label for="lt">Title</label><input class="input" id="lt" name="title"></div>
        <div class="span-6"><button class="btn" type="submit">${raw(icon('search', 18))}Look up release</button></div>
      </form><div id="lookup-out" style="margin-top:14px"></div></section>` : ''}
    <form id="listing" class="grid" style="grid-template-columns:minmax(0,1fr) 260px;--gap:24px" novalidate>
      <div class="panel form-grid">
        <div class="field span-3"><label for="artist">Artist</label><input class="input" id="artist" name="artist" required value="${p.artist || ''}"></div>
        <div class="field span-3"><label for="title">Title</label><input class="input" id="title" name="title" required value="${p.title || ''}"></div>
        <div class="field span-2"><label for="format">Format</label><select class="select" id="format" name="format">${['vinyl', 'cd', 'cassette'].map((f) => html`<option value="${f}" ${p.format === f ? 'selected' : ''}>${FORMAT_LABEL[f]}</option>`)}</select></div>
        <div class="field span-2"><label for="media_condition">Record / disc / tape grade</label><select class="select" id="media_condition" name="media_condition">${GRADES.map((g) => opt(g, p.media_condition || 'VG+'))}</select></div>
        <div class="field span-2"><label for="sleeve_condition">Sleeve grade</label><select class="select" id="sleeve_condition" name="sleeve_condition"><option value="">Not graded</option>${GRADES.map((g) => opt(g, p.sleeve_condition))}</select></div>
        <div class="field span-2"><label for="price">Price</label><div class="input-prefix"><span>$</span><input class="input" id="price" name="price" inputmode="decimal" required value="${p.price_cents ? (p.price_cents / 100).toFixed(2) : ''}"></div><p class="hint" id="payout-hint"></p></div>
        <div class="field span-2"><label for="quantity">Copies</label><input class="input" id="quantity" name="quantity" inputmode="numeric" value="${p.quantity ?? 1}"></div>
        <div class="field span-2"><label for="release_year">Release year</label><input class="input" id="release_year" name="release_year" inputmode="numeric" value="${p.release_year || ''}"></div>
        <div class="field span-3"><label for="label">Label</label><input class="input" id="label" name="label" value="${p.label || ''}"></div>
        <div class="field span-3"><label for="catalog_number">Catalog number</label><input class="input" id="catalog_number" name="catalog_number" value="${p.catalog_number || ''}"></div>
        <div class="field span-3"><label for="barcode">Barcode</label><input class="input num" id="barcode" name="barcode" inputmode="numeric" value="${p.barcode || ''}"></div>
        <div class="field span-3"><label for="cover_url">Cover image link (https)</label><input class="input" id="cover_url" name="cover_url" value="${p.cover_url || ''}" placeholder="Optional"></div>
        <fieldset class="span-6" style="border:0;padding:0;margin:0"><legend class="label-text" style="margin-bottom:6px">Genres (up to 5)</legend>
          <div class="row" style="--gap:6px">${categories.map((c) => html`<label class="chip"><input type="checkbox" name="genres[]" value="${c.slug}" ${(p.genres || []).includes(c.name) ? 'checked' : ''} style="accent-color:var(--brand)">${c.name}</label>`)}</div></fieldset>
        <div class="field span-6"><label for="description">Notes for buyers</label><textarea class="textarea" id="description" name="description" maxlength="2000" placeholder="How it plays, any marks or seam splits, what is included.">${p.description || ''}</textarea></div>
        <input type="hidden" name="mbid" value="${p.mbid || ''}">
        <div class="span-6" id="form-error"></div>
        <div class="span-6 row"><button class="btn primary lg" type="submit">${editing ? 'Save changes' : 'Publish listing'}</button><a class="btn ghost" href="#/sell/listings">Cancel</a></div>
      </div>
      <aside class="stack" style="--gap:14px"><div class="panel" style="padding:14px"><p class="label-text" style="margin-bottom:10px">Preview</p><div id="preview" style="position:relative;aspect-ratio:1;border-radius:3px;overflow:hidden"></div>
        <div class="row between" style="margin-top:10px"><b id="pv-price" class="money"></b><span id="pv-grade"></span></div></div>
        ${notice('Listings priced far above other copies of the same release are held for a quick admin review before they appear in search.')}</aside>
    </form><style>@media (max-width: 900px){#listing{grid-template-columns:minmax(0,1fr)!important}}</style>`);

  const form = $('#listing', pane);
  const dash = await api('/seller/dashboard').catch(() => ({ commission_rate_pct: 8 }));
  const updatePreview = () => {
    const v = formData(form);
    const cents = Math.round(parseFloat(v.price || '0') * 100);
    $('#preview', pane).innerHTML = v.cover_url && /^https:\/\//.test(v.cover_url)
      ? `${sleeveSVG({ artist: v.artist || 'Artist', title: v.title || 'Title' })}<img src="${v.cover_url.replace(/"/g, '')}" alt="" data-cover style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover">`
      : sleeveSVG({ artist: v.artist || 'Artist', title: v.title || 'Title' });
    $('#pv-price', pane).textContent = cents ? money(cents) : '';
    $('#pv-grade', pane).innerHTML = String(sticker(v.media_condition, 'sm'));
    $('#payout-hint', pane).textContent = cents ? `You receive ${money(Math.round(cents * (1 - dash.commission_rate_pct / 100)))} after the ${dash.commission_rate_pct}% commission.` : '';
  };
  updatePreview();
  form.addEventListener('input', updatePreview);
  form.addEventListener('change', (e) => { if (e.target.name === 'genres[]' && $$('[name="genres[]"]:checked', form).length > 5) { e.target.checked = false; toast('Choose up to 5 genres.'); } });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = formData(form);
    $('#form-error', pane).innerHTML = '';
    const body = {
      artist: v.artist, title: v.title, format: v.format, media_condition: v.media_condition, sleeve_condition: v.sleeve_condition || null,
      price_cents: Math.round(parseFloat(v.price) * 100) || 0, quantity: Number(v.quantity), release_year: v.release_year ? Number(v.release_year) : null,
      label: v.label || null, catalog_number: v.catalog_number || null, barcode: v.barcode || null, cover_url: v.cover_url || null,
      description: v.description || null, genres: v.genres || [], ...(v.mbid ? { mbid: v.mbid } : {}),
    };
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const out = editing ? await api(`/products/${p.id}`, { method: 'PUT', body }) : await api('/products', { method: 'POST', body });
      if (out.status === 'pending_review') toast(`Saved, but held for admin review: ${out.flag_reason}`, { timeout: 8000 });
      else toast(editing ? 'Listing saved.' : 'Listing published. It is live in search now.', { type: 'ok' });
      go('#/sell/listings');
    } catch (err) {
      const fieldMap = { price_cents: 'price' };
      if (Array.isArray(err.details)) err.details = err.details.map((d) => ({ ...d, field: fieldMap[d.field] || d.field }));
      if (!showFieldErrors(form, err)) mount($('#form-error', pane), notice(html`${err.message}${err.details?.existing_id ? html` <a href="#/sell/edit/${err.details.existing_id}">Open that listing</a>` : ''}${err.details?.policy ? html` <a href="#/policies?q=${encodeURIComponent(err.details.policy.replace(/_/g, ' '))}">Read the policy</a>` : ''}`, 'danger'));
    } finally { btn.disabled = false; }
  });

  $('#lookup', pane)?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = formData(e.target);
    const out = $('#lookup-out', pane);
    const btn = e.target.querySelector('[type=submit]');
    await withBusy(btn, async () => {
      try {
        const res = await api('/lookup/release', { query: v });
        if (!res.candidates.length) { mount(out, notice('No releases matched. Check the barcode or fill in the details by hand.', 'warn')); return; }
        mount(out, html`<p class="label-text" style="margin-bottom:8px">Choose the matching release</p><div class="lookup-results">${res.candidates.map((c, i) => html`<button type="button" data-pick="${i}">
          <img src="${c.cover_url}" alt="" loading="lazy" data-cover><span><b>${c.title}</b><span class="small muted" style="display:block">${c.artist || ''} · ${c.release_year || 'year unknown'} · ${c.format_raw || 'format unknown'}${c.country ? ` · ${c.country}` : ''}${c.label ? ` · ${c.label}` : ''}</span></span></button>`)}</div>`);
        out.onclick = (ev) => {
          const b = ev.target.closest('[data-pick]');
          if (!b) return;
          const c = res.candidates[Number(b.dataset.pick)];
          const set = (n, val) => { if (val != null && form[n]) form[n].value = val; };
          set('artist', c.artist); set('title', c.title); set('release_year', c.release_year); set('label', c.label); set('catalog_number', c.catalog_number);
          set('barcode', c.barcode); set('mbid', c.mbid); set('cover_url', c.cover_url); if (c.format) set('format', c.format);
          for (const g of c.genres || []) { const box = $$('[name="genres[]"]', form).find((x) => x.value === g.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-') || x.parentElement.textContent.trim().toLowerCase() === g.toLowerCase()); if (box) box.checked = true; }
          updatePreview();
          mount(out, notice(html`Filled in from MusicBrainz release <a href="https://musicbrainz.org/release/${c.mbid}" target="_blank" rel="noopener">${c.mbid.slice(0, 8)}</a>. Now grade your copy and set a price.`, 'ok'));
          form.media_condition.focus();
        };
      } catch (err) { mount(out, notice(err.message, 'warn')); }
    }).catch(() => {});
  });
}

// ── Orders ──────────────────────────────────────────────────────────────────
async function orders(pane, { query }) {
  const status = query.status ?? 'pending';
  const { items } = await api('/seller/orders', { query: { status } });
  mount(pane, html`<div class="section-head"><h1>Orders</h1></div>
    <div class="seg" style="margin-bottom:16px">${[['pending', 'To ship'], ['shipped', 'Shipped'], ['delivered', 'Delivered'], ['cancelled', 'Cancelled'], ['', 'All']].map(([k, l]) => html`<a href="#/sell/orders?status=${k}" aria-current="${status === k ? 'page' : null}">${l}</a>`)}</div>
    ${items.length ? html`<div class="table-wrap"><table class="data stack"><thead><tr><th>Item</th><th>Order</th><th>Buyer / ship to</th><th>Status</th><th class="r">Payout</th><th></th></tr></thead><tbody>
      ${items.map((i) => html`<tr><td class="cell-first"><div class="cell-item">${thumb(i)}<div><b class="clamp-1">${i.title_snapshot}</b><div class="small muted">${i.artist_snapshot} · ${FORMAT_LABEL[i.format_snapshot]} · ${i.condition_snapshot} · Qty ${i.quantity}</div></div></div></td>
        <td data-l="Order"><span class="num">${i.order_number}</span><div class="small muted">Paid ${ago(i.paid_at)}</div></td>
        <td data-l="Ship to">${i.buyer_name}<div class="small muted">${i.ship_to.city}, ${i.ship_to.state}</div></td>
        <td data-l="Status">${badge(ITEM_STATUS[i.status])}${i.status === 'pending' && i.ship_by ? html`<div class="small ${i.overdue ? '' : 'muted'}" style="${i.overdue ? 'color:var(--danger);font-weight:700' : ''}">${i.overdue ? 'Overdue: ship by' : 'Ship by'} ${date(i.ship_by)}</div>` : ''}
          ${i.tracking_url ? html`<div class="small"><a href="${i.tracking_url}" target="_blank" rel="noopener">${i.carrier} ${i.tracking_number}</a></div>` : ''}</td>
        <td data-l="Payout" class="r"><span class="money">${money(i.payout_cents)}</span><div class="small muted nowrap">fee ${money(i.commission_cents)}</div></td>
        <td class="r nowrap">${i.status === 'pending' ? html`<button class="btn primary sm" data-ship="${i.id}" data-addr="${`${i.ship_to.full_name}, ${i.ship_to.line1}, ${i.ship_to.city}, ${i.ship_to.state} ${i.ship_to.postal_code}`}">Mark shipped</button> <button class="btn ghost sm" data-cancel="${i.id}">Cancel</button>` : ''}</td></tr>`)}
    </tbody></table></div>` : empty({ title: status === 'pending' ? 'Nothing to ship' : 'No orders here', text: status === 'pending' ? 'New sales show up here with a shipping deadline.' : '' })}`);
  pane.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.ship) {
      await openDialog({
        title: 'Mark as shipped', submitLabel: 'Mark shipped',
        body: String(html`<p class="small muted" style="margin-bottom:14px">Ship to: ${t.dataset.addr}. Every unshipped item from this order goes in the same package.</p>
          <div class="form-grid"><div class="field span-2"><label for="car">Carrier</label><select class="select" id="car" name="carrier"><option>USPS</option><option>UPS</option><option>FedEx</option><option>DHL</option></select></div>
          <div class="field span-4"><label for="trk">Tracking number</label><input class="input num" id="trk" name="tracking_number" placeholder="9400 1000 0000 0000 0000 00"><p class="hint">USPS 22 digits starting 92–95, UPS starts with 1Z, FedEx 12 or 15 digits.</p></div></div>`),
        onSubmit: async (form) => {
          try { await api(`/seller/order-items/${t.dataset.ship}/ship`, { method: 'POST', body: { carrier: form.carrier.value, tracking_number: form.tracking_number.value } }); toast('Marked shipped. The buyer has been notified.', { type: 'ok' }); go(location.hash); }
          catch (err) { form.tracking_number.setAttribute('aria-invalid', 'true'); form.querySelector('.error')?.remove(); form.tracking_number.insertAdjacentHTML('afterend', `<p class="error">${err.message.replace(/</g, '&lt;')}</p>`); return false; }
        },
      });
    }
    if (t.dataset.cancel) {
      const reason = await confirmDialog({ title: 'Cancel this item?', message: 'The buyer is refunded for the item, its shipping and tax. Cancellations count against your shop, so only cancel if you cannot ship it.', confirmLabel: 'Cancel item', danger: true, reason: true, reasonLabel: 'Reason shown to the buyer' });
      if (reason) await withBusy(t, () => api(`/seller/order-items/${t.dataset.cancel}/cancel`, { method: 'POST', body: { reason } })).then(() => { toast('Item cancelled and refunded.'); go(location.hash); });
    }
  });
}

// ── Reviews ─────────────────────────────────────────────────────────────────
async function reviews(pane, { user }) {
  const [{ reviews: rows }, { seller }] = await Promise.all([api(`/sellers/${user.seller_id}/reviews`, { query: { limit: 50 } }), api(`/sellers/${user.seller_id}`)]);
  mount(pane, html`<div class="section-head"><div><h1>Reviews</h1><div style="margin-top:8px">${stars(seller.rating_avg, { count: seller.rating_count })}</div></div></div>
    ${rows.length ? html`<div class="panel" style="padding-block:4px">${rows.map((r) => html`<div class="review">${stars(r.rating)}<p>${r.comment}</p><p class="small muted">${r.buyer_name} · ${date(r.created_at)} · ${r.items || ''}</p>
      ${r.seller_reply ? html`<div class="reply"><b>Your reply:</b> ${r.seller_reply}</div>` : html`<div><button class="btn sm" data-reply="${r.id}">Reply publicly</button></div>`}</div>`)}</div>`
    : empty({ title: 'No reviews yet', text: 'Buyers can review you once their order is delivered.' })}`);
  pane.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-reply]');
    if (!t) return;
    await openDialog({ title: 'Reply to review', submitLabel: 'Post reply', body: '<div class="field"><label for="rp">Your reply is shown under the review</label><textarea class="textarea" id="rp" name="reply" maxlength="1000"></textarea></div>',
      onSubmit: async (form) => { try { await api(`/seller/reviews/${t.dataset.reply}/reply`, { method: 'POST', body: { reply: form.reply.value } }); toast('Reply posted.', { type: 'ok' }); go(location.hash); } catch (err) { toast(err.message, { type: 'error' }); return false; } } });
  });
}

// ── Shop settings ───────────────────────────────────────────────────────────
async function shop(pane, { user }) {
  const { seller: s } = await api(`/sellers/${user.seller_id}`);
  mount(pane, html`<h1 style="margin-bottom:20px">Shop settings</h1>
    <form class="panel form-grid" id="shop" novalidate style="max-width:720px">
      <div class="field span-6"><span class="label-text">Shop name</span><p><b>${s.shop_name}</b> ${s.verified ? html`<span class="verified">${raw(icon('shield', 15))}Verified</span>` : html`<span class="badge">Unverified</span>`}</p></div>
      <div class="field span-3"><label for="ss">Ships from (state)</label><input class="input" id="ss" name="ships_from_state" maxlength="2" value="${s.ships_from_state}" style="text-transform:uppercase"></div>
      <div class="field span-3"><label for="hd">Handling time</label><select class="select" id="hd" name="handling_days">${[1, 2, 3, 4, 5].map((d) => html`<option value="${d}" ${d === s.handling_days ? 'selected' : ''}>${d} business ${d === 1 ? 'day' : 'days'}</option>`)}</select></div>
      <div class="field span-6"><label for="bio">About your shop</label><textarea class="textarea" id="bio" name="bio" maxlength="600">${s.bio || ''}</textarea></div>
      <div class="span-6"><button class="btn primary" type="submit">Save settings</button></div></form>`);
  $('#shop', pane).addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = formData(e.target);
    try { await api('/sellers/me', { method: 'PATCH', body: { bio: v.bio || null, ships_from_state: v.ships_from_state.toUpperCase(), handling_days: Number(v.handling_days) } }); toast('Shop settings saved.', { type: 'ok' }); }
    catch (err) { if (!showFieldErrors(e.target, err)) toast(err.message, { type: 'error' }); }
  });
}
