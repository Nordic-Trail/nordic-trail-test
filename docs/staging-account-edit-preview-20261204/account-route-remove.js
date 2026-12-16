/* NORDIC TRAIL — „Usuń z konta” (etap 5).
 *
 * Zasady:
 * - Usuwanie wyłącznie przez adapter konta związany z kontem i generacją sesji z chwili kliknięcia
 *   (NTSessionRouteLibrary.bind, wspólne sessionLibrary() z etapu 4e). Zmiana konta, także A → B → A,
 *   przerywa operację przed DELETE; spóźniona odpowiedź po zmianie sesji nie daje żadnego komunikatu.
 * - Usunięcie jest warunkowe: remove(owner, id, revision) z revision ze świeżego odczytu (getVersioned).
 *   Trasa zmieniona lub usunięta w międzyczasie (np. na innym urządzeniu) nie zostanie usunięta.
 * - Przed usunięciem użytkownik potwierdza operację. Treść pytania zależy od tego, czy w tej przeglądarce
 *   jest POTWIERDZONA kopia świeżo odczytanej trasy (porównanie treści, nie samego ID):
 *     'same'      – rekord lokalny o tym samym ID i identycznej treści;
 *     'copy'      – trasa z konta jest kopią K2 rekordu lokalnego (powtarzalne ID i identyczna treść);
 *     'different' – rekord lokalny o tym samym ID, ale inna wersja;
 *     'none'      – brak rekordu lokalnego albo nie da się tego sprawdzić.
 *   Gdy kopia nie jest potwierdzona ('different', 'none'), pytanie ostrzega o nieodwracalnym usunięciu.
 * - Archiwum lokalne (trasy, activeId, kopia robocza) jest wyłącznie czytane. Nic nie jest zapisywane lokalnie.
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NTAccountRouteRemove = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MESSAGES = Object.freeze({
    deleted: 'Usunięto trasę z konta.',
    cancelled: 'Niczego nie usunięto.',
    missing: 'Tej trasy nie ma już na koncie.',
    conflict: 'Trasa na koncie zmieniła się albo została już usunięta (np. na innym urządzeniu). Ta operacja niczego nie usunęła.',
    read_error: 'Nie udało się odczytać trasy z konta. Niczego nie usunięto.',
    error: 'Nie udało się potwierdzić usunięcia. Odśwież listę, aby sprawdzić stan.'
  });
  const ERROR_STATUSES = Object.freeze(['missing', 'conflict', 'read_error', 'error']);

  function question(name, local) {
    const head = 'Usunąć trasę „' + name + '” z konta?\n\n';
    if (local.kind === 'same') return head + 'Identyczna trasa jest zapisana w tej przeglądarce i pozostanie bez zmian.';
    if (local.kind === 'copy') return head + 'Ta wersja jest zapisana w tej przeglądarce jako „' + local.name + '” i pozostanie bez zmian.';
    if (local.kind === 'different') return head + 'W tej przeglądarce jest tylko inna wersja tej trasy. Wersji z konta nie będzie można odzyskać.';
    return head + 'Nie potwierdzono kopii tej trasy w tej przeglądarce. Usunięcia nie można cofnąć.';
  }

  // o: { bind(owner) -> { getVersioned, remove } | null, session(): { owner, generation },
  //      readArchive(): { items }, integrity: NTRouteIntegrity (canonical, copyFor), confirm(text) }
  function create(o) {
    if (!o || typeof o.bind !== 'function' || typeof o.session !== 'function' || typeof o.readArchive !== 'function' ||
        !o.integrity || typeof o.integrity.canonical !== 'function' || typeof o.confirm !== 'function') {
      throw new Error('REMOVE_DEPENDENCIES');
    }
    const T = o.integrity, inflight = new Set();

    function result(status) {
      if (status === 'stale' || status === 'busy' || status === 'not_signed_in') return { status, silent: true };
      return { status, message: MESSAGES[status], error: ERROR_STATUSES.includes(status) };
    }

    // Czy w tej przeglądarce jest potwierdzona kopia świeżo odczytanej trasy z konta? (Tylko odczyt archiwum.)
    async function localCopy(remote) {
      let items;
      try {
        const archive = o.readArchive();
        items = archive && Array.isArray(archive.items) ? archive.items : [];
      } catch (_) { return { kind: 'none' }; }
      const target = T.canonical(remote);
      const sameId = items.find((x) => x && x.id === remote.id);
      if (sameId && T.canonical(sameId) === target) return { kind: 'same' };
      // Kopia K2: ID z prefiksem kopii; sprawdzamy powtarzalne ID i identyczną treść, nigdy samą geometrię.
      if (typeof T.copyFor === 'function' && typeof remote.id === 'string' && remote.id.indexOf(T.COPY_PREFIX || 'c-') === 0) {
        for (const local of items) {
          if (!local || typeof local !== 'object' || typeof local.id !== 'string' || typeof local.name !== 'string') continue;
          let copy;
          try { copy = await T.copyFor(local); } catch (_) { continue; }
          if (copy.id === remote.id && T.canonical(copy.item) === target) return { kind: 'copy', name: local.name };
        }
      }
      return sameId ? { kind: 'different' } : { kind: 'none' };
    }

    async function remove(routeId, preview = null) {
      if (typeof routeId !== 'string' || !routeId || routeId.length > 100) return result('missing');
      const start = o.session();
      if (!start || typeof start.owner !== 'string' || !start.owner || !Number.isInteger(start.generation)) return result('not_signed_in');
      const owner = start.owner;
      const live = () => { const s = o.session(); return !!s && s.owner === owner && s.generation === start.generation; };
      const library = o.bind(owner);
      if (!library || typeof library.getVersioned !== 'function' || typeof library.remove !== 'function') return result('stale');
      if (inflight.has(routeId)) return result('busy');
      inflight.add(routeId);
      try {
        // 1. Świeży odczyt: aktualna treść (nazwa w pytaniu) i revision do warunkowego usunięcia.
        let saved;
        try { saved = await library.getVersioned(owner, routeId); }
        catch (e) {
          if (!live() || (e && e.code === 'ACCOUNT_CHANGED')) return result('stale');
          return result(e && e.code === 'ROUTE_NOT_FOUND' ? 'missing' : 'read_error');
        }
        if (!live()) return result('stale');
        if (!saved || !saved.item || typeof saved.revision !== 'string') return result('read_error');

        // 2. Kopia lokalna (porównanie treści) i potwierdzenie użytkownika.
        const local = await localCopy(saved.item);
        if (!live()) return result('stale');
        if (preview && (!preview.valid() || saved.revision !== preview.revision)) return result('conflict');
        const prompt = question(saved.item.name, local);
        const ok = preview ? await preview.ask(prompt) : o.confirm(prompt);
        if (preview && !preview.valid()) return result('stale');
        if (!live()) return result('stale');
        if (!ok) return result('cancelled');

        // 3. Usunięcie warunkowe z revision z odczytu.
        try {
          await library.remove(owner, routeId, saved.revision);
          if (!live()) return result('stale');
          return result('deleted');
        } catch (e) {
          if (!live() || (e && e.code === 'ACCOUNT_CHANGED')) return result('stale');
          if (e && e.code === 'ROUTE_VERSION_CONFLICT') return result('conflict');
          return result('error');
        }
      } finally {
        inflight.delete(routeId);
      }
    }

    return Object.freeze({ remove, busy: (routeId) => inflight.has(routeId) });
  }

  return Object.freeze({ create, question, MESSAGES });
});
