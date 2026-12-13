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
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    });
    (children || []).forEach((c) => node.append(c));
    return node;
  }

  function thumb(path) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 64 64');
    svg.setAttribute('class', 'lp__thumb');
    svg.setAttribute('aria-hidden', 'true');
    if (path && path.length > 1) {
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
      this.state = { tab: 'routes', filter: 'all', query: '', data: {}, loading: {}, error: null };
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

    // Wymusza ponowne pobranie danych aktywnej (lub podanej) zakładki.
    refresh(tab) {
      const t = tab || this.state.tab;
      delete this.state.data[t];
      return this.load(t, true);
    }

    handleKey(e) {
      if (e.key === 'Escape') { this.close(); return; }
      if (e.key !== 'Tab') return;
      const f = [...this.root.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null);
      if (!f.length) { e.preventDefault(); return; }
      const first = f[0], last = f[f.length - 1], a = document.activeElement;
      if (e.shiftKey && (a === first || a === this.root)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
    }

    async open() {
      if (this.root.hidden) this.returnFocus = document.activeElement;
      this.root.hidden = false;
      this.root.focus({ preventScroll: true });
      this.root.classList.add('is-opening');
      requestAnimationFrame(() => this.root.classList.remove('is-opening'));
      document.addEventListener('keydown', this.onKey);
      await this.load(this.state.tab);
    }

    close() {
      this.root.hidden = true;
      document.removeEventListener('keydown', this.onKey);
      if (this.o.onClose) this.o.onClose();
      const r = this.returnFocus;
      if (r && r !== document.body && r.isConnected) r.focus({ preventScroll: true });
    }

    async load(tab, force) {
      const s = this.state;
      if (s.data[tab] && !force) return;
      s.error = null;
      s.loading[tab] = true;
      this.render();
      try {
        const loader = this.o.loaders[tab];
        s.data[tab] = loader ? ((await loader()) || []) : [];
      } catch (err) {
        console.error('Błąd ładowania:', tab, err);
        s.data[tab] = [];
        s.error = 'Nie udało się pobrać danych. Spróbuj ponownie.';
      }
      s.loading[tab] = false;
      this.render();
    }

    setTab(id) {
      this.state.tab = id;
      this.state.filter = 'all';
      this.state.query = '';
      this.state.error = null;
      this.render();
      this.load(id);
    }

    visibleItems() {
      const { tab, filter, query, data } = this.state;
      const q = query.trim().toLowerCase();
      return (data[tab] || []).filter((it) => {
        if (tab === 'routes' && filter !== 'all' && it.where !== filter && it.where !== 'both') return false;
        return !q || (it.name || '').toLowerCase().includes(q);
      });
    }

    render() {
      const s = this.state;
      const tab = TABS.find((t) => t.id === s.tab);
      const all = s.data[s.tab] || [];
      const hadFocus = this.root.contains(document.activeElement) && document.activeElement.classList.contains('lp__search');
      const name = this.o.user.name || '?';

      const head = el('header', { class: 'lp__head' }, [
        el('div', { class: 'lp__avatar', text: name[0].toUpperCase(), 'aria-hidden': 'true' }),
        el('div', { class: 'lp__who' }, [
          el('p', { class: 'lp__title', text: this.o.title || 'Moja biblioteka' }),
          el('p', { class: 'lp__sync', text: this.o.syncLabel || ago(this.o.user.syncedAt) })
        ]),
        el('button', { class: 'lp__close', 'aria-label': 'Zamknij', text: '✕', onclick: () => this.close() })
      ]);

      const tabs = el('div', { class: 'lp__tabs', role: 'tablist' }, TABS.map((t) =>
        el('button', {
          class: 'lp__tab', role: 'tab', id: 'lp-tab-' + t.id,
          'aria-selected': String(t.id === s.tab), 'aria-controls': 'lp-list',
          text: t.label, onclick: () => this.setTab(t.id)
        })
      ));

      const search = el('input', {
        class: 'lp__search', type: 'search', placeholder: tab.search,
        'aria-label': 'Szukaj', value: s.query,
        oninput: (e) => { s.query = e.target.value; this.renderList(); }
      });

      const nodes = [head, tabs, search];

      if (s.tab === 'routes') {
        const count = (f) => f === 'all' ? all.length : all.filter((r) => r.where === f || r.where === 'both').length;
        nodes.push(el('div', { class: 'lp__chips' }, FILTERS.map((f) =>
          el('button', {
            class: 'lp__chip', 'aria-pressed': String(s.filter === f.id),
            text: f.label + ' ' + count(f.id),
            onclick: () => { s.filter = f.id; this.render(); }
          })
        )));
      }

      this.listEl = el('div', { class: 'lp__list', id: 'lp-list', role: 'tabpanel', 'aria-labelledby': 'lp-tab-' + s.tab });
      nodes.push(this.listEl);
      if (s.tab === 'routes') nodes.push(el('div', { class: 'lp__actions' }, [
        el('button', { class: 'lp__btn lp__btn--primary', text: 'Zaplanuj trasę', onclick: () => this.o.onPlan && this.o.onPlan() }),
        el('button', { class: 'lp__btn', text: 'Importuj GPX', onclick: () => this.o.onImportGpx && this.o.onImportGpx() })
      ]));

      this.root.replaceChildren(...nodes);
      this.renderList();
      if (hadFocus) {
        search.focus();
        try { search.setSelectionRange(s.query.length, s.query.length); } catch (_) {}
      }
    }

    renderList() {
      const s = this.state;
      const tab = TABS.find((t) => t.id === s.tab);
      const items = this.visibleItems();
      const out = [];

      if (s.loading[s.tab]) {
        for (let i = 0; i < 3; i++) out.push(el('div', { class: 'lp__card', 'aria-hidden': 'true' }, [el('div', { class: 'lp__thumb' })]));
      } else if (s.error) {
        out.push(el('div', { class: 'lp__empty' }, [
          el('h3', { text: 'Coś poszło nie tak' }),
          el('p', { text: s.error }),
          el('button', { class: 'lp__btn', text: 'Spróbuj ponownie', onclick: () => { s.error = null; this.load(s.tab, true); } })
        ]));
      } else if (!items.length) {
        const filtered = (s.data[s.tab] || []).length > 0;
        out.push(el('div', { class: 'lp__empty' }, [
          el('h3', { text: filtered ? 'Brak wyników' : tab.empty[0] }),
          el('p', { text: filtered ? 'Zmień filtr lub frazę wyszukiwania.' : tab.empty[1] })
        ]));
      } else {
        items.forEach((it) => out.push(this.card(it)));
      }
      this.listEl.replaceChildren(...out);
    }

    card(it) {
      const meta = [];
      if (it.distanceKm != null) meta.push(it.distanceKm.toLocaleString('pl-PL', { maximumFractionDigits: 1 }) + ' km');
      if (it.ascentM != null) meta.push('+' + it.ascentM.toLocaleString('pl-PL') + ' m');
      if (it.days != null) meta.push(it.days === 1 ? '1 dzień' : it.days + ' dni');

      return el('article', { class: 'lp__card' }, [
        thumb(it.path),
        el('div', { class: 'lp__info' }, [
          el('p', { class: 'lp__name', text: it.name }),
          el('p', { class: 'lp__meta', text: meta.join(' · ') }),
          it.where ? el('p', { class: 'lp__badge', text: BADGE[it.where] }) : ''
        ]),
        el('button', {
          class: 'lp__more', 'aria-label': 'Otwórz ' + it.name, text: '›',
          onclick: () => this.o.onOpenRoute && this.o.onOpenRoute(it)
        })
      ]);
    }
  }

  window.LibraryPanel = LibraryPanel;
})();