// FT addition (not upstream): military aircraft from adsb.fi when adsb.lol does not answer.
// adsb.fi open data (https://adsb.fi): personal, non-commercial use, 1 request/second, credit required.
// The caller caches for 12 s, so at most one request goes out per 12 s.
import { readResponseTextCapped } from '../common/http.js';

const MAX_BYTES = 8 * 1024 * 1024;
const PRIMARY_TIMEOUT_MS = 6000;
const FALLBACK_TIMEOUT_MS = 10000;
/** After adsb.lol fails, go straight to adsb.fi for this long. */
const PRIMARY_RETRY_MS = 10 * 60 * 1000;
let primaryRetryAt = 0;

/** @returns {Promise<{response: Response, source: string}>} */
export async function fetchMilitary(fetchImpl = fetch, now = Date.now) {
  let failed = null;
  if (now() >= primaryRetryAt) {
    try {
      const signal = AbortSignal.timeout(PRIMARY_TIMEOUT_MS);
      const r = await fetchImpl('https://api.adsb.lol/v2/mil', {
        headers: { 'User-Agent': 'gods-eye-view-adsblol-proxy/1.0' },
        signal,
      });
      if (r.ok) {
        const body = await readResponseTextCapped(r, MAX_BYTES, signal);
        return { response: new Response(body), source: 'adsb.lol' };
      }
      r.body?.cancel().catch(() => {});
      failed = `HTTP ${r.status}`;
    } catch (e) {
      failed = e.message;
    }
    primaryRetryAt = now() + PRIMARY_RETRY_MS;
    console.warn(`[adsb.lol Proxy] ${failed}; using adsb.fi for 10 min`);
  }
  const signal = AbortSignal.timeout(FALLBACK_TIMEOUT_MS);
  const r = await fetchImpl('https://opendata.adsb.fi/api/v2/mil', { signal });
  if (!r.ok) return { response: r, source: 'adsb.fi' };
  const data = JSON.parse(await readResponseTextCapped(r, MAX_BYTES, signal));
  const ac = Array.isArray(data?.ac) ? data.ac : data?.aircraft;
  if (!Array.isArray(ac)) throw new Error('adsb.fi: unexpected response');
  return {
    response: new Response(JSON.stringify({ ...data, ac })),
    source: 'adsb.fi',
  };
}
