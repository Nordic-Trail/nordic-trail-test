/* NORDIC TRAIL — NAV-01 / E1: teksty panelu nawigacji, oddzielone od logiki (nav-core.js).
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
 return Object.freeze({STATES,LABELS,formatDistance,formatRemaining,formatDuration,formatProgress,describe});
});
