/* NORDIC TRAIL — UI25-1.3: diagnostyka przewijania na urządzeniu (Samsung Internet).
 *
 * Ładowany WYŁĄCZNIE, gdy adres mapy głównej zawiera ?ntdiag=scroll. Bez parametru nie istnieje.
 * Bez sieci, bez localStorage/sessionStorage, bez logów na serwer. Tylko odczyt stanu przewijania.
 *
 * Co pokazuje po każdym geście (palec w dół → puszczenie → 0,7 s):
 *  - które elementy (mapa główna i dokument planera w ramce) zmieniły pozycję przewinięcia,
 *  - czy zmienił się visual viewport (zoom, przesunięcie, wysokość) i innerHeight,
 *  - długość dokumentu głównego i dokumentu planera względem ekranu,
 *  - wersję przeglądarki i obsługę scrollbar-width.
 * Przycisk „Blokada” wyłącza/włącza poprawkę UI25-1.3 (klasa html.nt-diag-nolock), do porównania A/B.
 */
(function () {
  'use strict';
  if (window.NTScrollDiag) return;
  const docs = () => {
    const out = [['mapa', document]];
    try {
      const f = document.getElementById('nt-integrated-route-iframe');
      const d = f && f.contentDocument;
      if (d && d.documentElement) out.push(['planer', d]);
    } catch (_) { /* inna domena: pomijamy */ }
    return out;
  };
  const name = (d, n) => {
    if (n === d.scrollingElement) return 'DOKUMENT(' + n.tagName.toLowerCase() + ')';
    let s = n.tagName.toLowerCase();
    if (n.id) s += '#' + n.id;
    else if (typeof n.className === 'string' && n.className.trim()) s += '.' + n.className.trim().split(/\s+/).slice(0, 2).join('.');
    return s;
  };
  const scrollers = (d) => {
    const w = d.defaultView, out = [];
    if (d.scrollingElement) out.push(d.scrollingElement);
    for (const n of d.querySelectorAll('*')) {
      const cs = w.getComputedStyle(n);
      if (/(auto|scroll|hidden)/.test(cs.overflowY + ' ' + cs.overflowX) && (n.scrollHeight > n.clientHeight + 1 || n.scrollWidth > n.clientWidth + 1)) out.push(n);
    }
    return out;
  };
  const vv = (w) => { const v = w.visualViewport; return v ? [v.scale.toFixed(3), Math.round(v.offsetLeft), Math.round(v.offsetTop), Math.round(v.height)].join('/') : '-'; };
  let snap = null, moved = new Map(), timer = 0;
  function take() {
    const m = new Map();
    for (const [label, d] of docs()) {
      for (const n of scrollers(d)) m.set(n, { label, d, top: n.scrollTop, left: n.scrollLeft });
      m.set(d.defaultView, { label, vv: vv(d.defaultView), ih: d.defaultView.innerHeight });
    }
    return m;
  }
  function onScroll(e) {
    const d = e.target.nodeType === 9 ? e.target : e.target.ownerDocument;
    const n = e.target.nodeType === 9 ? d.scrollingElement : e.target;
    if (!n || hud.contains(n)) return;
    const label = d === document ? 'mapa' : 'planer';
    const k = label + ': ' + name(d, n);
    moved.set(k, (moved.get(k) || 0) + 1);
  }
  function start() { clearTimeout(timer); snap = take(); moved = new Map(); }
  function end() { clearTimeout(timer); timer = setTimeout(report, 700); }
  const hooked = new WeakSet();
  function hook() {
    for (const [, d] of docs()) {
      if (hooked.has(d)) continue;
      hooked.add(d);
      d.addEventListener('scroll', onScroll, { capture: true, passive: true });
      d.addEventListener('touchstart', start, { capture: true, passive: true });
      d.addEventListener('touchend', end, { capture: true, passive: true });
      d.addEventListener('touchcancel', end, { capture: true, passive: true });
    }
  }
  const hud = document.createElement('div');
  hud.id = 'nt-scroll-diag';
  hud.setAttribute('role', 'status');
  hud.style.cssText = 'position:fixed;z-index:4000;left:6px;top:calc(6px + env(safe-area-inset-top));max-width:calc(100% - 60px);' +
    'padding:6px 8px;border-radius:8px;background:rgba(0,0,0,.82);color:#fff;font:11px/1.35 system-ui,sans-serif;pointer-events:none;white-space:pre-wrap';
  const text = document.createElement('div');
  const bar = document.createElement('div');
  bar.style.cssText = 'display:flex;gap:6px;margin-top:4px;pointer-events:auto';
  const btn = (label, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.style.cssText = 'font:11px system-ui;padding:4px 8px;border-radius:6px;border:1px solid #888;background:#333;color:#fff'; b.addEventListener('click', fn); bar.appendChild(b); return b; };
  const lockBtn = btn('', () => { document.documentElement.classList.toggle('nt-diag-nolock'); report(); });
  btn('Ukryj', () => { hud.hidden = true; });
  hud.append(text, bar);
  function report() {
    hook();
    const html = document.documentElement;
    const lockOn = !html.classList.contains('nt-diag-nolock');
    lockBtn.textContent = 'Blokada UI25-1.3: ' + (lockOn ? 'WŁ' : 'WYŁ');
    const ua = navigator.userAgent, sb = (ua.match(/SamsungBrowser\/[\d.]+/) || ['inna przeglądarka'])[0], ch = (ua.match(/Chrome\/\d+/) || [''])[0];
    const lines = [sb + ' ' + ch + ' | scrollbar-width:none ' + (window.CSS && CSS.supports('scrollbar-width', 'none') ? 'TAK' : 'NIE') + ' | planer otwarty: ' + (html.classList.contains('nt-planner-open') ? 'tak' : 'nie')];
    for (const [label, d] of docs()) {
      const r = d.scrollingElement, w = d.defaultView;
      if (r) lines.push(label + ': dokument ' + r.scrollHeight + '/' + w.innerHeight + ' px' + (r.scrollHeight > w.innerHeight + 1 ? ' — DŁUŻSZY NIŻ EKRAN' : ' — mieści się') + ', przewinięcie ' + Math.round(r.scrollTop));
    }
    const changed = [];
    if (snap) {
      for (const [n, o] of snap) {
        if (n.scrollTop !== undefined && o.d) {
          if (Math.abs(n.scrollTop - o.top) > 0.5 || Math.abs(n.scrollLeft - o.left) > 0.5) changed.push(o.label + ': ' + name(o.d, n) + ' ' + Math.round(o.top) + '→' + Math.round(n.scrollTop) + (n.hasAttribute && n.hasAttribute('data-nt-rail') ? ' [C+]' : ''));
        } else if (o.vv !== undefined) {
          const now = vv(n);
          if (now !== o.vv) changed.push(o.label + ': visualViewport ' + o.vv + '→' + now + ' (skala/x/y/wys.)');
          if (n.innerHeight !== o.ih) changed.push(o.label + ': innerHeight ' + o.ih + '→' + n.innerHeight);
        }
      }
    }
    lines.push('Ostatni gest — zmiany: ' + (changed.length ? '\n  ' + changed.join('\n  ') : (snap ? 'brak' : 'przesuń palcem po panelu')));
    if (moved.size) lines.push('Zdarzenia scroll: ' + [...moved].map(([k, v]) => k + ' ×' + v).join(', '));
    const onlyRail = changed.length && changed.every((c) => /\[C\+\]/.test(c));
    const longDoc = lines.some((l) => /DŁUŻSZY/.test(l));
    lines.push('Wniosek: ' + (!snap ? '—' :
      changed.some((c) => /DOKUMENT|visualViewport/.test(c)) ? 'przewinął się dokument lub visual viewport — jego pasek jest kandydatem.' :
      onlyRail && longDoc ? 'przewinął się tylko obszar C+, ale dokument jest dłuższy niż ekran — pasek przeglądarki Samsung.' :
      onlyRail ? 'przewinął się tylko obszar C+ (pasek ukryty w CSS), dokumenty mieszczą się na ekranie. Jeśli biały pasek nadal widać — to interfejs przeglądarki.' :
      'przewinął się element bez C+ — sprawdź listę.'));
    text.textContent = lines.join('\n');
  }
  function mount() {
    if (!document.body) return void document.addEventListener('DOMContentLoaded', mount, { once: true });
    document.body.appendChild(hud);
    const f = document.getElementById('nt-integrated-route-iframe');
    if (f) f.addEventListener('load', () => setTimeout(report, 300));
    hook(); report();
    new MutationObserver(() => report()).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  }
  mount();
  window.NTScrollDiag = Object.freeze({ report });
})();
