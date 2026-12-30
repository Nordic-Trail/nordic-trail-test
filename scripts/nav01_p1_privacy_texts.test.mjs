// NAV-01 P1: teksty prywatności (planer i mapa główna) + zgodność listy odbiorców danych z hostami żądań w kodzie.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.join(here, '..');
const APP = 'staging-account-edit-preview-20261204';
const dir = path.join(repo, APP), docsDir = path.join(repo, 'docs', APP);
const read = (f, d = dir) => fs.readFileSync(path.join(d, f), 'utf8');
const planner = read('planner.html'), index = read('index.html');
const T = createRequire(import.meta.url)(path.join(dir, 'nav-texts.js'));

// Zatwierdzone brzmienia (19.12).
const HINT = 'Pobieranie map ujawnia dostawcy adres IP i wyświetlany obszar. Aplikacja nie zapisuje historii ruchu GPS.';
const LOC1 = 'Aplikacja nie zapisuje historii ruchu GPS. Bieżące odczyty lokalizacji służą wyświetlaniu pozycji na mapie i prowadzeniu po trasie. Jeśli wybierzesz punkt trasy w miejscu swojej pozycji, jego współrzędne staną się częścią trasy: mogą trafić do lokalnej kopii roboczej, zapisu na urządzeniu lub koncie oraz do serwera obliczającego trasę po włączeniu obliczeń online.';
const LOC2 = 'Pobieranie map ujawnia dostawcy adres IP i wyświetlany obszar. Podczas nawigacji mapa przesuwa się za Tobą, więc dostawca widzi też kolejne obszary przejazdu.';
const LOC3 = 'Po zakończeniu nawigacji lub wylogowaniu mapa może pozostać ustawiona na okolicy ostatniej pozycji.';
const ROAD = 'ontrola drogi wysyła geometrię obliczonego odcinka do serwera Valhalla/FOSSGIS, a numery odcinków dróg do serwera Overpass (dresel.systems). Z tych numerów można odtworzyć przybliżony przebieg trasy.';
const RECIPIENTS = [
  'OpenStreetMap Foundation – kafle mapy (przez sieć CDN): adres IP, dane przeglądarki, adres strony aplikacji i wyświetlany obszar mapy.',
  'FOSSGIS – serwer Valhalla (obliczanie tras, kontrola drogi i numery dróg, tylko po zgodzie): współrzędne punktów trasy, rodzaj podróży, pełna geometria odcinka, adres IP, dane przeglądarki i adres witryny aplikacji (bez ścieżki i parametrów). FOSSGIS może zapisywać zapytania w dziennikach serwera. Polityka prywatności FOSSGIS',
  'Overpass – dresel.systems (kontrola drogi, tylko po zgodzie; operator: Christian Dresel, Niemcy): numery odcinków dróg na trasie, z których można odtworzyć jej przybliżony przebieg, adres IP, dane przeglądarki i adres witryny aplikacji (bez ścieżki i parametrów). Serwer przechowuje treść zapytań i adresy IP przez 14 dni. Połączenia IPv4 idą przez zewnętrznego pośrednika: widzi on adres IP i czas połączenia, ale nie treść. Zasady jego dzienników nie są znane. Polityka prywatności serwera',
  'Supabase (konto i zapis, projekt testowy): dane logowania, zapisane trasy i punkty.',
  'jsDelivr (biblioteki aplikacji) i GitHub Pages (strona aplikacji): adres IP i dane przeglądarki przy wczytywaniu aplikacji.'
];
const text = (html) => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&');
const recipientsOf = (html) => {
  const m = html.match(/<ul class="nt-privacy-recipients[^"]*">([\s\S]*?)<\/ul>/);
  assert.ok(m, 'lista odbiorców');
  return [...m[1].matchAll(/<li>([\s\S]*?)<\/li>/g)].map((x) => text(x[1]));
};

test('linia pod „Nawiguj”: zatwierdzone brzmienie w planerze i w nav-texts', () => {
  assert.equal(T.PRIVACY.tiles, HINT);
  assert.ok(planner.includes('<p id="nt-nav-privacy" hidden>' + HINT + '</p>'));
});

test('sekcja „Lokalizacja i mapa”: identyczna w planerze i na mapie głównej (w tym punkty trasy)', () => {
  for (const [name, html] of [['planer', planner], ['mapa główna', index]]) {
    for (const t of [LOC1, LOC2, LOC3]) assert.equal(html.split(t).length - 1, 1, name + ': ' + t.slice(0, 50));
    assert.match(html, /Lokalizacja i mapa<\/h3>/, name);
  }
});

