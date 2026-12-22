/* NORDIC TRAIL — NAV-01 / E1 + E2.1: teksty panelu nawigacji, oddzielone od logiki (nav-core.js).
 * Zasada słownictwa: bez określeń kojarzonych z obserwowaniem użytkownika; zakończenie = „Nawigacja zakończona”.
 * Bez DOM, bez sieci, bez pamięci przeglądarki.
 */
(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.NordicNavTexts=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';

 // 7 stanów zatwierdzonego kierunku wizualnego. „recenter” obsługuje E2 (przesunięcie mapy).
 const STATES=Object.freeze({
  onRoute:Object.freeze({title:'Na trasie',detail:'Kieruj się wyznaczoną linią.'}),
  offRoute:Object.freeze({title:'Poza trasą',detail:'Wróć na wyznaczoną linię.'}),
  noSignal:Object.freeze({title:'Brak sygnału GPS',detail:'Pozycja może być nieaktualna.'}),
  waiting:Object.freeze({title:'Brak sygnału GPS',detail:'Czekam na pierwszą pozycję.'}),
  recenter:Object.freeze({title:'Mapa przesunięta',action:'Wróć do pozycji'}),
  gap:Object.freeze({title:'Luka na trasie',detail:'Brak wyznaczonej drogi na tym fragmencie. Dystans niepełny.'}),
  sketch:Object.freeze({title:'Szkic ręczny',detail:'Przebieg orientacyjny, bez potwierdzonej ścieżki.'}),
  arrived:Object.freeze({title:'Dotarłeś do celu',detail:'Nawigacja zakończona.'})
 });
 const LABELS=Object.freeze({
  remaining:'Pozostało',time:'Czas',progress:'Postęp',fromRoute:'Od trasy',direct:'w linii prostej',
  incomplete:'dystans niepełny',approx:'orientacyjnie',end:'Zakończ nawigację',finished:'Nawigacja zakończona'
 });

 function num(value,digits){return value.toFixed(digits).replace('.',',');}
 // 40 m · 950 m · 1,2 km · 12 km
 function formatDistance(meters){
  if(typeof meters!=='number'||!Number.isFinite(meters)||meters<0)return '—';
  if(meters<1000){const m=meters<100?Math.round(meters/5)*5:Math.round(meters/10)*10;return (m>=1000?'1,0 km':m+' m');}
  const km=meters/1000;
  return km<10?num(Math.round(km*10)/10,1)+' km':Math.round(km)+' km';
 }
 // „< 1 min” · „25 min” · „1 h 05 min”; czas jest zawsze orientacyjny.
 function formatDuration(seconds){
  if(typeof seconds!=='number'||!Number.isFinite(seconds)||seconds<0)return '—';
  const min=Math.round(seconds/60);
  if(min<1)return '< 1 min';
  if(min<60)return min+' min';
  const h=Math.floor(min/60),m=min%60;
  return h+' h '+String(m).padStart(2,'0')+' min';
 }
 // E1.1: przed potwierdzonym celem najwyżej 99% (zaokrąglenie nie może dać 100%).
 function formatProgress(fraction,arrived){
  if(typeof fraction!=='number'||!Number.isFinite(fraction))return '—';
  const pct=Math.round(Math.max(0,Math.min(1,fraction))*100);
  return (arrived?pct:Math.min(99,pct))+'%';
 }
 // E1.1: przed potwierdzonym celem nigdy „0 m” (zaokrąglenie małych wartości daje „< 5 m”).
 function formatRemaining(meters,arrived){
  if(!arrived&&typeof meters==='number'&&Number.isFinite(meters)&&meters>=0&&meters<5)return '< 5 m';
  return formatDistance(meters);
 }

 // Migawka trackera → gotowe teksty dla panelu (E2 tylko je wyświetla).
 function describe(snapshot){
  if(!snapshot||typeof snapshot!=='object')return null;
  const key=snapshot.status==='noSignal'&&snapshot.signal==='waiting'?'waiting':snapshot.status;
  const state=STATES[key]||STATES.noSignal;
  const arrived=snapshot.status==='arrived';
  // remainingMeters = max(wzdłuż trasy + luki, linia prosta do celu); przy luce to dolna granica.
  let remaining=formatRemaining(snapshot.remainingMeters,arrived);
  if(!snapshot.distanceComplete&&remaining!=='—')remaining='min. '+remaining+' · '+LABELS.incomplete;
  let time=formatDuration(snapshot.remainingSeconds);
  if(time!=='—')time='ok. '+time;
  // Rzeczywista odległość do celu w linii prostej — osobno od dystansu wzdłuż trasy.
  const direct=!arrived&&typeof snapshot.directMeters==='number'&&Number.isFinite(snapshot.directMeters)?
   formatRemaining(snapshot.directMeters,false)+' '+LABELS.direct:'';
  return Object.freeze({
   state:key,title:state.title,detail:state.detail||'',
   remaining:arrived?LABELS.finished:remaining,
   direct,
   time:arrived?'':time,
   progress:formatProgress(snapshot.progress,arrived),
   fromRoute:snapshot.status==='offRoute'&&Number.isFinite(snapshot.distanceFromRoute)?formatDistance(snapshot.distanceFromRoute):''
  });
 }
 /* ---------- NAV-01 E2.1: teksty zatwierdzonego panelu (wizualizacja 390 × 844) ----------
  * Dodatek: describe() powyżej pozostaje bez zmian (kontrakt E1.3 i jego testy).
  * Panel ma dwa wiersze: [dystans  czas] oraz [status]. Bez dodatkowych wartości.
  * Decyzje właściciela (18.12): czas „~18 min”; luka „12,4 km + luka 340 m”; cel „Dotarłeś do celu · Nawigacja zakończona”;
  * licznik braku sygnału z czasu ostatniego zaakceptowanego pomiaru (snapshot.lastFixTimestamp).
  * E2.2.2: stan „checking” („Sprawdzam pozycję”), gdy snapshot.positionConfirmed === false (D1 wariant a, D2).
  */
 const PANEL=Object.freeze({
  onRoute:'Na trasie',offRoute:'Poza trasą',checking:'Sprawdzam pozycję',noSignal:'Brak sygnału GPS',waiting:'Czekam na pierwszą pozycję',
  denied:'Brak dostępu do lokalizacji',unavailable:'Lokalizacja niedostępna',
  gap:'Luka na trasie',incomplete:'dystans niepełny',sketch:'Szkic ręczny',approx:'orientacyjnie',
  arrivedTitle:'Dotarłeś do celu',arrivedStatus:'Nawigacja zakończona',
  gapJoin:'luka',direct:'w linii prostej',
  end:'Zakończ',endAria:'Zakończ nawigację',start:'Nawiguj',recenter:'Wróć do pozycji',recenterTitle:'Mapa przesunięta',
  aged:'Pozycja sprzed' // NAV-02A.2 D-1: „Pozycja sprzed 12 s” (decyzja właściciela 21.12)
 });
 // Informacja o kaflach mapy i historii GPS (prywatność). E2.2: tekst pod przyciskiem „Nawiguj”, bez dodatkowego okna (decyzja 18.12).
 // NAV-01 P1 (19.12): zatwierdzone brzmienie; naturalne zawijanie na małych ekranach.
 const PRIVACY=Object.freeze({
  tiles:'Pobieranie map ujawnia dostawcy adres IP i wyświetlany obszar. Aplikacja nie zapisuje historii ruchu GPS.'
 });
 // „~18 min” · „~1 h 05 min” · „< 1 min” (czas zawsze orientacyjny).
 function formatApprox(seconds){
  const t=formatDuration(seconds);
  return t==='—'||t.startsWith('<')?t:'~'+t;
 }
 // Wiek ostatniego pomiaru: „40 s” · „2 min” · „1 h 05 min”.
 function formatAge(ms){
  if(typeof ms!=='number'||!Number.isFinite(ms)||ms<0)return '';
  const s=Math.floor(ms/1000);
  if(s<60)return s+' s';
  return s<3600?Math.floor(s/60)+' min':formatDuration(s);
 }
 // Dystans w panelu: jak formatRemaining, ale 10–100 km z jednym miejscem po przecinku („12,4 km” jak w wizualizacji).
 function formatPanelDistance(meters){
  if(typeof meters==='number'&&Number.isFinite(meters)&&meters>=9950&&meters<99950)return num(Math.round(meters/100)/10,1)+' km';
  return formatRemaining(meters,false);
 }
 // Dystans z luką: znane odcinki + „luka” (bez ponownego dodawania luki do remainingMeters).
 function gapDistance(snap){
  const route=snap.remainingRouteMeters,gap=snap.remainingGapMeters;
  if(!(typeof gap==='number'&&Number.isFinite(gap)&&gap>0))return formatPanelDistance(snap.remainingMeters);
  const g=PANEL.gapJoin+' '+formatPanelDistance(gap);
  return typeof route==='number'&&Number.isFinite(route)&&route>=5?formatPanelDistance(route)+' + '+g:g;
 }
 /* panel(snapshot, ctx) → {state, distance, time, status, dot, showRecenter, end, endAria}
  * ctx.phase: 'active' (domyślnie) | 'denied' | 'unavailable' — stan uprawnień/urządzenia z nav-ui;
  * ctx.now: ms (licznik braku sygnału); ctx.recenter: true, gdy mapa przesunięta ręcznie.
  * ctx.aged: NAV-02A.2 — pozycja nieaktualna (nav-ui); stan 'aged', status „Pozycja sprzed X s”.
  */
 function panel(snap,ctx){
  ctx=ctx||{};
  const out={state:'',distance:'',time:'',status:'',dot:false,showRecenter:!!ctx.recenter,
   recenter:PANEL.recenter,end:PANEL.end,endAria:PANEL.endAria};
  const done=()=>Object.freeze(out);
  if(ctx.phase==='denied'||ctx.phase==='unavailable'){
   out.state=ctx.phase;out.status=PANEL[ctx.phase];out.showRecenter=false;
   if(snap&&typeof snap.remainingMeters==='number')out.distance=snap.distanceComplete===false?gapDistance(snap):formatPanelDistance(snap.remainingMeters);
   return done();
  }
  if(!snap||typeof snap!=='object'){out.state='waiting';out.status=PANEL.waiting;return done();}
  if(snap.status==='arrived'){
   out.state='arrived';out.distance=PANEL.arrivedTitle;out.status=PANEL.arrivedStatus;out.showRecenter=false;
   return done();
  }
  const complete=snap.distanceComplete!==false;
  out.distance=complete?formatPanelDistance(snap.remainingMeters):gapDistance(snap);
  // NAV-02A.2 D-1: pozycja nieaktualna (wiek > limit, sygnał nieutracony) — komunikat ma pierwszeństwo przed statusem trasy;
  // bez prognozy czasu i bez zielonej kropki. Utrata sygnału (> 30 s) pozostaje „Brak sygnału GPS · X s”.
  if(ctx.aged&&snap.status!=='noSignal'&&typeof snap.lastFixTimestamp==='number'){
   out.state='aged';
   const age=typeof ctx.now==='number'?formatAge(ctx.now-snap.lastFixTimestamp):'';
   out.status=PANEL.aged+(age?' '+age:'');
   return done();
  }
  if(snap.status==='noSignal'){
   if(snap.signal==='waiting'||snap.lastFixTimestamp==null){out.state='waiting';out.status=PANEL.waiting;return done();}
   out.state='noSignal';
   const age=typeof ctx.now==='number'?formatAge(ctx.now-snap.lastFixTimestamp):'';
   out.status=PANEL.noSignal+(age?' · '+age:''); // prognoza czasu ukryta
   return done();
  }
  // Czas tylko przy pełnym dystansie (luka i szkic: bez prognozy, jak w wizualizacji E i F).
  const timeAllowed=complete&&snap.status!=='sketch'&&snap.status!=='gap';
  // Linia prosta tylko wtedy, gdy przeważa nad dystansem wzdłuż trasy (zejście daleko od trasy).
  const along=(snap.remainingRouteMeters||0)+(snap.remainingGapMeters||0);
  const directWins=complete&&snap.status==='offRoute'&&typeof snap.directMeters==='number'&&snap.directMeters>along+1;
  if(directWins)out.time=PANEL.direct;
  else if(timeAllowed)out.time=formatApprox(snap.remainingSeconds);
  if(out.time==='—')out.time='';
  switch(snap.status){
   case 'offRoute':
    out.state='offRoute';
    out.status=PANEL.offRoute+(Number.isFinite(snap.distanceFromRoute)?' · '+formatDistance(snap.distanceFromRoute):'');
    break;
   case 'gap':out.state='gap';out.status=PANEL.gap+' · '+PANEL.incomplete;break;
   case 'sketch':out.state='sketch';out.status=PANEL.sketch+' · '+PANEL.approx;break;
   default:
    // E2.2.2: „Na trasie” wyłącznie po sprawdzeniu aktualnego pomiaru względem trasy. Do tego czasu (pierwszy pomiar
    // poza progiem bez wcześniejszego dopasowania, pierwszy pomiar po odzyskaniu sygnału) — neutralny stan bez kropki.
    if(snap.positionConfirmed===false){out.state='checking';out.status=PANEL.checking;break;}
    out.state='onRoute';
    if(complete){out.status=PANEL.onRoute;out.dot=true;}
    else out.status=PANEL.onRoute+' · '+PANEL.incomplete;
  }
  return done();
 }
 return Object.freeze({STATES,LABELS,formatDistance,formatRemaining,formatDuration,formatProgress,describe,
  PANEL,PRIVACY,formatApprox,formatAge,formatPanelDistance,panel});
});
