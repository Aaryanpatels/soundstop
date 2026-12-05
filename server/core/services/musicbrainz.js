// MusicBrainz + Cover Art Archive lookup (third-party data source).
// Sellers type a barcode or artist/title and the listing form is filled in
// automatically (course priority: automated data entry from public sources).
// API docs: https://musicbrainz.org/doc/MusicBrainz_API  (1 request/second, needs a User-Agent)
import { HttpError, badRequest } from '../http.js';

const FORMAT_MAP = [
  [/vinyl|12"|7"|10"|lp/i, 'vinyl'],
  [/cassette/i, 'cassette'],
  [/cd|compact disc/i, 'cd'],
];
const mapFormat = (f) => FORMAT_MAP.find(([re]) => re.test(f || ''))?.[1] || null;

export function createMusicBrainz({ fetchImpl = globalThis.fetch, userAgent = 'SoundStop/1.0 (student project; https://github.com/)' } = {}) {
  const cache = new Map();
  let last = 0;
  async function throttle() {
    const wait = 1100 - (Date.now() - last);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
  }
  function toCandidate(r) {
    const media = r.media?.[0];
    const rg = r['release-group'];
    return {
      mbid: r.id,
      title: r.title,
      artist: (r['artist-credit'] || []).map((a) => a.name + (a.joinphrase || '')).join('') || null,
      release_year: r.date ? Number(String(r.date).slice(0, 4)) || null : null,
      label: r['label-info']?.[0]?.label?.name || null,
      catalog_number: r['label-info']?.[0]?.['catalog-number'] || null,
      barcode: r.barcode || null,
      format: mapFormat(media?.format),
      format_raw: media?.format || null,
      country: r.country || null,
      genres: (rg?.tags || r.tags || []).sort((a, b) => b.count - a.count).slice(0, 3).map((t) => t.name),
      cover_url: `https://coverartarchive.org/release/${r.id}/front-250`,
      score: r.score ?? null,
    };
  }
  return async function lookup({ barcode, artist, title }) {
    let query;
    if (barcode) query = `barcode:${String(barcode).replace(/\D/g, '')}`;
    else if (artist || title) query = [title && `release:"${title.replace(/"/g, '')}"`, artist && `artist:"${artist.replace(/"/g, '')}"`].filter(Boolean).join(' AND ');
    else throw badRequest('Give a barcode, or an artist and title.');
    if (cache.has(query)) return cache.get(query);
    await throttle();
    let res;
    try {
      res = await fetchImpl(`https://musicbrainz.org/ws/2/release/?fmt=json&limit=8&inc=tags&query=${encodeURIComponent(query)}`, {
        headers: { 'User-Agent': userAgent, Accept: 'application/json' },
        signal: AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined,
      });
    } catch {
      throw new HttpError(503, 'lookup_unavailable', 'MusicBrainz is not reachable right now. Fill in the details by hand, or try again later.');
    }
    if (!res.ok) throw new HttpError(503, 'lookup_unavailable', `MusicBrainz answered ${res.status}. Fill in the details by hand, or try again later.`);
    const json = await res.json();
    const candidates = (json.releases || []).map(toCandidate);
    const out = { query, candidates };
    cache.set(query, out);
    if (cache.size > 500) cache.delete(cache.keys().next().value);
    return out;
  };
}
