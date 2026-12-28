// LIMIT-01B: adres witryny tylko dla Valhalli, odnośniki „Popraw mapę” i dostawca. Zabezpieczenia bez zmian względem a69224d.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const APP = 'staging-account-edit-preview-20261204/', read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const index = read(APP + 'index.html'), planner = read(APP + 'planner.html'), gate = read(APP + 'valhalla-gate.js');
const CSP = "default-src 'none'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; connect-src 'self' https://bairmdubhnodwplioxld.supabase.co; img-src 'self' data: https://tile.openstreetmap.org https://cdn.jsdelivr.net; base-uri 'none'; object-src 'none'; form-action 'none'; frame-src 'self'";
const FIX = 'https://www.openstreetmap.org/fixthemap', COPY = 'https://www.openstreetmap.org/copyright', PRIV = 'https://www.fossgis.de/datenschutzerkl%C3%A4rung';

test('bramka: strict-origin w jednym miejscu; bez ciasteczek i danych logowania', () => {
  assert.deepEqual(gate.match(/referrerPolicy:'[^']*'/g), ["referrerPolicy:'strict-origin'"]);
  assert.deepEqual(gate.match(/credentials:'[^']*'/g), ["credentials:'omit'"]);
});
test('inne usługi i zasady strony bez zmian: CSP, meta referrer, ramka planera, API OSM', () => {
  assert.equal(index.match(/Content-Security-Policy" content="([^"]+)"/)[1], CSP);
  assert.equal(index.split('<meta name="referrer"').length, 2); assert.ok(index.includes('<meta name="referrer" content="strict-origin-when-cross-origin">'));
  assert.ok(!planner.includes('<meta name="referrer"')); assert.match(index, /id="nt-integrated-route-iframe"[^>]*referrerpolicy="same-origin" allow="geolocation"/);
  assert.deepEqual(planner.match(/referrerPolicy:'[^']*'/g), ["referrerPolicy:'no-referrer'"]); assert.ok(!index.includes('referrerPolicy:'));
});
test('każdy odnośnik zewnętrzny: nowa karta, noopener noreferrer; nowe adresy stałe, bez parametrów', () => {
  for (const [name, html] of [['index', index], ['planner', planner]]) {
    const links = [...html.matchAll(/<a\s[^>]*href="https?:[^>]*>/g)].map((m) => m[0]); assert.ok(links.length >= 5, name);
    for (const a of links) assert.match(a, /target="_blank" rel="noopener noreferrer"/, a);
    const of = (u) => links.filter((a) => a.includes('href="' + u + '"')).length;
    assert.equal(of(FIX), 2, name + ': podpis mapy i licencje'); assert.equal(of(PRIV), 1, name); assert.ok(of(COPY) >= 2, name);
    assert.equal(html.split('fixthemap').length - 1, 2, name + ': bez wariantu z parametrami');
  }
});
test('ten sam podpis mapy i te same licencje w obu widokach', () => {
  const sign = (h) => h.match(/attribution:'([^']+)'/)[1], lic = (h) => h.match(/Obliczanie tras: Valhalla, serwer FOSSGIS e\.V\..*?Popraw mapę<\/a>\./)[0].replace(/<[^>]+>/g, '');
  assert.equal(sign(index), sign(planner)); assert.equal(lic(index), 'Obliczanie tras: Valhalla, serwer FOSSGIS e.V. Dane: © OpenStreetMap contributors (ODbL). Popraw mapę.'); assert.equal(lic(planner), lic(index));
});
test('kontakt operatora: zatwierdzony adres, klikalny, raz w każdym widoku; żadnego innego e-maila', () => {
  // target="_blank" jest konieczny: zwykły mailto w ramce planera blokuje CSP mapy głównej (frame-src), a ramka zmienia się w stronę błędu.
  const mail = 'nordic.trailmapb@gmail.com', link = '<a href="mailto:' + mail + '" target="_blank" rel="noopener noreferrer">' + mail + '</a>';
  for (const [name, h] of [['index', index], ['planner', planner]]) {
    assert.equal(h.split('Kontakt z operatorem aplikacji: ' + link).length, 2, name); assert.equal(h.split('mailto:').length, 2, name);
    assert.deepEqual([...new Set(h.replace(/@supabase\/|leaflet@/g, '').match(/[\w.+-]+@[\w-]+\.(?:com|org|net|se|pl|de|eu|app)\b/gi))], [mail], name);
  }
  assert.doesNotMatch(gate, /mailto:|gmail/); assert.ok(index.includes('<details open><summary>Kontakt</summary>'), 'widoczny od razu po otwarciu „O aplikacji”'); assert.ok(planner.includes('<h3>Kontakt</h3>'));
  assert.ok(!index.includes('Dane kontaktowe operatora zostaną uzupełnione'));
});
test('kopie docs/ identyczne; odświeżone adresy plików', () => {
  for (const f of ['index.html', 'planner.html', 'valhalla-gate.js']) assert.equal(read('docs/' + APP + f), read(APP + f), f);
  assert.ok(index.includes('v=20261228-limit01b"')); assert.ok(planner.includes('valhalla-gate.js?v=20261228-limit01b"'));
});
