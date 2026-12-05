import { html, raw, mount } from '../ui/dom.js';
import { api } from '../api.js';
import { recordCard, sticker, skeletonCards } from '../ui/components.js';
import { coverMarkup, mediaSVG } from '../ui/cover.js';
import { icon } from '../ui/icons.js';
import { GRADES, GRADE_LABEL, GRADE_HINT } from '../ui/format.js';

export async function render(el) {
  mount(el, html`
    <section class="hero"><div class="wrap inner">
      <div>
        <h1 class="display">Find the exact pressing you're after.</h1>
        <p>Vinyl, CDs and cassettes from independent record sellers. Every copy is graded on the same scale, so you can compare two copies side by side before you buy.</p>
        <div class="quick">
          <a class="chip" href="#/browse?format=vinyl">Vinyl</a><a class="chip" href="#/browse?format=cd">CDs</a>
          <a class="chip" href="#/browse?format=cassette">Cassettes</a><a class="chip" href="#/browse?min_condition=NM">Near Mint or better</a>
          <a class="chip" href="#/browse?max_price=1500">Under $15</a>
        </div>
        <div class="hero-stats" id="hero-stats"></div>
      </div>
      <div class="crate" id="crate" aria-label="Fresh arrivals"></div>
    </div></section>
    <div class="wrap page" style="padding-top:44px">
      <section>
        <div class="section-head"><h2>Fresh in the bins</h2><a class="link" href="#/browse?sort=newest">See all new arrivals</a></div>
        <div id="fresh">${skeletonCards(6)}</div>
      </section>
      <section style="margin-top:56px">
        <div class="section-head"><h2>Dig by genre</h2></div>
        <div class="genre-row" id="genres"></div>
      </section>
      <section style="margin-top:56px">
        <div class="section-head"><div><h2>How condition grading works</h2><p class="muted" style="margin-top:6px">Sellers grade the record itself and, for vinyl, the sleeve. The sticker on every listing shows the record's grade.</p></div>
          <a class="link" href="#/browse?min_condition=VG%2B">Shop VG+ and better</a></div>
        <div class="grades">${GRADES.map((g) => html`<div class="g">${sticker(g)}<b>${GRADE_LABEL[g]}</b><p>${GRADE_HINT[g]}</p></div>`)}</div>
      </section>
      <section style="margin-top:56px">
        <div class="section-head"><h2>Rare and collectible</h2><a class="link" href="#/browse?sort=price_desc">Highest priced first</a></div>
        <div id="rare">${skeletonCards(6)}</div>
      </section>
      <section style="margin-top:64px" class="sell-band">
        <div><h2 class="h1">Got records to sell?</h2>
          <p>Open a shop in a minute. Scan a barcode and we fill in the release details from MusicBrainz. You keep the price minus the commission, and we handle checkout, tax and payment.</p>
          <a class="btn primary lg" style="margin-top:20px" href="#/sell">Open a shop</a></div>
        <ul>
          <li>${raw(icon('wand'))}<span>Release details filled in from the barcode</span></li>
          <li>${raw(icon('shield'))}<span>Buyers pay before you ship; payouts are tracked per order</span></li>
          <li>${raw(icon('star'))}<span>Reviews only from buyers whose order was delivered</span></li>
          <li>${raw(icon('chart'))}<span>Sales, fees and late shipments on one dashboard</span></li>
        </ul>
      </section>
    </div>`);

  const [fresh, rare, facets] = await Promise.all([
    api('/products', { query: { sort: 'newest', limit: 12 } }),
    api('/products', { query: { sort: 'price_desc', limit: 6 } }),
    api('/products/facets'),
  ]);
  mount(el.querySelector('#fresh'), html`<div class="bin">${fresh.products.slice(0, 12).map((p) => recordCard(p))}</div>`);
  mount(el.querySelector('#rare'), html`<div class="bin">${rare.products.map((p) => recordCard(p))}</div>`);
  const top = fresh.products.slice(0, 3);
  mount(el.querySelector('#crate'), html`<div class="disc">${raw(mediaSVG('vinyl', 'hero'))}</div>${top.map((p) => html`<a href="#/record/${p.id}" aria-label="${p.artist} – ${p.title}" style="position:absolute">${raw(coverMarkup(p))}</a>`)}`);
  const totalListings = facets.formats.reduce((s, f) => s + f.n, 0);
  mount(el.querySelector('#hero-stats'), html`<div><b>${totalListings}</b><span>records for sale</span></div>
    <div><b>${facets.genres.filter((g) => g.n).length}</b><span>genres</span></div>
    <div><b>${facets.formats.length}</b><span>formats</span></div>`);
  mount(el.querySelector('#genres'), html`${facets.genres.filter((g) => g.n).map((g) => html`<a class="chip" href="#/browse?genre=${g.slug}">${g.name}<span class="muted">${g.n}</span></a>`)}`);
}
