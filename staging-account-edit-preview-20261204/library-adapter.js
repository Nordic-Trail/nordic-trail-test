/* NORDIC TRAIL — dane biblioteki tras dla panelu B4.3 (etap 4a).
 *
 * Moduł tylko odczytuje dane. Nie zapisuje, nie usuwa i nie przenosi tras.
 * - Trasy z konta: wyłącznie przez istniejący adapter konta (NTPrivateRouteLibrary.list),
 *   który sprawdza zalogowane konto przed i po zapytaniu. Dodatkowo odrzucamy wynik,
 *   jeżeli w trakcie zapytania zmieniło się konto.
 * - Trasy z tej przeglądarki: odczyt archiwum lokalnego z tymi samymi kluczami i w tej samej
 *   kolejności co readArchive() w planner.html (łącznie ze starszymi kluczami). Trasy lokalne
 *   nie mają właściciela i moduł nigdy go im nie przypisuje.
 * - Dystans i miniatura wynikają wyłącznie z rzeczywiście wyznaczonych odcinków. Jeżeli choć jeden
 *   odcinek trasy nie jest wyznaczony (szkic, luka), dystansu i miniatury nie pokazujemy,
 *   aby nie łączyć sztucznie brakujących fragmentów.
 * - Trasy z konta i z przeglądarki są w osobnych sekcjach. Nie scalamy ich; dla trasy lokalnej
 *   podajemy tylko informację, czy na koncie jest trasa o tym samym ID i czy jest identyczna.
 *
 * Wersja v2:
 * - zakres współrzędnych miniatury liczony w pętli (bez Math.min(...tablica)), więc bardzo duża
 *   geometria nie powoduje RangeError; przed uproszczeniem punkty są równomiernie przerzedzane;
 * - kolejne odcinki łączymy w miniaturze tylko wtedy, gdy koniec jednego i początek następnego
 *   leżą w odległości do JOIN_TOLERANCE_M; model tras dopuszcza do 1 km różnicy, więc przy większej
 *   przerwie miniatury nie rysujemy (bez sztucznego połączenia);
 * - wpisy archiwum lokalnego, których nie da się pokazać (brak id lub nazwy), nie są ukrywane
 *   po cichu: load() zwraca ich liczbę w deviceInvalid, aby interfejs mógł ostrzec użytkownika;
 *   archiwum nie jest zmieniane;
 * - sesja: session() zwraca { owner, generation }. Wynik jest odrzucany, gdy w trakcie zmieniło się
 *   konto LUB generacja sesji (także przy przełączeniu A → B → A).
 *
 * Etap 4d: opcjonalna zależność deps.copyFor (NTRouteIntegrity.copyFor). Gdy jest podana, trasa lokalna,
 * której kopia K2 (powtarzalne ID 'c-' + SHA-256 rekordu) jest na koncie z identyczną treścią, ma
 * accountCopy: 'copy'. Moduł nadal niczego nie zapisuje.
 *
 * Element panelu: { id, routeId, source: 'account'|'device', name, distanceKm?, path?, where,
 *                   accountCopy?: 'none'|'same'|'different'|'copy', broken? }
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NTLibraryData = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Te same klucze i ta sama kolejność co w readArchive() w planner.html (test pilnuje zgodności).
  const ARCHIVE_KEYS = Object.freeze([
    'nt-account-edit-preview-20261204:nt-integrated-preview-named-trips-20261123-v1',
    'nt-account-edit-preview-20261204:nt-nordic-trail-gpx-audit-20261123-v1',
    'nt-account-edit-preview-20261204:nt-nordic-trail-gap-save-20261123-v1',
    'nt-account-edit-preview-20261204:nt-nordic-trail-gap-edit-20261123-v1',
    'nt-account-edit-preview-20261204:nt-nordic-trail-gap-manual-test-20261123-v1',
    'nt-account-edit-preview-20261204:nt-nordic-trail-gap-visual-20261123-v1',
    'nt-account-edit-preview-20261204:nt-nordic-trail-endpoint-audit-20261123-v1',
    'nt-account-edit-preview-20261204:nt-nordic-trail-named-preview-20261123-v1'
  ]);
  const ARCHIVE_LIMIT = 30;
  const THUMB_SIZE = 64, THUMB_PAD = 6, THUMB_MAX_POINTS = 64;
  const THUMB_SAMPLE_POINTS = 4000; // przerzedzenie przed uproszczeniem (tylko prawdziwe punkty)
  const JOIN_TOLERANCE_M = 30;      // maksymalna przerwa między odcinkami łączonymi w miniaturze

  function fail(code) { const e = new Error(code); e.code = code; throw e; }

  // Odczyt archiwum lokalnego: ta sama logika co readArchive() w planerze. Tylko odczyt.
  function readLocalArchive(storage) {
    let raw = null;
    for (const key of ARCHIVE_KEYS) { raw = storage.getItem(key); if (raw) break; }
    if (!raw) return { version: 1, activeId: null, items: [] };
    let d;
    try { d = JSON.parse(raw); } catch (_) { fail('LOCAL_ARCHIVE_CORRUPTED'); }
    if (!d || d.version !== 1 || !Array.isArray(d.items) || d.items.length > ARCHIVE_LIMIT) fail('LOCAL_ARCHIVE_CORRUPTED');
    return d;
  }

  // Porównanie treści niezależne od kolejności kluczy (jak w private-route-library.js).
  function canonical(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  }

  // Uproszczenie linii (Douglas–Peucker) do ograniczonej liczby punktów miniatury.
  function simplify(points, maxPoints) {
    if (points.length <= maxPoints) return points;
    let tolerance = 0.25, out = points;
    for (let i = 0; i < 20 && out.length > maxPoints; i++) { out = dp(points, tolerance); tolerance *= 1.6; }
    if (out.length > maxPoints) {
      const step = (out.length - 1) / (maxPoints - 1);
      out = Array.from({ length: maxPoints }, (_, i) => out[Math.round(i * step)]);
    }
    return out;
  }
  function dp(points, tolerance) {
    const keep = new Uint8Array(points.length);
    keep[0] = keep[points.length - 1] = 1;
    const stack = [[0, points.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop();
      let max = -1, index = -1;
      const [ax, ay] = points[a], [bx, by] = points[b], dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
      for (let i = a + 1; i < b; i++) {
        const [px, py] = points[i];
        const d = len === 0 ? Math.hypot(px - ax, py - ay) : Math.abs(dy * px - dx * py + bx * ay - by * ax) / len;
        if (d > max) { max = d; index = i; }
      }
      if (max > tolerance && index > 0) { keep[index] = 1; stack.push([a, index], [index, b]); }
    }
    return points.filter((_, i) => keep[i]);
  }

  // Równomierne przerzedzenie z zachowaniem pierwszego i ostatniego punktu (bez dodawania nowych).
  function sample(points, max) {
    if (points.length <= max) return points;
    const step = (points.length - 1) / (max - 1), out = new Array(max);
    for (let i = 0; i < max; i++) out[i] = points[Math.round(i * step)];
    return out;
  }

  // Odległość w metrach (haversine), jak w modelu tras.
  function meters(a, b) {
    const rad = Math.PI / 180, x = (a.lat - b.lat) * rad, y = (a.lon - b.lon) * rad;
    const h = Math.sin(x / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(y / 2) ** 2;
    return 6371008.8 * 2 * Math.atan2(Math.sqrt(Math.max(0, h)), Math.sqrt(Math.max(0, 1 - h)));
  }

  // Rzutowanie prawdziwej geometrii (lat/lon) do miniatury 0–64 z zachowaniem proporcji.
  function thumbnail(latLonPoints) {
    if (!Array.isArray(latLonPoints) || latLonPoints.length < 2) return undefined;
    const pts = sample(latLonPoints, THUMB_SAMPLE_POINTS);
    let sumLat = 0;
    for (let i = 0; i < pts.length; i++) sumLat += pts[i].lat;
    const k = Math.cos((sumLat / pts.length) * Math.PI / 180);
    const xy = new Array(pts.length);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    // Zakres liczony w pętli: bezpieczny także dla bardzo dużej liczby punktów.
    for (let i = 0; i < pts.length; i++) {
      const x = pts[i].lon * k, y = -pts[i].lat;
      xy[i] = [x, y];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    const span = Math.max(maxX - minX, maxY - minY);
    if (!(span > 0)) return undefined; // wszystkie punkty w jednym miejscu: brak sensownej miniatury
    const scale = (THUMB_SIZE - 2 * THUMB_PAD) / span;
    const offX = THUMB_PAD + ((THUMB_SIZE - 2 * THUMB_PAD) - (maxX - minX) * scale) / 2;
    const offY = THUMB_PAD + ((THUMB_SIZE - 2 * THUMB_PAD) - (maxY - minY) * scale) / 2;
    const projected = xy.map(([x, y]) => [Math.round((offX + (x - minX) * scale) * 10) / 10, Math.round((offY + (y - minY) * scale) * 10) / 10]);
    return simplify(projected, THUMB_MAX_POINTS);
  }

  // deps: { unpack: NordicIntegratedTrip.unpack, displaySegments: NordicRoutingCore.displaySegments, copyFor? }
  function createLibraryData(deps) {
    if (!deps || typeof deps.unpack !== 'function' || typeof deps.displaySegments !== 'function') fail('MISSING_DEPENDENCIES');

    // Dystans i miniatura tylko dla trasy, w której wszystkie odcinki są rzeczywiście wyznaczone.
    function geometry(item) {
      let data;
      try { data = deps.unpack(item.data); } catch (_) { return { broken: true }; }
      let segments;
      try { segments = deps.displaySegments(data.trip, data.routes); } catch (_) { return { broken: true }; }
      if (!segments.length || !segments.every((s) => s.status === 'routed')) return {};
      const km = segments.reduce((sum, s) => sum + s.km, 0);
      const out = { distanceKm: Math.round(km * 10) / 10 };
      // Miniatura tylko z ciągłej geometrii: przerwa między odcinkami większa niż JOIN_TOLERANCE_M
      // oznacza, że połączenie byłoby sztuczne, więc miniatury nie rysujemy.
      let continuous = true;
      for (let i = 1; i < segments.length && continuous; i++) {
        const prev = segments[i - 1].points, next = segments[i].points;
        if (meters(prev[prev.length - 1], next[0]) > JOIN_TOLERANCE_M) continuous = false;
      }
      if (continuous) {
        const points = [];
        for (let i = 0; i < segments.length; i++) {
          const seg = segments[i].points;
          for (let j = i === 0 ? 0 : 1; j < seg.length; j++) points.push(seg[j]); // wspólny punkt styku tylko raz
        }
        const path = thumbnail(points);
        if (path) out.path = path;
      }
      return out;
    }

    function base(item) {
      return item && typeof item === 'object' && typeof item.id === 'string' && item.id &&
        typeof item.name === 'string' && item.name.trim() ? item : null;
    }

    function toPanelItem(item, source) {
      const g = geometry(item);
      const out = { id: source + ':' + item.id, routeId: item.id, source, name: item.name,
        where: source === 'account' ? 'cloud' : 'device' };
      if (g.broken) out.broken = true;
      if (Number.isFinite(g.distanceKm)) out.distanceKm = g.distanceKm;
      if (g.path) out.path = g.path;
      return out;
    }

    // Sesja: session() zwraca { owner, generation } aktualnie zalogowanego konta.
    // Generacja rośnie przy każdej zmianie konta, więc A → B → A też unieważnia stare odpowiedzi.
    function snapshot(session) {
      const s = typeof session === 'function' ? session() : null;
      if (!s || typeof s !== 'object' || !Number.isInteger(s.generation)) fail('SESSION_UNAVAILABLE');
      return { owner: s.owner || null, generation: s.generation };
    }
    function sameSession(session, start) {
      const now = snapshot(session);
      if (now.owner !== start.owner || now.generation !== start.generation) fail('ACCOUNT_CHANGED');
    }

    // Trasy z konta. library: NTPrivateRouteLibrary.
    async function accountRoutes(library, session) {
      const start = snapshot(session), owner = start.owner;
      if (!owner || typeof owner !== 'string') fail('NOT_SIGNED_IN');
      if (!library || typeof library.list !== 'function') fail('LIBRARY_UNAVAILABLE');
      const items = await library.list(owner);
      sameSession(session, start);
      if (!Array.isArray(items)) fail('INVALID_RESPONSE');
      return items.map((it) => { if (!base(it)) fail('INVALID_RESPONSE'); return it; });
    }

    // Trasy z tej przeglądarki (bez właściciela). Wpisy bez id lub nazwy nie mogą być pokazane na liście,
    // ale nie są ukrywane po cichu: zwracamy ich liczbę. Archiwum pozostaje bez zmian.
    function deviceRoutes(storage) {
      const items = readLocalArchive(storage).items, valid = [];
      let invalid = 0;
      for (const it of items) { if (base(it)) valid.push(it); else invalid++; }
      return { items: valid, invalid };
    }

    // Dwie osobne sekcje dla panelu. Brak konta: tylko sekcja urządzenia.
    async function load({ library, session, storage }) {
      const start = snapshot(session), owner = start.owner;
      let device, deviceError = false;
      try { device = deviceRoutes(storage); } catch (_) {
        device = { items: [], invalid: 0 }; deviceError = true;
      }
      const account = owner ? await accountRoutes(library, session) : [];
      sameSession(session, start);
      const byId = new Map(account.map((it) => [it.id, it]));
      const deviceItems = device.items.map((it) => {
        const out = toPanelItem(it, 'device');
        if (owner) {
          const remote = byId.get(it.id);
          out.accountCopy = !remote ? 'none' : (canonical(remote) === canonical(it) ? 'same' : 'different');
        }
        return out;
      });
      // Etap 4d: kopia K2 (zapis „jako nowa trasa”) ma powtarzalne ID wyliczone z całego rekordu lokalnego.
      // Rozpoznajemy ją wyłącznie po tym ID i identycznej treści, nigdy po samej geometrii.
      if (owner && typeof deps.copyFor === 'function') {
        for (let i = 0; i < deviceItems.length; i++) {
          if (deviceItems[i].accountCopy === 'same') continue;
          let copy = null;
          try { copy = await deps.copyFor(device.items[i]); } catch (_) { copy = null; }
          const remote = copy && byId.get(copy.id);
          if (remote && canonical(remote) === canonical(copy.item)) deviceItems[i].accountCopy = 'copy';
        }
        sameSession(session, start);
      }
      return {
        owner,
        generation: start.generation,
        deviceInvalid: device.invalid,
        deviceError,
        account: account.map((it) => toPanelItem(it, 'account')),
        device: deviceItems
      };
    }

    return Object.freeze({ load, accountRoutes, deviceRoutes, toPanelItem, geometry });
  }

  return Object.freeze({ ARCHIVE_KEYS, readLocalArchive, thumbnail, canonical, createLibraryData });
});
