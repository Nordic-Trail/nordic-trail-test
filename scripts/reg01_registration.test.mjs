// REG-01: zasady hasła, akceptacja regulaminu, blokada przedwczesnego włączenia, strona potwierdzenia. Bez sieci.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url), APP = 'staging-account-edit-preview-20261204/', root = new URL('../', import.meta.url);
const P = require('../' + APP + 'password-rules.js'), T = require('../' + APP + 'account-terms.js');
const read = (f) => readFileSync(new URL(f, root), 'utf8'), index = read(APP + 'index.html'), recovery = read(APP + 'recovery.html'), confirm = read(APP + 'confirm.html');

test('hasło: 12 znaków Unicode, 72 bajty UTF-8, bez zmiany treści', () => {
  const ok = (v) => P.problem(v, v) === '', short = /co najmniej 12 znaków/, long = /za długie/;
  assert.match(P.problem('a'.repeat(11), 'a'.repeat(11)), short); assert.ok(ok('a'.repeat(12))); assert.ok(ok('a'.repeat(72))); assert.match(P.problem('a'.repeat(73), 'a'.repeat(73)), long);
  assert.match(P.problem('ą'.repeat(11), 'ą'.repeat(11)), short, '22 bajty, ale 11 znaków'); assert.ok(ok('ą'.repeat(12))); assert.ok(ok('ą'.repeat(36))); assert.match(P.problem('ą'.repeat(37), 'ą'.repeat(37)), long); assert.match(P.problem('ą'.repeat(36) + 'a', 'ą'.repeat(36) + 'a'), long, '73 bajty');
  assert.match(P.problem('😀'.repeat(11), '😀'.repeat(11)), short, '22 jednostki UTF-16, ale 11 znaków'); assert.ok(ok('😀'.repeat(12))); assert.ok(ok('😀'.repeat(18))); assert.match(P.problem('😀'.repeat(19), '😀'.repeat(19)), long);
  assert.ok(ok('  spacje na końcu  ')); assert.match(P.problem('a'.repeat(12), 'a'.repeat(12) + ' '), /jednakowe/); assert.match(P.problem('e\u0301'.repeat(12), 'é'.repeat(12)), /jednakowe/, 'bez normalizacji'); assert.match(P.problem(undefined, undefined), short);
});
test('pola nowego hasła nie obcinają wklejonej treści; pole logowania bez nowych ograniczeń', () => {
  for (const [html, ids] of [[confirm, ['new-password', 'repeat-password']], [recovery, ['new-password', 'repeat-password']]]) for (const id of ids) assert.doesNotMatch(html.match(new RegExp('<input id="' + id + '"[^>]*>'))[0], /m(ax|in)length/);
  assert.equal(index.match(/<input id="password"[^>]*>/)[0], '<input id="password" type="password" autocomplete="current-password" required>');
  const login = index.slice(index.indexOf("el('login-form').addEventListener"), index.indexOf("el('refresh-admin-queue-btn').addEventListener")); assert.doesNotMatch(login, /NTPasswordRules|weakPassword/); assert.ok(recovery.includes('NTPasswordRules.problem(') && confirm.includes('NTPasswordRules.problem('));
});

