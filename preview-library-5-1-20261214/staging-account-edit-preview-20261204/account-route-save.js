/* NORDIC TRAIL — „Zapisz na koncie” dla trasy z tej przeglądarki (etap 4d).
 *
 * Zasady:
 * - Rekord lokalny (archiwum, activeId, kopia robocza) jest wyłącznie czytany. Trasa lokalna nie dostaje
 *   właściciela. Na konto trafia kopia rekordu przez istniejący adapter konta (private-route-library.js).
 * - Rekord jest odczytywany świeżo z archiwum w chwili kliknięcia i sprawdzany przed jakimkolwiek
 *   zapytaniem (NTRouteIntegrity.check, ograniczenia bazy: ID i nazwa do 100 znaków, rekord do 5 000 000 B).
 * - Sesja: konto i generacja sesji są zapamiętane przy kliknięciu. Adapter konta dostaje kontekst, który
 *   znika, gdy zmieni się konto LUB generacja (także A → B → A). Adapter sprawdza go przed weryfikacją
 *   konta, po niej (tuż przed INSERT) i po INSERT, więc zapis nigdy nie trafi na inne konto, a po zmianie
 *   konta interfejs nie pokazuje żadnego komunikatu. Generację sprawdzamy też po każdym await tutaj.
 * - To samo ID na koncie i identyczna treść: „już na koncie” (INSERT nie tworzy duplikatu).
 * - Konflikt (to samo ID, inna treść) – wariant K2: kopia o powtarzalnym ID i treści (NTRouteIntegrity.copyFor).
 *   Jeżeli kopia już jest na koncie, nie pytamy. Inaczej pytamy (confirm), sprawdzamy, czy rekord lokalny się
 *   nie zmienił, i zapisujemy. Równoczesny zapis z dwóch kart, odświeżenie aplikacji i utrata odpowiedzi po
 *   udanym INSERT dają to samo ID, więc baza (klucz główny user_id + route_id) nie dopuści drugiej kopii,
 *   a adapter rozpozna identyczną treść („already_saved”). Nie polegamy na wcześniejszym odczycie listy.
 * - Wersji na koncie nigdy nie nadpisujemy.
 *
 * Wersja v2 (po audycie 4d): z tego samego mechanizmu korzysta stara lista tras w planerze
 * (copyRouteToAccount w planner.html), zamiast globalnego adaptera konta bez kontroli generacji.
 * save(routeId, options) przyjmuje opcjonalnie:
 *   expectedOwner – konto, dla którego planer pokazał listę; inne konto przy kliknięciu = 'stale';
 *   confirmFirst(item) – dotychczasowe pytanie planera, zadawane po walidacji i PRZED jakimkolwiek
 *     zapytaniem; po nim sprawdzamy generację sesji i świeżość rekordu lokalnego (inna karta);
 *   allowCopy: false – bez wariantu K2 (stara lista go nie ma): konflikt daje status 'conflict'.
 *
 * Etap 4e: sessionLibrary(o, expectedOwner) – wspólna funkcja (używa jej saver 4d oraz most
 * NTSessionRouteLibrary dla zapisu edytowanej trasy z konta w planerze). Zwraca adapter konta związany
 * z kontem i generacją sesji z chwili wywołania albo null, gdy expectedOwner nie jest bieżącym kontem.
 * Kontekst adaptera znika przy każdej zmianie konta lub generacji (także A → B → A), a adapter sprawdza
 * go przed weryfikacją konta, po niej (tuż przed INSERT/UPDATE) i po odpowiedzi.
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NTAccountRouteSave = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MESSAGES = Object.freeze({
    saved: 'Zapisano trasę na koncie.',
    already_saved: 'Ta trasa już jest na koncie.',
    copy_saved: 'Zapisano tę wersję jako nową trasę na koncie.',
    copy_exists: 'Ta wersja już jest na koncie.',
    copy_conflict: 'Na koncie jest już zmieniona kopia tej wersji trasy. Niczego nie zmieniono.',
    cancelled: 'Niczego nie zapisano.',
    missing: 'Tej trasy nie ma już w tej przeglądarce.',
    invalid: 'Zapis trasy jest uszkodzony. Niczego nie zapisano.',
    too_large: 'Trasa jest zbyt duża, aby zapisać ją na koncie. Niczego nie zapisano.',
    changed: 'Trasa zmieniła się w innej karcie. Niczego nie zapisano. Spróbuj ponownie.',
    error: 'Nie potwierdzono zapisu na koncie. Trasa w tej przeglądarce pozostała bez zmian.',
    conflict: 'Na koncie jest inna wersja tej trasy. Niczego nie zmieniono.'
  });
  const ERROR_STATUSES = Object.freeze(['missing', 'invalid', 'too_large', 'changed', 'error', 'copy_conflict', 'conflict']);
  const CONFLICT_QUESTION = 'Na koncie jest inna wersja tej trasy. Zapisać tę wersję jako nową trasę na koncie?\n\n' +
    'Trasa w tej przeglądarce i trasa na koncie pozostaną bez zmian.';

  // o: { createLibrary(getContext), context(): { db, userId }, session(): { owner, generation } }
  function sessionLibrary(o, expectedOwner) {
    if (!o || typeof o.createLibrary !== 'function' || typeof o.context !== 'function' || typeof o.session !== 'function') return null;
    const start = o.session();
    if (!start || typeof start.owner !== 'string' || !start.owner || !Number.isInteger(start.generation)) return null;
    if (expectedOwner !== start.owner) return null;
    const owner = start.owner;
    const live = () => { const s = o.session(); return !!s && s.owner === owner && s.generation === start.generation; };
    return o.createLibrary(() => {
      if (!live()) return null;
      const c = o.context();
      return c && c.userId === owner ? c : null;
    });
  }

  // o: { createLibrary(getContext), context(): { db, userId }, session(): { owner, generation },
  //      readArchive(): { items: [...] }, integrity: NTRouteIntegrity, deps: { I, R }, confirm(text) }
  function create(o) {
    if (!o || typeof o.createLibrary !== 'function' || typeof o.context !== 'function' || typeof o.session !== 'function' ||
        typeof o.readArchive !== 'function' || !o.integrity || !o.deps || typeof o.confirm !== 'function') {
      throw new Error('SAVE_DEPENDENCIES');
    }
    const T = o.integrity, inflight = new Set();

    function result(status) {
      if (status === 'stale' || status === 'busy' || status === 'not_signed_in') return { status, silent: true };
      return { status, message: MESSAGES[status], error: ERROR_STATUSES.includes(status) };
    }

    function clone(v) { return JSON.parse(JSON.stringify(v)); }

    function find(routeId) {
      const archive = o.readArchive();
      const items = archive && Array.isArray(archive.items) ? archive.items : [];
      return items.find((x) => x && x.id === routeId) || null;
    }

    async function save(routeId, options) {
      const opt = options && typeof options === 'object' ? options : {};
      if (typeof routeId !== 'string' || !routeId || routeId.length > T.LIMITS.ID) return result('invalid');
      const start = o.session();
      if (!start || typeof start.owner !== 'string' || !start.owner || !Number.isInteger(start.generation)) return result('not_signed_in');
      const owner = start.owner;
      if (opt.expectedOwner !== undefined && opt.expectedOwner !== owner) return result('stale');
      const live = () => { const s = o.session(); return !!s && s.owner === owner && s.generation === start.generation; };
      // Kontekst dla adaptera konta: znika przy każdej zmianie konta lub generacji sesji (A → B → A).
      const library = sessionLibrary(o, owner);
      if (!library) return result('stale');
      if (inflight.has(routeId)) return result('busy');

      let item;
      try { item = find(routeId); } catch (_) { return result('missing'); }
      if (!item) return result('missing');
      try { T.check(item, routeId, o.deps); } catch (_) { return result('invalid'); }
      if (!Array.isArray(item.manualGaps) || !item.data || item.data.version !== 2) return result('invalid');
      if (!T.withinSizeLimit(item)) return result('too_large');

      inflight.add(routeId);
      try {
        // 0. (v2) Pytanie starej listy planera: przed jakimkolwiek zapytaniem. Po odpowiedzi sesja i rekord muszą być te same.
        if (typeof opt.confirmFirst === 'function') {
          let ok = false;
          try { ok = !!opt.confirmFirst(clone(item)); } catch (_) { ok = false; }
          if (!live()) return result('stale');
          if (!ok) return result('cancelled');
          let fresh;
          try { fresh = find(routeId); } catch (_) { fresh = null; }
          if (!fresh || T.canonical(fresh) !== T.canonical(item)) return result('changed');
        }
        // 1. Zapis z tym samym ID (zwykły przypadek).
        try {
          const r = await library.save(owner, item);
          if (!live()) return result('stale');
          return result(r && r.status === 'already_saved' ? 'already_saved' : 'saved');
        } catch (e) {
          if (!live() || (e && e.code === 'ACCOUNT_CHANGED')) return result('stale');
          if (e && e.code === 'INVALID_ROUTE') return result('invalid');
          if (!e || e.code !== 'ROUTE_ID_CONFLICT') return result('error');
          if (opt.allowCopy === false) return result('conflict');
        }

        // 2. K2: na koncie jest inna wersja o tym samym ID. Kopia o powtarzalnym ID i treści.
        let copy;
        try { copy = await T.copyFor(item); } catch (_) { return live() ? result('error') : result('stale'); }
        if (!live()) return result('stale');
        if (copy.id.length > T.LIMITS.ID || copy.item.name.length > T.LIMITS.NAME) return result('invalid');
        if (!T.withinSizeLimit(copy.item)) return result('too_large');

        let existing = null;
        try { existing = await library.get(owner, copy.id); }
        catch (e) {
          if (!live() || (e && e.code === 'ACCOUNT_CHANGED')) return result('stale');
          if (!e || e.code !== 'ROUTE_NOT_FOUND') return result('error');
        }
        if (!live()) return result('stale');
        if (existing) return result(T.canonical(existing) === T.canonical(copy.item) ? 'copy_exists' : 'copy_conflict');

        const ok = o.confirm(CONFLICT_QUESTION);
        if (!live()) return result('stale');
        if (!ok) return result('cancelled');
        // Rekord lokalny mógł się zmienić w innej karcie w trakcie pytania: wtedy nic nie zapisujemy.
        let fresh;
        try { fresh = find(routeId); } catch (_) { fresh = null; }
        if (!fresh || T.canonical(fresh) !== T.canonical(item)) return result('changed');

        try {
          const r = await library.save(owner, copy.item);
          if (!live()) return result('stale');
          return result(r && r.status === 'already_saved' ? 'copy_exists' : 'copy_saved');
        } catch (e) {
          if (!live() || (e && e.code === 'ACCOUNT_CHANGED')) return result('stale');
          if (e && e.code === 'ROUTE_ID_CONFLICT') return result('copy_conflict');
          return result('error');
        }
      } finally {
        inflight.delete(routeId);
      }
    }

    return Object.freeze({ save, busy: (routeId) => inflight.has(routeId) });
  }

  return Object.freeze({ create, sessionLibrary, MESSAGES, CONFLICT_QUESTION });
});
