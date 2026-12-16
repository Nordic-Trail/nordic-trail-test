/* NORDIC TRAIL — panel „Moje trasy” (B4.3) w aplikacji UI22 (etap 4b).
 *
 * Moduł tylko wyświetla dane. Nie zapisuje, nie usuwa i nie przenosi tras.
 * - Dane: NTLibraryData.load() (etap 4a). Trasy z konta i z tej przeglądarki są w osobnych
 *   sekcjach „Na koncie” i „Na tym urządzeniu”. Trasy lokalne nie mają właściciela.
 * - Panel otwiera się tylko dla zalogowanego konta; bez konta pokazuje się okno logowania.
 * - Każde otwarcie panelu pobiera dane od nowa (uwzględnia zmiany zrobione w planerze).
 * - Sesja: session() zwraca { owner, generation }. Aplikacja zwiększa generację przy każdej zmianie
 *   konta (także A → B → A) i wywołuje sessionChanged(). Panel natychmiast czyści dane, a spóźniona
 *   odpowiedź (lista, komunikat o nieczytelnych zapisach, czas synchronizacji) nie zmienia interfejsu.
 * - Tło aplikacji jest nieaktywne (inert) i nieprzewijane, dopóki panel jest otwarty. Po zamknięciu
 *   wracają dokładnie poprzednie ustawienia oraz fokus na przycisku, który otworzył panel.
 * - Mapa pod panelem pozostaje czytelna: tło przyciemnione bardzo lekko.
 * - Etap 4c: kliknięcie trasy otwiera ją bezpośrednio w planerze, w trybie podglądu. Przekazujemy tylko
 *   źródło, ID trasy i (dla konta) właściciela; treść i revision planer pobiera świeżo w chwili otwarcia.
 *   Gdy aplikacja nie udostępnia otwierania trasy, otwiera się dotychczasowa lista tras w planerze.
 * - Etap 4d: „Zapisz na koncie” na kartach sekcji „Na tym urządzeniu” (tylko zalogowane konto, tylko gdy
 *   aplikacja podała saveRouteToAccount). Trasa już zapisana na koncie (to samo ID i treść albo kopia K2)
 *   ma zamiast przycisku napis „Zapisana na koncie”. Zapis wykonuje aplikacja (account-route-save.js);
 *   wynik jest pokazywany tylko wtedy, gdy konto i generacja sesji są te same co w chwili kliknięcia.
 * - Etap 5: „Usuń z konta” na kartach sekcji „Na koncie” (tylko zalogowane konto, tylko gdy aplikacja podała
 *   removeRouteFromAccount). Usuwanie wykonuje aplikacja (account-route-remove.js): bind(), revision ze świeżego
 *   odczytu, potwierdzenie. Wynik – jak przy zapisie – tylko w tej samej sesji; potem lista jest odświeżana.
 */
