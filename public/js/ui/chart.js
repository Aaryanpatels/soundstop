// Small SVG charts drawn at real pixel size and redrawn on resize.
import { esc } from './dom.js';

/** Column chart for a daily series: data = [{ label, value }] */
export function columnChart(el, data, { format = (v) => v, color = 'var(--brand)', ariaLabel = 'Chart' } = {}) {
  el.classList.add('chart');
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', ariaLabel);
  const tip = document.createElement('div');
  tip.className = 'tip';
  const draw = () => {
    const W = el.clientWidth, H = el.clientHeight;
    if (!W) return;
    const padL = 48, padB = 24, padT = 8;
    const max = Math.max(1, ...data.map((d) => d.value));
    const nice = niceMax(max);
    const bw = (W - padL) / data.length;
    const y = (v) => padT + (H - padT - padB) * (1 - v / nice);
    const ticks = [0, nice / 2, nice];
    let s = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">`;
    for (const t of ticks) s += `<line x1="${padL}" x2="${W}" y1="${y(t)}" y2="${y(t)}" stroke="var(--rule)" stroke-dasharray="${t ? '3 4' : ''}"/><text x="${padL - 8}" y="${y(t) + 4}" text-anchor="end" font-size="11" fill="var(--muted)">${esc(format(t))}</text>`;
    data.forEach((d, i) => {
      const h = Math.max(d.value ? 2 : 0, y(0) - y(d.value));
      s += `<rect data-i="${i}" x="${padL + i * bw + bw * 0.18}" y="${y(0) - h}" width="${Math.max(1, bw * 0.64)}" height="${h}" rx="${Math.min(3, bw * 0.2)}" fill="${color}" opacity="${i === data.length - 1 ? 1 : 0.82}"/>`;
    });
    const every = W < 520 ? 10 : 5;
    data.forEach((d, i) => { if (i % every === 0 || i === data.length - 1) s += `<text x="${padL + i * bw + bw / 2}" y="${H - 6}" text-anchor="middle" font-size="11" fill="var(--muted)">${esc(d.label)}</text>`; });
    s += `<rect x="${padL}" y="0" width="${W - padL}" height="${H}" fill="transparent" data-hit/></svg>`;
    el.innerHTML = s;
    el.append(tip);
    el.querySelector('[data-hit]').addEventListener('mousemove', (e) => {
      const rect = el.getBoundingClientRect();
      const i = Math.min(data.length - 1, Math.max(0, Math.floor((e.clientX - rect.left - padL) / bw)));
      tip.style.display = 'block';
      tip.style.left = `${padL + i * bw + bw / 2}px`;
      tip.style.top = `${y(data[i].value)}px`;
      tip.textContent = `${data[i].full || data[i].label}: ${format(data[i].value)}`;
    });
    el.querySelector('[data-hit]').addEventListener('mouseleave', () => (tip.style.display = 'none'));
  };
  const ro = new ResizeObserver(draw);
  ro.observe(el);
  draw();
  return () => ro.disconnect();
}

function niceMax(v) {
  const p = 10 ** Math.floor(Math.log10(v));
  const m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

/** Horizontal bars as HTML rows. rows = [{ label, value, display }] */
export function hbars(rows, { color } = {}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return `<div class="hbar">${rows.map((r) => `<div class="row2"><span class="clamp-1">${esc(r.label)}</span>
    <div class="track2"><span style="width:${(r.value / max) * 100}%;${color ? `background:${color}` : ''}"></span></div>
    <span class="num">${esc(r.display ?? r.value)}</span></div>`).join('')}</div>`;
}
