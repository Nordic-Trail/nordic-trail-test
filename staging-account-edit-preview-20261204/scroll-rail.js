/* NORDIC TRAIL — wspólny wskaźnik przewijania „C+” (mapa główna i planer).
 *
 * Zastępuje duże strzałki przewijania (44 px) i zmienny margines 60 px.
 * - Każdy obszar, który rzeczywiście się przewija (overflow-y: auto/scroll), dostaje STAŁĄ kolumnę 18 px
 *   po prawej. Kolumna jest nadawana przy rejestracji obszaru (także ukrytego), więc szerokość treści nie zależy
 *   od wysokości panelu ani od tego, czy w danej chwili coś się przewija.
 * - W kolumnie: cienki pasek ze wskaźnikiem położenia oraz małe strzałki dostępnych kierunków.
 *   Wszystko wyłącznie informacyjne: pointer-events:none, bez obsługi dotknięcia i bez przechwytywania gestów.
 * - Delikatne wygaszenie dolnej krawędzi tylko wtedy, gdy niżej jest dalsza treść.
 * - Gdy cała treść się mieści, wskaźniki i wygaszenie znikają; zarezerwowana kolumna pozostaje.
 * - Zagnieżdżenie: obszar wewnątrz innego obszaru ze wskaźnikiem nie dostaje drugiego paska ani drugiej kolumny.
 * - Systemowy pasek przewijania jest ukryty w obszarach ze wskaźnikiem (na Androidzie i tak nakłada się na treść
 *   i znika). Przewijanie palcem, rysikiem, kółkiem myszy, gładzikiem i klawiaturą działa bez zmian.
 * Użycie: <script src="scroll-rail.js" data-selector="…lista selektorów…"></script>
 */