(function (root) {
  'use strict';

  const SECTIONS = Object.freeze([
    Object.freeze({ id: 'account', title: 'Na koncie', empty: 'Brak tras na koncie.' }),
    Object.freeze({ id: 'device', title: 'Na tym urządzeniu', empty: 'Brak tras w tej przeglądarce.' })
  ]);

  // Ostrzeżenie o wpisach archiwum lokalnego, których nie da się pokazać. Archiwum nie jest zmieniane.
  function invalidNotice(count) {
    if (!Number.isInteger(count) || count < 1) return null;
    return 'Nie da się odczytać ' + (count === 1 ? '1 zapisu' : count + ' zapisów') +
      ' w tej przeglądarce. Niczego nie usunięto.';
  }

  function create(o) {
    const Data = root.NTLibraryData, Panel = root.LibraryPanel;
    const Trip = root.NordicIntegratedTrip, Routing = root.NordicRoutingCore;
    if (!Data || !Panel || !Trip || !Routing || !o || !o.layer || !o.opener || typeof o.session !== 'function') {
      throw new Error('LIBRARY_DEPENDENCIES');
    }
    const Integrity = root.NTRouteIntegrity;
    const data = Data.createLibraryData({ unpack: Trip.unpack, displaySegments: Routing.displaySegments,
      copyFor: Integrity && typeof Integrity.copyFor === 'function' ? Integrity.copyFor : undefined });
    const canSave = typeof o.saveRouteToAccount === 'function';
    const canRemove = typeof o.removeRouteFromAccount === 'function';
    const layer = o.layer, doc = layer.ownerDocument, body = doc.body;
    const backdrop = doc.createElement('div');
    backdrop.className = 'nt-library-backdrop';
    backdrop.setAttribute('aria-hidden', 'true');
    const mount = doc.createElement('div');
    mount.className = 'nt-library-mount';
    layer.replaceChildren(backdrop, mount);
    layer.hidden = true;

    let inerted = [], oldOverflow = '';

    const panel = new Panel({
      mount,
      title: 'Moje trasy',
      mapTone: 'light',
      showFilters: false,
      showBadges: false,
      sections: SECTIONS, compactAccount: true,
      loaders: { routes: loadRoutes },
      routeAction: canSave || canRemove ? {
        label: (item) => item && item.section === 'account' ? 'Usuń z konta' : 'Zapisz na koncie',
        busyLabel: (item) => item && item.section === 'account' ? 'Usuwanie…' : 'Zapisywanie…',
        doneLabel: 'Zapisana na koncie',
        state(item) {
          const s = o.session();
          if (!item || !s || !s.owner) return null;
          if (item.section === 'account') return canRemove ? 'action' : null;
          if (item.section !== 'device' || !canSave) return null;
          return item.accountCopy === 'same' || item.accountCopy === 'copy' ? 'done' : 'action';
        },
        async run(item) {
          const start = o.session();
          const account = !!item && item.section === 'account';
          if (!item || (!account && item.section !== 'device') || !start || !start.owner) return { silent: true };
          if (account ? !canRemove : !canSave) return { silent: true };
          let res;
          try { res = await (account ? o.removeRouteFromAccount(item.routeId) : o.saveRouteToAccount(item.routeId)); } catch (_) { res = null; }
          const now = o.session();
          // Zmiana konta (także A → B → A) w trakcie zapisu: bez komunikatu i bez odświeżania.
          if (!now || now.owner !== start.owner || now.generation !== start.generation) return { silent: true };
          if (!res || typeof res !== 'object') {
            return account ? { message: 'Nie udało się potwierdzić usunięcia. Odśwież listę, aby sprawdzić stan.', error: true, refresh: true }
              : { message: 'Nie potwierdzono zapisu na koncie. Trasa w tej przeglądarce pozostała bez zmian.', error: true };
          }
          if (res.silent) return { silent: true };
          // Usuwanie: lista jest odświeżana po każdym wyniku (także konflikt, brak trasy, błąd), aby pokazać stan konta.
          return { message: res.message, error: !!res.error, refresh: account ? res.status !== 'cancelled' : (!res.error || res.status === 'copy_conflict') };
        }
      } : undefined,
      onOpenRoute(item) {
        const account = !!item && item.source === 'account';
        const s = o.session();
        panel.close();
        if (!item || typeof item.routeId !== 'string' || !item.routeId || !s || !s.owner) return;
        if (typeof o.openPlannerRoute === 'function') {
          o.openPlannerRoute({ source: account ? 'account' : 'device', routeId: item.routeId, owner: account ? s.owner : null });
        } else if (typeof o.openPlannerLibrary === 'function') {
          o.openPlannerLibrary(account ? 'account' : 'local');
        }
      },
      onPlan() {
        panel.close();
        if (typeof o.openPlanner === 'function') o.openPlanner();
      },
      onClose: restoreBackground
    });

    async function loadRoutes() {
      const panelGeneration = panel.generation;
      const start = o.session();
      const result = await data.load({
        library: typeof o.library === 'function' ? o.library() : null,
        session: o.session,
        storage: typeof o.storage === 'function' ? o.storage() : null
      });
      const now = o.session();
      // Adapter odrzuca już odpowiedź po zmianie konta; tu dodatkowo pilnujemy generacji panelu.
      if (panel.generation !== panelGeneration || !now || now.generation !== start.generation || now.owner !== result.owner) {
        const e = new Error('ACCOUNT_CHANGED'); e.code = 'ACCOUNT_CHANGED'; throw e;
      }
      const items = result.account.map((it) => Object.assign({}, it, { section: 'account' }))
        .concat(result.device.map((it) => Object.assign({}, it, { section: 'device' })));
      const notices = {};
      const warning = invalidNotice(result.deviceInvalid);
      if (result.deviceError) notices.device = 'Nie można odczytać tras w tej przeglądarce. Niczego nie usunięto.';
      else if (warning) notices.device = warning;
      // Czas synchronizacji ustawia panel dopiero po zatwierdzeniu tej odpowiedzi (numer zapytania i generacja).
      return { items, notices, syncedAt: Date.now() };
    }

    function hideBackground() {
      inerted = [];
      for (const node of [...body.children]) {
        if (node === layer || node.tagName === 'SCRIPT' || node.tagName === 'STYLE' || node.inert) continue;
        node.inert = true;
        inerted.push(node);
      }
      oldOverflow = body.style.overflow;
      body.style.overflow = 'hidden';
    }

    // Wywoływane przez panel przy zamknięciu, zanim fokus wróci na przycisk otwierający.
    function restoreBackground() {
      for (const node of inerted) node.inert = false;
      inerted = [];
      body.style.overflow = oldOverflow;
      oldOverflow = '';
      layer.hidden = true;
      if (o.opener) o.opener.setAttribute('aria-expanded', 'false');
    }

    function open() {
      const s = o.session();
      if (!s || !s.owner) {
        if (typeof o.requestLogin === 'function') o.requestLogin();
        return false;
      }
      if (!layer.hidden) return true;
      layer.hidden = false;
      panel.setUser({ name: typeof o.initial === 'function' ? o.initial() : '', syncedAt: null });
      panel.refresh();      // zawsze świeże dane przy otwarciu (zmiany z planera)
      panel.open();         // zapamiętuje przycisk otwierający jako miejsce powrotu fokusu
      hideBackground();
      o.opener.setAttribute('aria-expanded', 'true');
      return true;
    }

    function close() { panel.close(); }

    // Wywoływane przez aplikację po każdej zmianie konta (po zwiększeniu generacji sesji).
    function sessionChanged() {
      panel.clear();
      const s = o.session();
      if (!s || !s.owner) { panel.close(); return; }
      if (!layer.hidden) {
        panel.setUser({ name: typeof o.initial === 'function' ? o.initial() : '', syncedAt: null });
        panel.refresh();
      }
    }

    backdrop.addEventListener('click', close);
    o.opener.setAttribute('aria-expanded', 'false');

    return Object.freeze({ open, close, sessionChanged, isOpen: () => !layer.hidden, panel });
  }

  root.NTLibraryIntegration = Object.freeze({ create, SECTIONS, invalidNotice });
})(typeof globalThis !== 'undefined' ? globalThis : this);