// Makieta bazy: zachowuje kolejność zapytań; hooks pozwalają zmienić stan między zapisem a odczytem.
const U = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', doc = (v) => ({ version: v, lang: 'pl', url: 'regulamin-' + v + '-pl.html' });
function world(o = {}) {
  const w = { current: doc('1.0'), rows: [], log: [], session: U, ...o };
  const query = (table) => { const q = { f: {}, select() { return q; }, eq(k, v) { q.f[k] = v; return q; }, maybeSingle() { return q; }, insert(v) { q.ins = v; return q; },
    then(a, b) { return (async () => { w.log.push((q.ins ? 'insert:' : 'select:') + table); await w.before?.(q.ins ? 'insert' : table, w);
      if (q.ins) { w.inserted = q.ins; if (w.insertError) return { error: w.insertError }; if (w.rows.some((r) => r.version === q.ins.version)) return { error: { code: '23505' } }; if (q.ins.version !== w.current?.version) return { error: { code: '42501' } }; if (q.ins.user_id !== w.session) return { error: { code: '42501' } }; w.rows.push({ user_id: U, version: q.ins.version }); if (w.lose) throw Error('utracona odpowiedź'); return { error: null }; }
      if (table === 'terms_current') return w.versionsResult || { data: w.current, error: null }; return w.rowsResult || { data: w.rows.slice(), error: null }; })().then(a, b); } }; return q; };
  w.terms = T.create({ client: () => w.noClient ? null : { from: query }, timeout: 40 }); return w;
}
const state = async (w) => (await w.terms.check(U)).state;
test('sprawdzenie: wymagana, zaakceptowana; każda niejasność to błąd, nigdy zgoda', async () => {
  assert.equal(await state(world()), 'required'); assert.equal(await state(world({ rows: [{ user_id: U, version: '1.0' }] })), 'accepted'); assert.equal(await state(world({ rows: [{ user_id: U, version: '0.9' }] })), 'required', 'dawna wersja nie wystarcza');
  const mine = [{ user_id: U, version: '1.0' }];
  for (const o of [{ current: null }, { rowsResult: { error: {} } }, { rowsResult: { data: null, error: null } }, { rows: [...mine, { user_id: 'inne', version: '1.0' }] }, { versionsResult: { data: doc('1.0'), error: {} } }, { current: { ...doc('1.0'), lang: 'sv' } }, { current: { ...doc('1.0'), url: 'https://zly.test/' } }, { current: { ...doc('1.0'), url: 'javascript:alert(1)' } }, { current: { ...doc('1.0'), version: '1' } }, { noClient: true }, { before: () => { throw Error('sieć'); } }, { before: () => new Promise(() => {}) }]) assert.equal(await state(world({ rows: mine, ...o })), 'error', JSON.stringify(o));
  assert.equal((await world({ rows: mine }).terms.check(null)).state, 'error');
});
test('zapis: konto z kliknięcia, wersja i język; o wyniku decyduje odczyt, także przy duplikacie i utraconej odpowiedzi', async () => {
  let w = world(); assert.equal((await w.terms.accept(U, doc('1.0'))).state, 'accepted'); assert.deepEqual(w.inserted, { user_id: U, version: '1.0', lang: 'pl' }); assert.deepEqual(w.log, ['insert:terms_acceptances', 'select:terms_acceptances', 'select:terms_current']);
  assert.equal((await world({ rows: [{ user_id: U, version: '1.0' }] }).terms.accept(U, doc('1.0'))).state, 'accepted', 'duplikat'); w = world({ lose: true }); assert.equal((await w.terms.accept(U, doc('1.0'))).state, 'accepted', 'zapis się udał, odpowiedź zginęła');
  for (const code of ['42501', '23505', '500']) assert.equal((await world({ insertError: { code } }).terms.accept(U, doc('1.0'))).state, 'required', 'błąd ' + code + ' bez wpisu nie jest zgodą');
  w = world({ session: 'inne konto' }); assert.notEqual((await w.terms.accept(U, doc('1.0'))).state, 'accepted'); assert.deepEqual([w.rows, w.inserted.user_id], [[], U], 'żądanie niesie konto A, więc baza odrzuca je w sesji B'); assert.equal((await world().terms.accept(U, null)).state, 'error');
});
test('zmiana wersji między zapisem a odczytem oraz między dwoma odczytami nie przepuszcza', async () => {
  let w = world({ before: (op, x) => { if (op === 'terms_acceptances') x.current = doc('2.0'); } }), r = await w.terms.accept(U, doc('1.0')); assert.deepEqual([r.state, r.document.version, w.rows.length], ['required', '2.0', 1]);
  w = world({ rows: [{ user_id: U, version: '1.0' }], before: (op, x) => { if (op === 'terms_current') x.current = doc('2.0'); } }); assert.equal(await state(w), 'required');
  w = world({ before: (op, x) => { if (op === 'insert') x.current = doc('2.0'); } }); r = await w.terms.accept(U, doc('1.0')); assert.deepEqual([r.state, r.document.version, w.rows.length], ['required', '2.0', 0]);
});
test('dwa równoczesne kliknięcia: jeden wpis, oba wyniki zgodne', async () => { const w = world(), r = await Promise.all([w.terms.accept(U, doc('1.0')), w.terms.accept(U, doc('1.0'))]); assert.deepEqual([r.map((x) => x.state), w.rows.length], [['accepted', 'accepted'], 1]); });