test('odbiorcy danych: ta sama lista w obu widokach, bez zdania „Pozycja GPS nie jest przekazywana…”', () => {
  assert.deepEqual(recipientsOf(planner), RECIPIENTS);
  assert.deepEqual(recipientsOf(index), RECIPIENTS);
  for (const html of [planner, index]) {
    assert.match(html, /Odbiorcy danych<\/h3>/);
    assert.ok(!html.includes('nie jest przekazywana żadnemu'), 'usunięte zdanie');
    assert.ok(!html.includes('nie jest wysyłana, nie trafia do konta'), 'usunięte kategoryczne zdanie');
  }
});

test('routing: kontrola drogi wymienia Valhalla/FOSSGIS i Overpass (dresel.systems) w obu widokach', () => {
  assert.ok(planner.includes('K' + ROAD), 'planer');
  assert.ok(index.includes('; k' + ROAD), 'mapa główna');
  assert.ok(!planner.includes('Żądania kontroli drogi mogą też zawierać geometrię obliczonego odcinka.'));
  assert.ok(!index.includes('kontrola dróg może przekazać geometrię odcinka.'));
});

test('usunięte nieaktualne teksty; brak słów o śledzeniu', () => {
  assert.ok(!planner.includes('nie nawigacja'));
  assert.ok(planner.includes('<p class="warning">To wersja testowa planera i nawigacji. Nawigacja pokazuje położenie względem zapisanej trasy. Planer nie sprawdza dróg'));
  assert.ok(index.includes('Pełna polityka prywatności jest w przygotowaniu. Poniżej: lokalizacja, odbiorcy danych oraz ustawienie obliczania tras online.'));
  for (const html of [planner, index]) {
    assert.ok(!html.includes('OpenStreetMap widzi przybliżony obszar'));
    const priv = text(html.slice(html.indexOf('Lokalizacja i mapa'), html.indexOf('Lokalizacja i mapa') + 4000));
    assert.doesNotMatch(priv.toLowerCase(), /śledz|tracking|monitoruj|namierz/);
  }
});

