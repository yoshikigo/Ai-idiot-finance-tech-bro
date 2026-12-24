// Applied at image build. Fails the build if upstream's file no longer matches, so it is never half applied.
import { readFileSync, writeFileSync } from 'node:fs';
const f = 'server/providers/aircraft/adsb-lol.js';
let s = readFileSync(f, 'utf8');
const swap = (a, b) => {
  if (s.split(a).length !== 2) throw new Error(`patch-mil: expected once in ${f}: ${a.slice(0, 60)}`);
  s = s.replace(a, () => b);
};
swap("import { readResponseTextCapped } from '../common/http.js';",
  "import { readResponseTextCapped } from '../common/http.js';\nimport { fetchMilitary } from './mil-fallback.js';");
swap("  let _cacheAt = 0;", "  let _cacheAt = 0;\n  let _source = 'adsb.lol';");
swap("'X-Feed-Source': 'adsb.lol',", "'X-Feed-Source': _source,");
swap(`        const signal = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
        const upstream = await fetch('https://api.adsb.lol/v2/mil', {
          headers: { 'User-Agent': 'gods-eye-view-adsblol-proxy/1.0' },
          signal,
        });`, `        const { response: upstream, source } = await fetchMilitary();
        const signal = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);`);
swap("          _cache = body;\n", "          _cache = body;\n          _source = source;\n");
writeFileSync(f, s);