// Blokada włączenia: przełączniki wymagają prawdziwych, zatwierdzonych plików dokumentów.
function activationProblems(config, files) {
  const out = []; if (config.registration && !config.termsRequired) out.push('rejestracja bez regulaminu'); if (!config.termsRequired) return out;
  const versions = Object.keys(files).filter((f) => /^regulamin-\d{1,3}\.\d{1,3}-pl\.html$/.test(f)); if (!versions.length) out.push('brak pliku wersji'); if (!versions.some((f) => files[f] === files['regulamin.html'])) out.push('regulamin.html nie jest kopią wersji');
  for (const f of ['regulamin.html', 'prywatnosc.html', ...versions]) { if (!files[f]) out.push('brak ' + f); else if (/DO UZUPEŁNIENIA|NIE PUBLIKOWAĆ|projekt dokumentu|robocz/i.test(files[f])) out.push('robocza treść: ' + f); } return out;
}
const switches = (html) => { const m = html.match(/window\.NTAccountConfig=Object\.freeze\(\{registration:(true|false),termsRequired:(true|false)\}\);/g); assert.equal(m?.length, 1); const [, a, b] = m[0].match(/registration:(\w+),termsRequired:(\w+)/); return { registration: a === 'true', termsRequired: b === 'true' }; };
test('nie da się włączyć rejestracji bez regulaminu i zatwierdzonych dokumentów', () => {
  for (const dir of [APP, 'docs/' + APP]) { const files = Object.fromEntries(readdirSync(new URL(dir, root)).filter((f) => /^(regulamin|prywatnosc).*\.html$/.test(f)).map((f) => [f, read(dir + f)])); assert.deepEqual(activationProblems(switches(read(dir + 'index.html')), files), []); }
  const on = { registration: true, termsRequired: true }, good = { 'regulamin-1.0-pl.html': 'R', 'regulamin.html': 'R', 'prywatnosc.html': 'P' }; assert.deepEqual(activationProblems(on, good), []);
  assert.ok(activationProblems({ registration: true, termsRequired: false }, good).length); assert.ok(activationProblems(on, {}).length); assert.ok(activationProblems(on, { ...good, 'regulamin.html': 'inny' }).length); assert.ok(activationProblems(on, { ...good, 'prywatnosc.html': 'Operator: [DO UZUPEŁNIENIA]' }).length); assert.ok(activationProblems({ registration: false, termsRequired: true }, {}).length, 'wycofanie też wymaga dokumentów');
});
test('rejestracja REG-01E: tylko e-mail, losowe hasło, link wyłącznie do ustawienia hasła', () => {
  const form = index.match(/<form id="nt-register-form"[\s\S]*?<\/form>/)[0]; assert.deepEqual([...form.matchAll(/<input id="([^"]+)"/g)].map((m) => m[1]), ['nt-register-email']); assert.doesNotMatch(index, /auth\.resend\(|nt-register-password|nt-register-repeat/);
  const body = index.match(/function throwawayPassword\(\)\{([^\n]+)\}\n/)[1]; assert.match(body, /crypto\.getRandomValues\(new Uint8Array\(33\)\)/); const make = new Function(body), all = new Set(Array.from({ length: 200 }, make)); assert.equal(all.size, 200); for (const v of all) assert.equal(P.problem(v, v), '');
  assert.equal(index.split('throwawayPassword()').length, 3, 'definicja i jedno użycie'); assert.match(index, /signUp\(\{email,password:throwawayPassword\(\)\}\)/); assert.ok(index.indexOf('signUp({') < index.indexOf('await sendPasswordLink(email)'));
});
test('strona ustawiania hasła: osobny klient, tylko recovery, dowodem jest wyłącznie zapis, token tylko z fragmentu', () => {
  assert.match(confirm, /\{auth:\{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,storageKey:'nt-staging-confirm-only'\}\}/); assert.match(confirm, /verifyOtp\(\{token_hash:token,type:'recovery'\}\)/); assert.match(confirm, /params\.get\('type'\)==='recovery'/); assert.doesNotMatch(confirm, /signInWithPassword|auth\.signOut\(|type:'(email|signup)'/); assert.match(confirm, /auth\.admin\.signOut\([^\n]+,'global'\)/);
  assert.equal(confirm.split('saved=true').length, 2); assert.match(confirm, /if\(!error&&data\?\.user\?\.id===account\.id\)\{saved=true;/); assert.equal(confirm.split('Konto gotowe').length, 2); assert.match(confirm, /if\(await signOutEverywhere\(\)\)\{close\('Konto gotowe/);
  assert.doesNotMatch(confirm, /sessionStorage|localStorage|console\.|location\.(href|assign|replace)|redirect|innerHTML/); assert.ok(confirm.indexOf('history.replaceState') < confirm.indexOf('verifyOtp(')); assert.doesNotMatch(recovery, /verifyOtp|token_hash/);
  const lib = /@supabase\/supabase-js@2\.118\.0\/dist\/umd\/supabase\.min\.js/; for (const html of [index, recovery, confirm]) assert.match(html, lib);
});
test('szablony wiadomości: pierwsza bez linku, kodu i tokenu; druga prowadzi do opublikowanej strony z type=recovery', () => {
  const dir = 'supabase-reg01/szablony_wiadomosci/', first = read(dir + '1_confirm_signup_bez_linku.html'), second = read(dir + '2_reset_password_ustaw_haslo.html'); assert.doesNotMatch(first, /\{\{|href|https?:|token|confirm\.html/i);
  const links = [...second.matchAll(/href="([^"]+)"/g)].map((m) => m[1]), variables = [...second.matchAll(/\{\{[^}]*\}\}/g)].map((m) => m[0]); assert.deepEqual(links, ['https://nordic-trail.github.io/nordic-trail-test/' + APP + 'confirm.html#token_hash={{ .TokenHash }}&type=recovery']); assert.deepEqual(variables, ['{{ .TokenHash }}']);
});
test('odnośniki do zgłoszeń ukryte; kopie w docs/ identyczne', () => {
  assert.match(index, /<p class="hint" hidden><a href="\.\.\/staging-reports\/">/); assert.match(index, /const REPORTS_AVAILABLE=false;\n  function addReportLink\(container,p\)\{\n    if\(!REPORTS_AVAILABLE\)return;/);
  for (const f of ['index.html', 'recovery.html', 'confirm.html', 'password-rules.js', 'account-terms.js']) assert.equal(read(APP + f), read('docs/' + APP + f), f);
  assert.ok(existsSync(new URL('docs/library-b4.3/nt-ui-surfaces.css', root)));
});