test('typografia linii pod „Nawiguj” bez zmian (zatwierdzona w E2.2)', () => {
  const css = read('nav-ui.css');
  assert.ok(css.includes('#nt-nav-privacy{margin:0 2px 1px;font-size:11.5px;line-height:1.35;color:#c9d6cd}'));
  assert.ok(css.includes('#nt-nav-start-row{display:grid;gap:5px;margin-top:6px}'));
  assert.doesNotMatch(css, /#nt-nav-privacy[^{]*\{[^}]*(white-space:nowrap|text-overflow|line-clamp|overflow:hidden)/);
});

// ---------- odbiorcy danych a kod: hosty żądań ≠ odnośniki informacyjne ----------
// Pliki aplikacji: index, planner i wszystkie lokalne skrypty, które wczytują.
function appFiles() {
  const files = new Set(['index.html', 'planner.html']);
  for (const html of [index, planner])
    for (const m of html.matchAll(/<script src="(\.{1,2}\/[^"?]+)/g)) files.add(m[1]);
  return [...files].map((f) => path.normalize(path.join(dir, f)));
}
// Klasyfikacja każdego wystąpienia adresu: przestrzeń nazw XML (xmlns=), odnośnik dla użytkownika (<a href>, .href=) albo host żądania.
function classifyHosts() {
  const out = { request: new Map(), link: new Set(), namespace: new Set() };
  for (const file of appFiles()) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(/https?:\/\/([a-z0-9.-]+)[^\s"'`<>)]*/gi)) {
      const host = m[1].toLowerCase(), before = src.slice(Math.max(0, m.index - 300), m.index);
      // Identyfikatory przestrzeni nazw XML (SVG, GPX): xmlns="…" albo stały URI przestrzeni nazw — przeglądarka nie łączy się z nimi.
      if (/xmlns=["']$/.test(before) || /^http:\/\/www\.w3\.org\/2000\/svg$|^http:\/\/www\.topografix\.com\/GPX\/1\/1$/.test(m[0])) { out.namespace.add(host); continue; }
      const tag = before.slice(before.lastIndexOf('<'));
      if (/^<a\s[^>]*href=["']$/i.test(tag) || /\.href=['"]$/.test(before)) { out.link.add(host); continue; }
      if (!out.request.has(host)) out.request.set(host, path.relative(repo, file));
    }
  }
  return out;
}
const REQUEST_HOSTS = { // host żądania → odbiorca z listy
  'tile.openstreetmap.org': 0, 'ovp.dresel.systems': 2, 'valhalla1.openstreetmap.de': 1,
  'bairmdubhnodwplioxld.supabase.co': 3, 'cdn.jsdelivr.net': 4
};

test('hosty żądań aplikacji = lista odbiorców (nowy host bez opisu = błąd); odnośniki i przestrzenie nazw osobno', () => {
  const h = classifyHosts();
  assert.deepEqual([...h.request.keys()].sort(), Object.keys(REQUEST_HOSTS).sort(), 'hosty żądań: ' + JSON.stringify([...h.request]));
  for (const i of Object.values(REQUEST_HOSTS)) assert.ok(RECIPIENTS[i], 'odbiorca opisany');
  assert.deepEqual([...h.link].sort(), ['ovp.dresel.systems', 'www.fossgis.de', 'www.openstreetmap.org'], 'odnośniki informacyjne (otwiera użytkownik): ' + JSON.stringify([...h.link]));
  assert.deepEqual([...h.namespace].sort(), ['www.topografix.com', 'www.w3.org'], 'identyfikatory przestrzeni nazw (bez połączenia)');
});

test('CSP mapy głównej dopuszcza tylko opisanych odbiorców (connect-src i img-src)', () => {
  const csp = index.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  const hosts = new Set([...csp.matchAll(/https:\/\/([a-z0-9.-]+)/g)].map((m) => m[1]));
  for (const x of hosts) assert.ok(x in REQUEST_HOSTS, 'CSP: ' + x);
});

test('kopie docs/ identyczne (index, planner, nav-texts)', () => {
  for (const f of ['index.html', 'planner.html', 'nav-texts.js']) assert.equal(read(f, docsDir), read(f), f);
});

// ---------- baza 21dc8f6 (NORTYR): P1 nie zmienia kompasu, przycisku zamykania ani kolejności arkuszy stylów ----------
test('NORTYR zachowany: kompas na mapie i w planerze, rozmiar przycisku zamykania, nt-ui-surfaces.css ostatni', () => {
  for (const html of [index, read('index.html', docsDir)]) {
    const head = html.slice(0, html.indexOf('</head>'));
    // kompas: wspólna grafika + wskaźnik w nagłówku mapy i w nagłówku planera
    assert.ok(html.includes('<g id="nt-dial">') && html.includes('<g id="nt-pointer"'), 'grafika kompasu');
    assert.equal((html.match(/<svg class="nt-north-needle" viewBox="0 0 16 40" aria-hidden="true"><use href="#nt-pointer"\/><\/svg>/g) || []).length, 2, 'kompas: mapa + planer');
    // przycisk zamykania planera: zwarty wygląd i strefa dotyku 48 px
    assert.ok(head.includes('.nt-integrated-route-head button{position:relative;min-height:32px;padding:4px 10px;font-size:13px;line-height:18px;border-radius:14px}'));
    assert.ok(head.includes('#nt-close-planner-btn::before{content:"";position:absolute;inset:-9px -1px;border-radius:inherit}'));
    assert.ok(head.includes('.nt-integrated-route-head button{min-height:30px;padding:4px 10px;font-size:12px}'));
    // kolejność arkuszy: wspólny arkusz UI23 ostatni w <head>, po regułach kompasu
    const last = [...head.matchAll(/<link rel="stylesheet" href="([^"]+)">|<style[^>]*>/g)].at(-1);
    assert.equal(last[1], '../library-b4.3/nt-ui-surfaces.css?v=ui24-1', 'nt-ui-surfaces.css ostatni');
    assert.ok(head.indexOf('NORTYR: north-up') < head.indexOf('nt-ui-surfaces.css'), 'reguły kompasu przed arkuszem UI23');
    // style P1 tylko w pierwszym bloku <style> (przed regułami kompasu i arkuszami bibliotek)
    assert.equal(head.slice(0, head.indexOf('.nt-privacy-heading')).split('<style>').length - 1, 1, 'style P1 w pierwszym bloku');
    assert.ok(head.indexOf('.nt-privacy-heading') < head.indexOf('NORTYR: north-up'));
  }
});
