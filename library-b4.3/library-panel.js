// library-panel.js (B4.3): panel biblioteki (Trasy | Punkty | Społeczność), czysty JS, bez zależności.
// Styl: library-panel.css. Kontener (mount) musi mieć position: relative.
//
// Użycie:
//   const panel = new LibraryPanel({
//     mount: document.getElementById('app'),
//     user: { name: 'Nordic', syncedAt: Date.now() },   // syncedAt opcjonalne
//     title: 'Moja biblioteka',                         // opcjonalne
//     syncLabel: 'Podgląd · offline',                   // opcjonalne; nadpisuje tekst z syncedAt
//     mapTone: 'dark',                                  // 'dark' (domyślnie) | 'light'
//     loaders: {
//       routes:    async () => [...],  // wszystkie trasy, urządzenie + konto, scalone w jedną listę
//       points:    async () => [...],
//       community: async () => [...],
//     },
//     onOpenRoute: (item) => {},
//     onPlan:      () => {},
//     onImportGpx: () => {},
//     onClose:     () => {},
//   });
//   panel.open();
//   panel.setMapTone('light');   // wywołuj przy każdej zmianie stylu mapy
//
// Element: { id, name, distanceKm, ascentM, days, where: 'device' | 'cloud' | 'both', path?: [[x,y],...] }
// path: punkty 0..64 do miniatury. Bez path karta ma samo tło.
// Uwaga: etykieta "Pobierz" przy trasach z chmury jest tylko tekstem, akcja pobierania nie jest podłączona.
//
// Etap 3 (bezpieczeństwo i stabilność):
// - zakładka bez loadera jest ukryta (Trasy zawsze widoczne), bez fałszywego pustego stanu;
// - spóźnione odpowiedzi loadera (po zmianie zakładki, odświeżeniu lub clear()) są ignorowane;
// - błąd jest osobny dla każdej zakładki i nie zapisuje się jako pusta lista;
// - panel.clear() natychmiast czyści dane, np. po wylogowaniu lub zmianie konta;
// - fokus zostaje na tym samym przycisku po przerysowaniu; strzałki przełączają zakładki.
//
// Etap 3, wersja v2 (po kontroli w Chromium):
// - clear() NIE uruchamia loadera. Dane wracają dopiero po świadomym wywołaniu refresh()
//   w kontekście aktualnego konta (do tego czasu open() i zmiana zakładki też nic nie pobierają);
// - strzałki ← → (oraz Home/End) przenoszą fokus na nową aktywną zakładkę;
// - fokus przycisku karty trasy jest odtwarzany po stabilnym ID; gdy trasy już nie ma,
//   trafia na sąsiednią kartę, aktywną zakładkę albo sam panel, nigdy na mapę ani document.body;
// - loader musi zwrócić tablicę: [] to brak tras, a null, undefined i inne wartości to błąd danych.
//
// Etap 3, wersja v3:
// - clear() usuwa też dane użytkownika z nagłówka (inicjał, informacja o synchronizacji);
//   nowe dane ustawia panel.setUser({ name, syncedAt }) po potwierdzeniu nowego konta;
// - każdy element z loadera musi być obiektem z niepustym id (tekst lub liczba) i nazwą (tekst);
//   niepoprawny element (np. null) daje kontrolowany komunikat błędu, nie błąd JavaScript;
// - focus trap: gdy fokus jest poza otwartym panelem, Tab i Shift+Tab wracają do panelu.
//
// Etap 4b (integracja z aplikacją; nowe opcje są opcjonalne, domyślnie panel działa jak wcześniej):
// - showFilters: false ukrywa filtry Wszystkie/Offline/W chmurze (kod filtrów zostaje);
// - showBadges: false ukrywa plakietki miejsca zapisu na kartach (kod plakietek zostaje);
// - sections: [{ id, title, empty }] dzieli listę tras na sekcje z nagłówkami; każdy element
//   musi wtedy mieć pole section z jednym z tych id (inaczej to błąd danych, nie ciche pominięcie);
//   wyszukiwarka działa we wszystkich sekcjach naraz;
// - loader może zwrócić { items: [...], notices: { idSekcji: 'tekst' } }; komunikaty sekcji
//   przechodzą tę samą kontrolę numeru zapytania i generacji co lista, więc spóźniona
//   odpowiedź nie zmieni interfejsu;
// - przycisk Importuj GPX jest ukryty, gdy nie podano onImportGpx;
// - klawiatura jest obsługiwana w fazie przechwytywania (capture): Escape zamyka tylko panel
//   i nie dociera do innych elementów aplikacji;
// - close() na zamkniętym panelu nic nie robi (onClose nie wykonuje się drugi raz).
// - user.syncedAt === null: nagłówek nie pokazuje jeszcze informacji o synchronizacji
//   (zamiast mylącego „Tryb offline” podczas pierwszego pobierania).
//
// Etap 4b, wersja v2:
// - pasek zakładek jest ukryty, gdy dostępna jest tylko jedna zakładka; przy dwóch i więcej
//   pojawia się automatycznie (lista ma wtedy etykietę z nazwy zakładki);
// - loader może zwrócić także syncedAt (czas pobrania). Panel ustawia go dopiero przy zatwierdzeniu
//   odpowiedzi, po tej samej kontroli numeru zapytania i generacji co lista, więc spóźniona odpowiedź
//   starszego zapytania (także w tej samej sesji) nie cofnie czasu synchronizacji.
//
// Etap 4d (opcja opcjonalna; bez niej panel działa jak wcześniej):
// - routeAction: { label, busyLabel, doneLabel, state(item) => 'action' | 'done' | null, run(item) => Promise }
//   dodaje na karcie trasy jeden przycisk akcji (np. „Zapisz na koncie”) albo tekst stanu (doneLabel).
//   run() zwraca { message?, error?, refresh?, silent? }. W trakcie akcji przycisk jest zablokowany
//   (drugie kliknięcie nic nie robi). Komunikat pojawia się pod nagłówkiem sekcji karty (role=status,
//   przy błędzie role=alert). Odpowiedź po clear() (zmiana konta) jest ignorowana. Fokus wraca na przycisk
//   akcji, a gdy go już nie ma (np. trasa jest już zapisana), na przycisk otwarcia tej samej karty.
//
// Etap 5: label i busyLabel mogą być też funkcją karty: (item) => tekst (np. inna akcja w każdej sekcji).
//   Gdy karta znika po akcji (np. usunięta trasa), fokus trafia na sąsiednią kartę, zakładkę albo panel.