(function (root) {
  'use strict';
  const doc = root.document;
  if (!doc || root.NTScrollRail) return;
  const RAIL = 18, FADE = 22, MIN_SCROLL = 4;
  const script = doc.currentScript;
  const selector = (script && script.dataset.selector) || 'dialog';

  const style = doc.createElement('style');
  style.id = 'nt-scroll-rail-style';
  style.textContent =
    // UI25-1.2: !important — reguła z #id (np. scrollbar-width:thin) nie może przywrócić systemowego paska obok wskaźnika.
    // Ustawione scrollbar-width (inne niż auto) ma w Chrome pierwszeństwo przed ::-webkit-scrollbar, więc oba zabezpieczenia.
    '[data-nt-rail]{padding-inline-end:calc(var(--nt-rail-base,0px) + ' + RAIL + 'px)!important;scrollbar-width:none!important}' +
    '[data-nt-rail]::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}' +
    '.nt-rail{position:fixed;z-index:2800;left:0;top:0;width:' + RAIL + 'px;margin:0;padding:0;border:0;box-sizing:border-box;pointer-events:none;background:none}' +
    '.nt-rail[hidden],.nt-rail-fade[hidden],.nt-rail>[hidden]{display:none!important}' +
    '.nt-rail__track{position:absolute;left:6px;width:6px;border-radius:3px;background:rgba(231,245,219,.16)}' +
    '.nt-rail__thumb{position:absolute;left:0;top:0;width:6px;border-radius:3px;background:rgba(231,245,219,.85);box-shadow:0 0 0 1px rgba(16,30,22,.35)}' +
    '.nt-rail__chev{position:absolute;left:1px;width:16px;height:16px;color:#e7f5db}' +
    '.nt-rail__chev svg{display:block;width:16px;height:16px}' +
    '.nt-rail-fade{position:fixed;z-index:2799;left:0;top:0;height:' + FADE + 'px;margin:0;padding:0;pointer-events:none;' +
    'background:linear-gradient(to bottom,rgba(8,18,13,0),rgba(8,18,13,.38))}' +
    '@media (forced-colors:active){.nt-rail__track{background:GrayText}.nt-rail__thumb{background:CanvasText;box-shadow:none}' +
    '.nt-rail__chev{color:CanvasText}.nt-rail-fade{display:none!important}}';
  (doc.head || doc.documentElement).appendChild(style);

  const svg = (d) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + d + '"/></svg>';
  const rails = new Map();
  const ro = root.ResizeObserver ? new root.ResizeObserver(schedule) : null;
  let queued = false, rebase = true;

  const scrollable = (node) => /^(auto|scroll|overlay)$/.test(root.getComputedStyle(node).overflowY);
  const owned = (n) => n && n.nodeType === 1 && !!n.closest('.nt-rail,.nt-rail-fade');

  function setBase(node) {
    // Bazowy odstęp z arkusza (bez kolumny), odczytany synchronicznie — bez klatki pośredniej.
    node.removeAttribute('data-nt-rail');
    const base = root.getComputedStyle(node).paddingInlineEnd || '0px';
    if (node.style.getPropertyValue('--nt-rail-base') !== base) node.style.setProperty('--nt-rail-base', base);
    node.setAttribute('data-nt-rail', '');
  }

  function create(node) {
    const host = node.closest('dialog') || doc.body;
    const rail = doc.createElement('div');
    rail.className = 'nt-rail'; rail.hidden = true; rail.setAttribute('aria-hidden', 'true');
    rail.innerHTML = '<span class="nt-rail__chev" data-dir="up">' + svg('M5 15l7-7 7 7') + '</span>' +
      '<span class="nt-rail__track"><span class="nt-rail__thumb"></span></span>' +
      '<span class="nt-rail__chev" data-dir="down">' + svg('M5 9l7 7 7-7') + '</span>';
    const fade = doc.createElement('div');
    fade.className = 'nt-rail-fade'; fade.hidden = true; fade.setAttribute('aria-hidden', 'true');
    host.append(rail, fade);
    const entry = { rail, fade, host, up: rail.firstChild, track: rail.children[1], thumb: rail.children[1].firstChild, down: rail.lastChild };
    rails.set(node, entry);
    setBase(node);
    if (ro) ro.observe(node);
    return entry;
  }

  function drop(node, entry) {
    entry.rail.remove(); entry.fade.remove();
    if (ro) ro.unobserve(node);
    if (node.isConnected) { node.removeAttribute('data-nt-rail'); node.style.removeProperty('--nt-rail-base'); }
    rails.delete(node);
  }

  // position:fixed liczony od okna; gdy rodzic (np. okno z filtrem) tworzy własny blok zawierający — korekta pomiarem.
  // UI25-1.1: element MUSI już uczestniczyć w układzie (bez [hidden]); pomiar elementu z display:none daje 0×0
  // i fałszywą „korektę” (podwojone współrzędne w pierwszej klatce po pokazaniu). Bez układu — brak korekty.
  function place(el, left, top) {
    el.style.left = left + 'px'; el.style.top = top + 'px';
    if (el.hidden || !el.getClientRects().length) return;
    const r = el.getBoundingClientRect();
    if (Math.abs(r.left - left) > 0.5 || Math.abs(r.top - top) > 0.5) {
      el.style.left = (2 * left - r.left) + 'px'; el.style.top = (2 * top - r.top) + 'px';
    }
  }
  const hide = (e) => { if (!e.rail.hidden) e.rail.hidden = true; if (!e.fade.hidden) e.fade.hidden = true; };

  function register() {
    for (const node of doc.querySelectorAll(selector)) {
      if (owned(node)) continue;
      const has = rails.has(node);
      const nested = !!node.parentElement && !!node.parentElement.closest('[data-nt-rail]');
      const ok = scrollable(node) && !nested;
      if (ok && !has) create(node);
      else if (!ok && has) drop(node, rails.get(node));
      // Ponowne przeniesienie wskaźnika do właściwego okna (element przeniesiony w drzewie).
      else if (has) {
        const e = rails.get(node), host = node.closest('dialog') || doc.body;
        if (e.host !== host) { e.host = host; host.append(e.rail, e.fade); }
      }
    }
    for (const [node, e] of rails) if (!node.isConnected) drop(node, e);
  }

  function update(node, e) {
    const cs = root.getComputedStyle(node);
    if (!node.getClientRects().length || cs.visibility !== 'visible') { hide(e); return; }
    const rect = node.getBoundingClientRect();
    const vv = root.visualViewport;
    const vTop = vv ? vv.offsetTop : 0, vBottom = vv ? vv.offsetTop + vv.height : root.innerHeight;
    const right = rect.left + node.clientLeft + node.clientWidth;
    const top = Math.max(rect.top + node.clientTop, vTop);
    const bottom = Math.min(rect.top + node.clientTop + node.clientHeight, vBottom);
    const max = node.scrollHeight - node.clientHeight;
    const pos = Math.max(0, node.scrollTop);
    const canUp = pos > MIN_SCROLL, canDown = max - pos > MIN_SCROLL;
    if (max <= MIN_SCROLL || bottom - top < 40 || rect.width < 48) { hide(e); return; }
    // Widoczny tylko, gdy obszar nie jest przykryty (inne okno, nakładka planera, warstwa biblioteki).
    const x = right - RAIL / 2, y = (top + bottom) / 2;
    const hit = doc.elementsFromPoint(x, y).find((el) => !owned(el));
    if (!hit || (hit !== node && !node.contains(hit))) { hide(e); return; }
    const h = bottom - top;
    e.rail.style.height = h + 'px';
    // UI25-1.1: najpierw pokazanie (element w układzie), potem pozycjonowanie z pomiarem — w tym samym przeliczeniu,
    // przed malowaniem; pierwsza namalowana klatka ma już właściwe położenie.
    if (e.rail.hidden) e.rail.hidden = false;
    place(e.rail, right - RAIL, top);
    const roomy = h >= 80;
    const tTop = roomy ? 22 : 4, tH = Math.max(12, h - (roomy ? 44 : 8));
    e.track.style.top = tTop + 'px'; e.track.style.height = tH + 'px';
    const thH = Math.min(tH, Math.max(20, tH * node.clientHeight / node.scrollHeight));
    e.thumb.style.height = thH + 'px';
    e.thumb.style.transform = 'translateY(' + ((tH - thH) * Math.min(1, pos / max)) + 'px)';
    e.up.style.top = '3px'; e.down.style.top = (h - 19) + 'px';
    e.up.hidden = !(roomy && canUp); e.down.hidden = !(roomy && canDown);
    if (canDown) {
      const left = rect.left + node.clientLeft;
      e.fade.style.width = Math.max(0, node.clientWidth - RAIL) + 'px';
      const atEnd = bottom >= rect.top + node.clientTop + node.clientHeight - 0.5;
      e.fade.style.borderRadius = atEnd ? '0 0 ' + cs.borderBottomRightRadius + ' ' + cs.borderBottomLeftRadius : '0';
      if (e.fade.hidden) e.fade.hidden = false;
      place(e.fade, left, bottom - FADE);
    } else if (!e.fade.hidden) e.fade.hidden = true;
  }

  function refresh() {
    queued = false;
    register();
    if (rebase) { rebase = false; for (const node of rails.keys()) setBase(node); }
    for (const [node, e] of rails) update(node, e);
  }
  function schedule() { if (!queued) { queued = true; root.requestAnimationFrame(refresh); } }

  new root.MutationObserver((records) => {
    // Zmiany samych wskaźników (ich położenie i wygląd) nie uruchamiają kolejnego przeliczenia.
    if (records.some((r) => !owned(r.target))) schedule();
  }).observe(doc.documentElement, { subtree: true, childList: true, attributes: true,
    attributeFilter: ['hidden', 'open', 'class', 'style', 'data-sheet', 'data-desktop-collapsed', 'data-dragging'] });
  doc.addEventListener('scroll', schedule, { capture: true, passive: true });
  for (const type of ['toggle', 'transitionend', 'animationend', 'load']) doc.addEventListener(type, schedule, true);
  root.addEventListener('resize', () => { rebase = true; schedule(); }, { passive: true });
  if (root.visualViewport) { root.visualViewport.addEventListener('resize', schedule); root.visualViewport.addEventListener('scroll', schedule); }
  // Rejestracja od razu (przed pierwszym malowaniem) — szerokość treści ustalona, zanim panel zostanie pokazany.
  if (doc.body) refresh(); else doc.addEventListener('DOMContentLoaded', refresh, { once: true });

  root.NTScrollRail = Object.freeze({
    RAIL,
    refresh,
    // Do testów i diagnostyki: obszary ze wskaźnikiem.
    nodes: () => [...rails.keys()]
  });
})(typeof window !== 'undefined' ? window : this);
