/* NORDIC TRAIL — kontrola zapisu trasy i kopia na koncie (etap 4d).
 *
 * Moduł niczego nie zapisuje. Zawiera wyłącznie czyste funkcje:
 * - check(item, expectedId, deps): te same reguły co prepareRoute() w planner.html (etap 4c v2).
 *   Surowy zapis jest sprawdzany PRZED normalizacją I.unpack(), bo I.unpack() po cichu pomija
 *   uszkodzone odcinki (zamienia je w szkic). Po normalizacji każdy zapisany odcinek musi zostać
 *   zachowany, a każdy szkic ręczny musi wskazywać wyznaczony odcinek pieszy z luką > 50 m.
 *   prepareRoute() w planerze pozostaje bez zmian; test pilnuje, że obie funkcje dają ten sam wynik.
 * - itemBytes(item): rozmiar rekordu w postaci tekstowej jsonb (tak liczy ograniczenie bazy
 *   octet_length(item::text) <= 5 000 000 bajtów; jsonb wstawia spacje po „:” i „,”).
 * - copyName(name): nazwa kopii z dopiskiem „ (kopia)”, zawsze najwyżej 100 znaków
 *   (skracamy całe znaki, nigdy nie rozcinamy pary surogatów).
 * - copyFor(item): kopia K2 o powtarzalnym ID: 'c-' + SHA-256 kanonicznej treści całego rekordu
 *   lokalnego (łącznie z jego ID). Ta sama wersja trasy daje zawsze to samo ID i tę samą treść,
 *   także w innej karcie i po odświeżeniu aplikacji. Dwie niezależne trasy (inne ID) nigdy nie dają
 *   tej samej kopii, nawet przy identycznej geometrii.
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NTRouteIntegrity = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const LIMITS = Object.freeze({ ID: 100, NAME: 100, ITEM_BYTES: 5000000 });
  const COPY_SUFFIX = ' (kopia)';
  const COPY_PREFIX = 'c-';
  const GAP_WARNING_METERS = 50; // jak GAP_WARNING_METERS w planner.html

  function fail(code) { const e = new Error(code); e.code = code; throw e; }

  // Porównanie treści niezależne od kolejności kluczy (jak w private-route-library.js i library-adapter.js).
  function canonical(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  }

  // Odległość w metrach (haversine), jak distanceMeters() w planner.html.
  function distanceMeters(a, b) {
    const r = Math.PI / 180, dy = (b.lat - a.lat) * r, dx = (b.lon - a.lon) * r;
    const h = Math.sin(dy / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dx / 2) ** 2;
    return 6371008.8 * 2 * Math.atan2(Math.sqrt(Math.max(0, h)), Math.sqrt(Math.max(0, 1 - h)));
  }

  // Jak validManualGaps() w planner.html.
  function validManualGaps(source, R) {
    if (source === undefined) return true;
    if (!Array.isArray(source) || source.length > 200) return false;
    return source.every((d) => {
      if (!d || typeof d !== 'object' || Array.isArray(d) || typeof d.segmentKey !== 'string' ||
          !['start', 'end'].includes(d.side) || !Array.isArray(d.via) || d.via.length > 20) return false;
      try { d.via.forEach((p) => R.coord(p)); return true; } catch (_) { return false; }
    });
  }

  // deps: { I: NordicIntegratedTrip, R: NordicRoutingCore }. Zwraca { item, trip, routes } albo rzuca INVALID_ROUTE.
  function check(item, expectedId, deps) {
    const I = deps && deps.I, R = deps && deps.R;
    if (!I || !R || typeof I.unpack !== 'function' || typeof I.pack !== 'function' ||
        typeof R.displaySegments !== 'function' || typeof R.coord !== 'function') fail('MISSING_DEPENDENCIES');
    if (!item || typeof item !== 'object' || Array.isArray(item)) fail('INVALID_ROUTE');
    if (typeof item.id !== 'string' || !item.id || item.id.length > LIMITS.ID || item.id !== expectedId) fail('INVALID_ROUTE');
    if (typeof item.name !== 'string' || !item.name.trim() || item.name.length > LIMITS.NAME) fail('INVALID_ROUTE');
    if (!validManualGaps(item.manualGaps, R)) fail('INVALID_ROUTE');
    const raw = item.data;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !raw.trip || typeof raw.trip !== 'object' ||
        !Array.isArray(raw.trip.waypoints)) fail('INVALID_ROUTE');
    const rawRoutes = raw.routes;
    if (!rawRoutes || typeof rawRoutes !== 'object' || Array.isArray(rawRoutes)) fail('INVALID_ROUTE');
    let data;
    try { data = I.unpack(raw); } catch (_) { fail('INVALID_ROUTE'); }
    if (!data || !data.trip || !Array.isArray(data.trip.waypoints) || !data.trip.waypoints.length) fail('INVALID_ROUTE');
    if (!data.routes || typeof data.routes !== 'object' || Array.isArray(data.routes)) fail('INVALID_ROUTE');
    if (data.trip.waypoints.length !== raw.trip.waypoints.length) fail('INVALID_ROUTE');
    // Żaden zapisany odcinek nie może zniknąć ani zmienić się podczas normalizacji.
    for (const key of Object.keys(rawRoutes)) {
      const before = rawRoutes[key], after = data.routes[key];
      if (!after || !before || !Array.isArray(before.points) || before.points.length !== after.points.length ||
          before.km !== after.km) fail('INVALID_ROUTE');
    }
    let segs;
    try { segs = R.displaySegments(data.trip, I.pack(data.trip, data.routes).routes); } catch (_) { fail('INVALID_ROUTE'); }
    const gapKeys = new Set();
    for (const gap of item.manualGaps || []) {
      const seg = segs.find((x) => x.key === gap.segmentKey && x.status === 'routed' && x.mode === 'walk');
      const key = gap.segmentKey + '|' + gap.side;
      if (!seg || gapKeys.has(key)) fail('INVALID_ROUTE');
      gapKeys.add(key);
      const point = gap.side === 'start' ? seg.from : seg.to;
      const nearest = gap.side === 'start' ? seg.points[0] : seg.points[seg.points.length - 1];
      if (distanceMeters(point, nearest) <= GAP_WARNING_METERS) fail('INVALID_ROUTE');
    }
    return { item, trip: data.trip, routes: data.routes };
  }

  function utf8Bytes(s) {
    let n = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++; }
      else n += 3;
    }
    return n;
  }

  // Liczba w postaci, w jakiej wypisuje ją jsonb (bez notacji wykładniczej, np. 1e-7 -> 0.0000001).
  function numberText(n) {
    const s = JSON.stringify(n);
    const m = /^(-?)(\d)(?:\.(\d+))?e([+-])(\d+)$/.exec(s);
    if (!m) return s;
    const digits = m[2] + (m[3] || ''), exp = Number(m[5]);
    if (m[4] === '-') return m[1] + '0.' + '0'.repeat(exp - 1) + digits;
    return m[1] + digits + '0'.repeat(Math.max(0, exp - (digits.length - 1)));
  }

  // Rozmiar rekordu w bajtach w postaci tekstowej jsonb: {"a": 1, "b": [1, 2]}.
  function itemBytes(v) {
    if (v === null || typeof v === 'boolean') return String(v).length;
    if (typeof v === 'number') return Number.isFinite(v) ? numberText(v).length : 4;
    if (typeof v === 'string') return utf8Bytes(JSON.stringify(v));
    if (Array.isArray(v)) {
      let n = 2;
      v.forEach((x, i) => { n += (i ? 2 : 0) + (x === undefined || typeof x === 'function' ? 4 : itemBytes(x)); });
      return n;
    }
    if (typeof v === 'object') {
      let n = 2, first = true;
      for (const k of Object.keys(v)) {
        if (v[k] === undefined || typeof v[k] === 'function') continue;
        n += (first ? 0 : 2) + utf8Bytes(JSON.stringify(k)) + 2 + itemBytes(v[k]);
        first = false;
      }
      return n;
    }
    return 4;
  }

  function withinSizeLimit(item) { return itemBytes(item) <= LIMITS.ITEM_BYTES; }

  // Nazwa kopii: dopisek „ (kopia)” bez przekroczenia 100 znaków. Skracamy po całych znakach (code points).
  function copyName(name) {
    const chars = Array.from(String(name).trim());
    const max = LIMITS.NAME - COPY_SUFFIX.length;
    while (chars.length && chars.join('').length > max) chars.pop();
    const base = chars.join('').trimEnd() || 'Trasa';
    return base + COPY_SUFFIX;
  }

  async function sha256Hex(text) {
    const subtle = globalThis.crypto && globalThis.crypto.subtle;
    if (!subtle) fail('CRYPTO_UNAVAILABLE');
    const bytes = new TextEncoder().encode(text);
    const digest = new Uint8Array(await subtle.digest('SHA-256', bytes));
    return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  // Kopia K2: powtarzalne ID i treść dla tej samej wersji rekordu lokalnego. Rekord lokalny nie jest zmieniany.
  async function copyFor(item) {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || typeof item.name !== 'string') fail('INVALID_ROUTE');
    const source = JSON.parse(JSON.stringify(item));
    const id = COPY_PREFIX + await sha256Hex(canonical(source));
    return { id, item: Object.assign({}, source, { id, name: copyName(source.name) }) };
  }

  return Object.freeze({ LIMITS, COPY_SUFFIX, COPY_PREFIX, canonical, check, itemBytes, withinSizeLimit, copyName, copyFor });
});