(function () {
  'use strict';

  const TABS = [
    { id: 'routes', label: 'Trasy', search: 'Szukaj tras', empty: ['Zaplanuj pierwszą trasę', 'Trasy z urządzenia i z konta pojawią się tutaj.'] },
    { id: 'points', label: 'Punkty', search: 'Szukaj punktów', empty: ['Brak punktów', 'Tu pojawią się Twoje zapisane punkty.'] },
    { id: 'community', label: 'Społeczność', search: 'Szukaj w społeczności', empty: ['Brak punktów w okolicy', 'Przesuń mapę lub zmień filtr.'] }
  ];
  const FILTERS = [
    { id: 'all', label: 'Wszystkie' },
    { id: 'device', label: 'Offline' },
    { id: 'cloud', label: 'W chmurze' }
  ];
  const BADGE = {
    device: 'Offline na urządzeniu',
    cloud: 'W chmurze · Pobierz',
    both: 'Offline i w chmurze'
  };
  const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

  function el(tag, props, children) {
    const node = document.createElement(tag);
    Object.entries(props || {}).forEach(([k, v]) => {
      if (v === undefined || v === null) return;
      if (k === 'class') node.className = v;
      else if (k === 'focusKey') node.dataset.lpFocus = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    });
    (children || []).forEach((c) => node.append(c));
    return node;
  }

  // Element listy musi mieć niepuste id (tekst lub liczba) i nazwę (tekst). Pozostałe pola są opcjonalne.
  function validItem(it) {
    if (!it || typeof it !== 'object' || Array.isArray(it)) return false;
    const idOk = (typeof it.id === 'string' && it.id.length > 0) || (typeof it.id === 'number' && Number.isFinite(it.id));
    return idOk && typeof it.name === 'string';
  }

  // Miniatura rysuje się tylko z poprawnych punktów [x, y]; uszkodzona geometria daje samo tło.
  function validPath(path) {
    return Array.isArray(path) && path.length > 1 &&
      path.every((p) => Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  }

  function thumb(path) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 64 64');
    svg.setAttribute('class', 'lp__thumb');
    svg.setAttribute('aria-hidden', 'true');
    if (validPath(path)) {
      const line = document.createElementNS(NS, 'polyline');
      line.setAttribute('points', path.map((p) => p.join(',')).join(' '));
      line.setAttribute('fill', 'none');
      line.setAttribute('stroke', '#9fe1cb');
      line.setAttribute('stroke-width', '2.5');
      line.setAttribute('stroke-linejoin', 'round');
      svg.append(line);
    }
    return svg;
  }

  // Komunikaty sekcji: brak (undefined) albo obiekt { idSekcji: niepusty tekst }.
  function validNotices(n, sectionIds) {
    if (n === undefined) return true;
    if (!n || typeof n !== 'object' || Array.isArray(n)) return false;
    return Object.keys(n).every((k) => sectionIds.includes(k) && typeof n[k] === 'string' && n[k].trim().length > 0);
  }

  function ago(ts) {
    if (!ts) return 'Tryb offline';
    const m = Math.round((Date.now() - ts) / 60000);
    if (m < 1) return 'Zsynchronizowano przed chwilą';
    if (m < 60) return 'Zsynchronizowano ' + m + ' min temu';
    return 'Zsynchronizowano ' + Math.round(m / 60) + ' godz. temu';
  }

  class LibraryPanel {
    constructor(opts) {
      this.o = opts || {};
      this.o.user = this.o.user || {};
      this.o.loaders = this.o.loaders || {};
      this.showFilters = this.o.showFilters !== false;
      this.showBadges = this.o.showBadges !== false;
      this.sections = Array.isArray(this.o.sections) && this.o.sections.length ? this.o.sections.map((x) => ({
        id: String(x.id), title: String(x.title || ''), empty: String(x.empty || '')
      })) : null;
      this.state = { tab: 'routes', filter: 'all', query: '', data: {}, notices: {}, loading: {}, errors: {} };
      this.requests = {};   // numer ostatniego zapytania dla każdej zakładki
      this.generation = 0;  // zwiększany przez clear(); unieważnia wszystkie trwające zapytania
      this.awaitingRefresh = false; // po clear(): nic nie pobieramy, dopóki nie zostanie wywołane refresh()
      const ra = this.o.routeAction;
      this.routeAction = ra && typeof ra === 'object' && typeof ra.run === 'function' && typeof ra.state === 'function' ? ra : null;
      this.actionBusy = new Set(); // ID kart, na których trwa akcja
      this.actionNotice = null;    // { section, text, error } – wynik ostatniej akcji
      this.root = el('section', {
        class: 'lp', hidden: '', role: 'dialog', 'aria-modal': 'true', 'aria-label': this.o.title || 'Moja biblioteka'
      });
      this.root.tabIndex = -1;
      this.root.dataset.map = this.o.mapTone === 'light' ? 'light' : 'dark';
      this.onKey = (e) => this.handleKey(e);
      this.o.mount.append(this.root);
      this.render();
    }

    // Ton mapy pod panelem: 'light' (tint 66%) lub 'dark' (tint 58%).
    setMapTone(tone) {
      this.root.dataset.map = tone === 'light' ? 'light' : 'dark';
    }

    setSyncedAt(ts) {
      this.o.user.syncedAt = ts;
      this.render();
    }

    // Ustawia dane użytkownika w nagłówku (np. po potwierdzeniu nowego konta, po clear()).
    setUser(user) {
      this.o.user = Object.assign({}, user || {});
      this.userCleared = false;
      this.render();
    }

    // Zakładki, które mają podłączone dane. Trasy są zawsze widoczne.
    tabs() {
      return TABS.filter((t) => t.id === 'routes' || typeof this.o.loaders[t.id] === 'function');
    }

    // Wymusza ponowne pobranie danych aktywnej (lub podanej) zakładki.
    // Po clear() to jedyny sposób, aby panel znowu pobrał dane.
    refresh(tab) {
      const t = tab || this.state.tab;
      this.awaitingRefresh = false;
      delete this.state.data[t];
      return this.load(t, true);
    }

    // Natychmiast usuwa wszystkie dane z panelu (np. po wylogowaniu lub zmianie konta)
    // i unieważnia trwające zapytania. NIE uruchamia loadera: dane pobierze dopiero refresh(),
    // wywołane przez aplikację w kontekście aktualnego konta.
    clear() {
      this.generation++;
      this.awaitingRefresh = true;
      const s = this.state;
      s.data = {}; s.notices = {}; s.loading = {}; s.errors = {}; s.query = ''; s.filter = 'all';
      this.actionBusy = new Set();
      this.actionNotice = null;
      // Dane poprzedniego użytkownika z nagłówka: inicjał i informacja o synchronizacji.
      this.o.user = {};
      this.o.syncLabel = undefined;
      this.userCleared = true;
      if (!this.tabs().some((t) => t.id === s.tab)) s.tab = 'routes';
      this.render();
    }

    handleKey(e) {
      if (this.root.hidden) return;
      if (e.key === 'Escape') {
        if (e.isComposing) return;
        // Escape zamyka tylko panel: nie przekazujemy go dalej do innych okien aplikacji.
        e.preventDefault();
        if (e.stopPropagation) e.stopPropagation();
        if (e.stopImmediatePropagation) e.stopImmediatePropagation();
        this.close();
        return;
      }
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) && e.target && e.target.getAttribute &&
          e.target.getAttribute('role') === 'tab') {
        const list = this.tabs(), i = Math.max(0, list.findIndex((t) => t.id === this.state.tab));
        let next;
        if (e.key === 'Home') next = list[0];
        else if (e.key === 'End') next = list[list.length - 1];
        else next = list[(i + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length];
        e.preventDefault();
        if (next && next.id !== this.state.tab) this.setTab(next.id);
        this.focusKey('tab-' + this.state.tab);
        return;
      }
      if (e.key !== 'Tab') return;
      const f = [...this.root.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null);
      if (!f.length) { e.preventDefault(); this.root.focus({ preventScroll: true }); return; }
      const first = f[0], last = f[f.length - 1], a = document.activeElement;
      // Fokus poza otwartym panelem (np. po kliknięciu w tło): Tab wraca do panelu, nie do kontrolek tła.
      if (!a || !this.root.contains(a)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus({ preventScroll: true });
        return;
      }
      if (e.shiftKey && (a === first || a === this.root)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
    }

    async open() {
      if (this.root.hidden) this.returnFocus = document.activeElement;
      this.root.hidden = false;
      this.root.focus({ preventScroll: true });
      this.root.classList.add('is-opening');
      requestAnimationFrame(() => this.root.classList.remove('is-opening'));
      document.addEventListener('keydown', this.onKey, true);
      if (!this.awaitingRefresh) await this.load(this.state.tab);
    }

    close() {
      if (this.root.hidden) return;
      this.root.hidden = true;
      this.actionNotice = null;
      document.removeEventListener('keydown', this.onKey, true);
      if (this.o.onClose) this.o.onClose();
      const r = this.returnFocus;
      if (r && r !== document.body && r.isConnected) r.focus({ preventScroll: true });
    }

    async load(tab, force) {
      const s = this.state;
      if (!force && (s.data[tab] || s.loading[tab])) return;
      const loader = this.o.loaders[tab];
      const request = (this.requests[tab] || 0) + 1, generation = this.generation;
      this.requests[tab] = request;
      delete s.errors[tab];
      s.loading[tab] = true;
      this.render();
      let result, notices, syncedAt, error = null;
      try {
        result = loader ? await loader() : [];
        // Postać rozszerzona: { items: [...], notices: { idSekcji: 'tekst' } }.
        if (result && typeof result === 'object' && !Array.isArray(result) && Object.prototype.hasOwnProperty.call(result, 'items')) {
          notices = result.notices;
          syncedAt = result.syncedAt;
          result = result.items;
          if (syncedAt !== undefined && !(typeof syncedAt === 'number' && Number.isFinite(syncedAt))) throw new Error('Niepoprawny czas synchronizacji.');
          const ids = tab === 'routes' && this.sections ? this.sections.map((x) => x.id) : [];
          if (!validNotices(notices, ids)) throw new Error('Niepoprawne komunikaty sekcji.');
        }
        // [] oznacza brak elementów; null, undefined i inne wartości to błąd danych.
        if (!Array.isArray(result)) throw new Error('Loader musi zwrócić tablicę.');
        if (!result.every(validItem)) throw new Error('Niepoprawny element listy (wymagane id i name).');
        if (tab === 'routes' && this.sections && !result.every((it) => this.sections.some((x) => x.id === it.section))) {
          throw new Error('Element listy bez poprawnej sekcji.');
        }
      } catch (err) {
        error = err;
      }
      // Odpowiedź spóźniona: w międzyczasie było nowsze zapytanie albo clear(). Nic nie zmieniamy.
      if (request !== this.requests[tab] || generation !== this.generation) return;
      s.loading[tab] = false;
      if (error) {
        console.error('Błąd ładowania:', tab, error);
        delete s.data[tab];  // nie zapisujemy pustej listy, ponowne wejście spróbuje jeszcze raz
        delete s.notices[tab];
        s.errors[tab] = 'Nie udało się pobrać danych. Spróbuj ponownie.';
      } else {
        s.data[tab] = result;
        s.notices[tab] = Object.assign({}, notices || {});
        if (syncedAt !== undefined) this.o.user.syncedAt = syncedAt;
      }
      this.render();
    }

    setTab(id) {
      if (!this.tabs().some((t) => t.id === id)) return;
      this.state.tab = id;
      this.state.filter = 'all';
      this.state.query = '';
      this.render();
      if (!this.state.errors[id] && !this.awaitingRefresh) this.load(id);
    }

    // Ustawia fokus na elemencie panelu o podanym kluczu (data-lp-focus). Zwraca true, gdy się udało.
    focusKey(key) {
      const target = [...this.root.querySelectorAll('[data-lp-focus]')].find((n) => n.dataset.lpFocus === key);
      if (!target) return false;
      target.focus({ preventScroll: true });
      return true;
    }

    focusKeyExists(key) {
      return [...this.root.querySelectorAll('[data-lp-focus]')].some((n) => n.dataset.lpFocus === key);
    }

    // Akcja na karcie (etap 4d). Jedna naraz na kartę; odpowiedź po clear() jest ignorowana.
    async runAction(it) {
      const ra = this.routeAction, id = String(it.id);
      if (!ra || this.actionBusy.has(id)) return;
      const generation = this.generation;
      this.actionBusy.add(id);
      this.actionNotice = null;
      this.renderList();
      let res, failed = false;
      try { res = await ra.run(it); } catch (_) { failed = true; }
      if (generation !== this.generation) return; // zmiana konta w trakcie: nic nie pokazujemy
      this.actionBusy.delete(id);
      if (failed) res = { message: 'Nie udało się wykonać akcji. Spróbuj ponownie.', error: true };
      res = res && typeof res === 'object' ? res : {};
      if (!res.silent && typeof res.message === 'string' && res.message.trim() && !this.root.hidden) {
        this.actionNotice = { section: it.section, text: res.message, error: !!res.error };
      }
      if (res.refresh && !this.root.hidden) await this.refresh('routes');
      else this.renderList();
    }

    // Zapamiętuje, który element panelu ma fokus, zanim lista zostanie przerysowana.
    focusSnapshot() {
      const active = document.activeElement;
      // Karta zniknęła na czas ładowania, a fokus czeka na elemencie zastępczym: wracamy do niej po ID.
      const pending = this.pendingFocus;
      this.pendingFocus = null;
      if (pending && active === pending.fallback && this.root.contains(active)) return pending.snap;
      // Fokus na samym panelu (np. zaraz po otwarciu) lub poza panelem: nic nie przenosimy.
      if (!active || active === this.root || !this.root.contains(active) || !active.dataset) {
        return { inside: false, key: null, index: -1 };
      }
      const key = active.dataset.lpFocus || null;
      const cards = [...this.root.querySelectorAll('[data-lp-focus]')].filter((n) => n.dataset.lpFocus.indexOf('open-') === 0);
      let index = cards.indexOf(active);
      // Fokus na przycisku akcji: pozycja jego karty (gdy karta zniknie, np. po usunięciu, fokus trafi na sąsiednią).
      if (index < 0 && key && key.indexOf('action-') === 0) index = cards.findIndex((n) => n.dataset.lpFocus === 'open-' + key.slice(7));
      return { inside: true, key, index };
    }

    // Odtwarza fokus po przerysowaniu. Gdy elementu już nie ma, wybiera logiczny zamiennik w panelu:
    // sąsiednią kartę, potem aktywną zakładkę, a na końcu sam panel. Nigdy mapy ani document.body.
    // (Wyszukiwarki celowo nie wybieramy: na telefonie otwierałaby klawiaturę.)
    restoreFocus(snap) {
      if (!snap || !snap.inside) return;
      // Przycisku akcji już nie ma (np. trasa została zapisana): fokus na przycisk otwarcia tej samej karty.
      if (snap.key && snap.key.indexOf('action-') === 0 && !this.focusKeyExists(snap.key) && !this.state.loading[this.state.tab] &&
          this.focusKey('open-' + snap.key.slice(7))) return;
      if (snap.key && this.focusKey(snap.key)) {
        const active = document.activeElement;
        if (snap.key === 'search' && active && active.setSelectionRange) {
          try { active.setSelectionRange(this.state.query.length, this.state.query.length); } catch (_) {}
        }
        return;
      }
      const cards = [...this.root.querySelectorAll('[data-lp-focus]')].filter((n) => n.dataset.lpFocus.indexOf('open-') === 0);
      // Lista jest w trakcie ładowania: zapamiętaj kartę, aby po wczytaniu wrócić do niej po stabilnym ID.
      const remember = snap.key && (snap.key.indexOf('open-') === 0 || snap.key.indexOf('action-') === 0) && this.state.loading[this.state.tab];
      const finish = () => { if (remember) this.pendingFocus = { snap, fallback: document.activeElement }; };
      if (snap.index >= 0 && cards.length) {
        cards[Math.min(snap.index, cards.length - 1)].focus({ preventScroll: true });
        return;
      }
      if (!this.focusKey('tab-' + this.state.tab)) this.root.focus({ preventScroll: true });
      finish();
    }

    visibleItems() {
      const { tab, filter, query, data } = this.state;
      const q = query.trim().toLowerCase();
      return (data[tab] || []).filter((it) => {
        if (tab === 'routes' && this.showFilters && filter !== 'all' && it.where !== filter && it.where !== 'both') return false;
        return !q || String(it.name || '').toLowerCase().includes(q);
      });
    }

    render() {
      const s = this.state;
      const tab = TABS.find((t) => t.id === s.tab);
      const all = s.data[s.tab] || [];
      const snap = this.focusSnapshot();
      const name = (typeof this.o.user.name === 'string' && this.o.user.name.trim()) || '?';
      // syncedAt: null oznacza „jeszcze nie zsynchronizowano” (np. trwa pierwsze pobranie): bez tekstu.
      const syncText = this.userCleared || (!this.o.syncLabel && this.o.user.syncedAt === null) ? '' : (this.o.syncLabel || ago(this.o.user.syncedAt));

      const head = el('header', { class: 'lp__head' }, [
        el('div', { class: 'lp__avatar', text: name[0].toUpperCase(), 'aria-hidden': 'true' }),
        el('div', { class: 'lp__who' }, [
          el('p', { class: 'lp__title', text: this.o.title || 'Moja biblioteka' }),
          el('p', { class: 'lp__sync', text: syncText })
        ]),
        el('button', { class: 'lp__close', 'aria-label': 'Zamknij', text: '✕', focusKey: 'close', onclick: () => this.close() })
      ]);

      const available = this.tabs();
      const tabs = available.length < 2 ? null : el('div', { class: 'lp__tabs', role: 'tablist' }, available.map((t) =>
        el('button', {
          class: 'lp__tab', role: 'tab', id: 'lp-tab-' + t.id, focusKey: 'tab-' + t.id,
          'aria-selected': String(t.id === s.tab), 'aria-controls': 'lp-list',
          tabindex: t.id === s.tab ? '0' : '-1',
          text: t.label, onclick: () => this.setTab(t.id)
        })
      ));

      const search = el('input', {
        class: 'lp__search', type: 'search', placeholder: tab.search, focusKey: 'search',
        'aria-label': 'Szukaj', value: s.query,
        oninput: (e) => { s.query = e.target.value; this.renderList(); }
      });

      const nodes = tabs ? [head, tabs, search] : [head, search];

      if (s.tab === 'routes' && this.showFilters) {
        const count = (f) => f === 'all' ? all.length : all.filter((r) => r.where === f || r.where === 'both').length;
        nodes.push(el('div', { class: 'lp__chips' }, FILTERS.map((f) =>
          el('button', {
            class: 'lp__chip', 'aria-pressed': String(s.filter === f.id), focusKey: 'chip-' + f.id,
            text: f.label + ' ' + count(f.id),
            onclick: () => { s.filter = f.id; this.render(); }
          })
        )));
      }

      this.listEl = tabs
        ? el('div', { class: 'lp__list', id: 'lp-list', role: 'tabpanel', 'aria-labelledby': 'lp-tab-' + s.tab })
        : el('div', { class: 'lp__list', id: 'lp-list', role: 'region', 'aria-label': tab.label });
      nodes.push(this.listEl);
      if (s.tab === 'routes') {
        const gpx = typeof this.o.onImportGpx === 'function';
        nodes.push(el('div', { class: gpx ? 'lp__actions' : 'lp__actions lp__actions--single' }, [
          el('button', { class: 'lp__btn lp__btn--primary', text: 'Zaplanuj trasę', focusKey: 'plan', onclick: () => this.o.onPlan && this.o.onPlan() }),
          gpx ? el('button', { class: 'lp__btn', text: 'Importuj GPX', focusKey: 'gpx', onclick: () => this.o.onImportGpx() }) : ''
        ]));
      }

      this.root.replaceChildren(...nodes);
      this.renderList(true);
      this.restoreFocus(snap);
    }

    // skipFocus: wywołanie z render(), który sam odtwarza fokus po przerysowaniu całego panelu.
    renderList(skipFocus) {
      const snap = skipFocus ? null : this.focusSnapshot();
      const s = this.state;
      const tab = TABS.find((t) => t.id === s.tab);
      const items = this.visibleItems();
      const out = [];

      if (s.loading[s.tab]) {
        for (let i = 0; i < 3; i++) out.push(el('div', { class: 'lp__card', 'aria-hidden': 'true' }, [el('div', { class: 'lp__thumb' })]));
      } else if (s.errors[s.tab]) {
        out.push(el('div', { class: 'lp__empty', role: 'alert' }, [
          el('h3', { text: 'Coś poszło nie tak' }),
          el('p', { text: s.errors[s.tab] }),
          el('button', { class: 'lp__btn', text: 'Spróbuj ponownie', focusKey: 'retry', onclick: () => this.load(s.tab, true) })
        ]));
      } else if (!s.data[s.tab]) {
        // Dane nie zostały jeszcze pobrane (np. po clear()). Nie pokazujemy fałszywego pustego stanu.
        out.push(el('div', { class: 'lp__empty', 'aria-hidden': 'true' }));
      } else if (s.tab === 'routes' && this.sections) {
        const single = this.o.compactAccount && !s.data.routes.some(it=>it.section==='device')
          && !s.notices.routes?.device && !this.actionNoticeNode('device');
        this.sections.forEach(sec=>{
          if(single && sec.id==='device')return;
          const group=this.section(sec,items);
          if(single && sec.id==='account')group.querySelector('.lp__section').hidden=true;
          out.push(group);
        });
      } else if (!items.length) {
        const filtered = (s.data[s.tab] || []).length > 0;
        out.push(el('div', { class: 'lp__empty' }, [
          el('h3', { text: filtered ? 'Brak wyników' : tab.empty[0] }),
          el('p', { text: filtered ? 'Zmień filtr lub frazę wyszukiwania.' : tab.empty[1] })
        ]));
      } else {
        const an = s.tab === 'routes' ? this.actionNoticeNode(undefined) : null;
        if (an) out.push(an);
        items.forEach((it) => out.push(this.card(it)));
      }
      this.listEl.replaceChildren(...out);
      if (!skipFocus) this.restoreFocus(snap);
    }

    // Sekcja listy tras: nagłówek, komunikat (np. o nieczytelnych zapisach) i karty albo tekst pusty.
    section(sec, items) {
      const s = this.state;
      const own = items.filter((it) => it.section === sec.id);
      const notice = (s.notices[s.tab] || {})[sec.id];
      const headId = 'lp-section-' + sec.id;
      const body = [el('h3', { class: 'lp__section', id: headId, text: sec.title })];
      if (notice) body.push(el('p', { class: 'lp__notice', role: 'status', text: notice }));
      const an = this.actionNoticeNode(sec.id);
      if (an) body.push(an);
      if (own.length) own.forEach((it) => body.push(this.card(it)));
      else body.push(el('p', { class: 'lp__section-empty', text: s.query.trim() ? 'Brak wyników.' : sec.empty }));
      return el('div', { class: 'lp__group', role: 'group', 'aria-labelledby': headId }, body);
    }

    // Wynik ostatniej akcji pod nagłówkiem sekcji karty (bez sekcji: nad listą).
    actionNoticeNode(sectionId) {
      const an = this.actionNotice;
      if (!an || an.section !== sectionId) return null;
      return el('p', { class: an.error ? 'lp__notice lp__notice--action lp__notice--error' : 'lp__notice lp__notice--action',
        role: an.error ? 'alert' : 'status', text: an.text });
    }

    // Przycisk akcji albo tekst stanu na karcie (etap 4d). Bez routeAction: nic.
    actionNode(it) {
      const ra = this.routeAction;
      if (!ra) return '';
      let state = null;
      try { state = ra.state(it); } catch (_) { state = null; }
      if (state === 'done') return ra.doneLabel ? el('p', { class: 'lp__done', text: String(ra.doneLabel) }) : '';
      if (state !== 'action') return '';
      const text = (v, fallback) => { let x = v; if (typeof x === 'function') { try { x = x(it); } catch (_) { x = ''; } } return x ? String(x) : fallback; };
      const busy = this.actionBusy.has(String(it.id)), label = text(ra.label, 'Wykonaj');
      return el('button', {
        class: 'lp__action', type: 'button', focusKey: 'action-' + String(it.id),
        // aria-disabled zamiast disabled: zablokowany przycisk zachowuje fokus (disabled by go zgubił).
        'aria-label': label + ': ' + String(it.name || ''), 'aria-busy': busy ? 'true' : null,
        'aria-disabled': busy ? 'true' : null,
        text: busy ? text(ra.busyLabel, label) : label,
        onclick: () => this.runAction(it)
      });
    }

    card(it) {
      const meta = [];
      if (Number.isFinite(it.distanceKm)) meta.push(it.distanceKm.toLocaleString('pl-PL', { maximumFractionDigits: 1 }) + ' km');
      if (Number.isFinite(it.ascentM)) meta.push('+' + it.ascentM.toLocaleString('pl-PL') + ' m');
      if (Number.isInteger(it.days) && it.days > 0) meta.push(it.days === 1 ? '1 dzień' : it.days + ' dni');

      return el('article', { class: 'lp__card' }, [
        thumb(it.path),
        el('div', { class: 'lp__info' }, [
          el('p', { class: 'lp__name', text: String(it.name || '') }),
          el('p', { class: 'lp__meta', text: meta.join(' · ') }),
          this.showBadges && BADGE[it.where] ? el('p', { class: 'lp__badge', text: BADGE[it.where] }) : '',
          this.actionNode(it)
        ]),
        el('button', {
          class: 'lp__more', 'aria-label': 'Otwórz ' + String(it.name || ''), type: 'button', focusKey: 'open-' + String(it.id),
          onclick: () => this.o.onOpenRoute && this.o.onOpenRoute(it)
        })
      ]);
    }
  }

  window.LibraryPanel = LibraryPanel;
})();