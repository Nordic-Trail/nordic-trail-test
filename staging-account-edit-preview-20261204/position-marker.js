/* NORDIC TRAIL — NAV-01 E2.3: jednorazowa lokalizacja („celownik”) — wspólny moduł mapy głównej i planera.
 *
 * Wygląd 1:1 jak pozycja nawigacji NAV-01 (planner.html, navPosition): niebieska kropka z białą obwódką i koło dokładności,
 * szara kropka bez koła = pomiar nieaktualny. Osobna warstwa mapy (pane ntLocatePane, z-index 640): nad znacznikami
 * (markerPane 600, także punkt startowy o tych samych współrzędnych), pod dymkami (tooltip 650, popup 700).
 * Warstwa nie przyjmuje dotknięć (pointer-events:none, interactive:false) — dotyk trafia do znacznika lub mapy pod spodem.
 *
 * Wygaszanie (wiek liczony od chwili pomiaru, nie od kliknięcia):
 *   0–60 s       niebieska kropka + koło dokładności,
 *   60 s – 5 min szara kropka bez koła,
 *   > 5 min      znacznik usunięty.
 * Po powrocie do aplikacji (visibilitychange/pageshow) stan jest przeliczany od razu (timery w tle są dławione).
 *
 * Nowe przyjęte żądanie (E2.3.1) natychmiast usuwa poprzedni znacznik i timer; w trakcie oczekiwania widać tylko
 * pulsujący celownik, a po błędzie, przekroczeniu czasu albo nieaktualnym pomiarze — brak znacznika.
 *
 * Prywatność: pozycja wyłącznie w pamięci tej strony. Moduł nie zapisuje jej, nie wysyła i nie loguje.
 * Spóźniona odpowiedź (nowsze kliknięcie, reset przy starcie/końcu nawigacji, blokada) jest ignorowana.
 */
(function(root){
 'use strict';
 const STYLE=Object.freeze({
  live:Object.freeze({radius:8,color:'#ffffff',weight:3,fillColor:'#2f80ed',fillOpacity:1}),
  accuracy:Object.freeze({color:'#2f80ed',weight:1.5,fillColor:'#2f80ed',fillOpacity:.12,minRadius:5}),
  stale:Object.freeze({radius:8,color:'#ffffff',weight:3,fillColor:'#8a948f',fillOpacity:1})
 });
 const CONFIG=Object.freeze({
  freshMs:60000,            // do 60 s: pozycja aktualna (niebieska)
  staleMs:300000,           // do 5 min: szara; potem usunięcie
  maxFixAgeMs:60000,        // odczyt starszy niż 60 s w chwili odbioru = odrzucony
  pendingGuardMs:30000,     // brak odpowiedzi przeglądarki (np. zamknięte okno zgody) = koniec oczekiwania
  closeZoom:16,             // zoom przy dobrej dokładności (jak start nawigacji NAV-01)
  closeAccuracyM:100,       // powyżej: kadr dopasowany do koła dokładności, komunikat „orientacyjnie”
  gpsOptions:Object.freeze({enableHighAccuracy:true,maximumAge:15000,timeout:15000})
 });
 const PANE='ntLocatePane',PANE_Z='640',CLS='nt-locate-position',BUSY_CLS='nt-locating';

 // Stan znacznika dla pomiaru z chwili fixTime: 'live' | 'stale' | 'gone'.
 function stateFor(fixTime,now,cfg=CONFIG){
  if(!Number.isFinite(fixTime)||!Number.isFinite(now))return 'gone';
  const age=Math.max(0,now-fixTime);
  return age<cfg.freshMs?'live':age<cfg.staleMs?'stale':'gone';
 }
 // Ms do następnej zmiany stanu albo null, gdy już 'gone'.
 function nextChangeIn(fixTime,now,cfg=CONFIG){
  const s=stateFor(fixTime,now,cfg);
  if(s==='gone')return null;
  const age=Math.max(0,now-fixTime);
  return (s==='live'?cfg.freshMs:cfg.staleMs)-age;
 }
 // Chwila pomiaru: timestamp z przeglądarki, ale nigdy z przyszłości (rozjazd zegara).
 function fixTimeOf(position,now){
  const t=Number(position&&position.timestamp);
  return Number.isFinite(t)&&t>0?Math.min(t,now):now;
 }
 function validCoords(c){
  return !!c&&Number.isFinite(c.latitude)&&Number.isFinite(c.longitude)&&Math.abs(c.latitude)<=90&&Math.abs(c.longitude)<=180;
 }
 // Subtelna sygnalizacja oczekiwania: pulsowanie ikony (opacity) — bez zmiany wymiarów, ramki i tła przycisku.
 function ensureStyle(doc){
  if(!doc||doc.getElementById('nt-locate-style'))return;
  const s=doc.createElement('style');s.id='nt-locate-style';
  s.textContent='.nt-tool-tile.'+BUSY_CLS+' svg{animation:nt-locate-wait 1.2s ease-in-out infinite}'+
   '@keyframes nt-locate-wait{0%,100%{opacity:1}50%{opacity:.35}}'+
   '@media (prefers-reduced-motion:reduce){.nt-tool-tile.'+BUSY_CLS+' svg{animation:none;opacity:.55}}'+
   '.'+CLS+'{pointer-events:none}';
  (doc.head||doc.documentElement).appendChild(s);
 }

 /* createLocator({map, L, button, doc, blocked, geolocation, now, setTimer, clearTimer, config})
  *  locate(onResult)  — jednorazowy odczyt; onResult(kind, info): 'ok' {accuracy, approximate} | 'error' {code} | 'old' | 'unavailable' | 'blocked'
  *  reset()           — unieważnia oczekujące żądanie i usuwa znacznik (start/koniec nawigacji)
  *  clear()           — usuwa znacznik i unieważnia żądanie (zamknięcie planera, zmiana konta, wylogowanie)
  *  refresh()         — przeliczenie stanu wg czasu (wywoływane też przez timer i powrót do aplikacji)
  *  info()            — stan techniczny bez współrzędnych (testy/audyt)
  */
 function createLocator(opts){
  const map=opts.map,L=opts.L,doc=opts.doc||root.document,btn=opts.button||null;
  const cfg=Object.freeze({...CONFIG,...(opts.config||{})});
  const now=opts.now||(()=>Date.now());
  const setTimer=opts.setTimer||((f,ms)=>root.setTimeout(f,ms)),clearTimer=opts.clearTimer||(id=>root.clearTimeout(id));
  const geo=()=>opts.geolocation!==undefined?opts.geolocation:(root.navigator&&root.navigator.geolocation)||null;
  const blocked=typeof opts.blocked==='function'?opts.blocked:()=>false;
  let token=0,pending=false,guard=null,timer=null,fix=null,layer=null,drawn=null;
  ensureStyle(doc);

  function pane(){
   let p=map.getPane(PANE);
   if(!p){p=map.createPane(PANE);p.style.zIndex=PANE_Z;p.style.pointerEvents='none';}
   return PANE;
  }
  function setBusy(on){
   pending=on;
   if(guard!==null){clearTimer(guard);guard=null;}
   if(btn){btn.classList.toggle(BUSY_CLS,on);if(on)btn.setAttribute('aria-busy','true');else btn.removeAttribute('aria-busy');}
  }
  function removeLayer(){
   if(layer){layer.clearLayers();map.removeLayer(layer);layer=null;}
   drawn=null;
  }
  function stopTimer(){if(timer!==null){clearTimer(timer);timer=null;}}
  function draw(state){
   if(drawn===state&&layer)return;
   if(!layer)layer=L.layerGroup().addTo(map);
   layer.clearLayers();
   const at=[fix.lat,fix.lon],p=pane();
   if(state==='live'){
    const a=STYLE.accuracy;
    L.circle(at,{pane:p,radius:Math.max(a.minRadius,fix.accuracy||0),color:a.color,weight:a.weight,fillColor:a.fillColor,fillOpacity:a.fillOpacity,interactive:false,bubblingMouseEvents:false,className:CLS+' '+CLS+'-accuracy'}).addTo(layer);
    L.circleMarker(at,{pane:p,...STYLE.live,interactive:false,bubblingMouseEvents:false,className:CLS+' '+CLS+'-live'}).addTo(layer);
   }else{
    L.circleMarker(at,{pane:p,...STYLE.stale,interactive:false,bubblingMouseEvents:false,className:CLS+' '+CLS+'-stale'}).addTo(layer);
   }
   drawn=state;
  }
  function refresh(){
   stopTimer();
   if(!fix)return;
   const t=now(),s=stateFor(fix.time,t,cfg);
   if(s==='gone'){fix=null;removeLayer();return;}
   draw(s);
   const next=nextChangeIn(fix.time,t,cfg);
   if(next!==null)timer=setTimer(refresh,Math.max(50,next+25));
  }
  function clear(){token++;setBusy(false);stopTimer();fix=null;removeLayer();}
  function frame(){
   const at=[fix.lat,fix.lon],max=Math.min(cfg.closeZoom,map.getMaxZoom());
   if(!(fix.accuracy>cfg.closeAccuracyM)){map.setView(at,max,{animate:false});return;}
   const b=L.latLng(at).toBounds(fix.accuracy*2);
   map.fitBounds(b,{maxZoom:max,padding:[24,24],animate:false});
  }
  function locate(onResult){
   const done=typeof onResult==='function'?onResult:()=>{};
   if(blocked()){done('blocked');return false;}
   const g=geo();
   if(!g||typeof g.getCurrentPosition!=='function'){done('unavailable');return false;}
   const my=++token;
   // E2.3.1: przyjęte nowe żądanie od razu usuwa poprzedni znacznik i jego timer — stara pozycja nie wisi
   // podczas oczekiwania ani po odmowie, przekroczeniu czasu czy nieaktualnym pomiarze.
   stopTimer();fix=null;removeLayer();
   setBusy(true);
   guard=setTimer(()=>{guard=null;if(my!==token)return;token++;setBusy(false);done('error',{code:3});},cfg.pendingGuardMs);
   const live=()=>my===token&&!blocked();
   try{
    g.getCurrentPosition(position=>{
     if(!live())return;
     setBusy(false);
     const c=position&&position.coords,t=now();
     if(!validCoords(c)){done('error',{code:2});return;}
     const time=fixTimeOf(position,t);
     if(t-time>cfg.maxFixAgeMs){done('old');return;}
     const acc=Number.isFinite(c.accuracy)&&c.accuracy>=0?c.accuracy:null;
     fix={lat:c.latitude,lon:c.longitude,accuracy:acc,time};
     refresh();
     if(fix)frame();
     done('ok',{accuracy:acc,approximate:!(acc!==null&&acc<=cfg.closeAccuracyM)});
    },error=>{
     if(!live())return;
     setBusy(false);
     done('error',{code:error&&error.code||0});
    },cfg.gpsOptions);
   }catch(_){if(my===token){setBusy(false);done('error',{code:0});}return false;}
   return true;
  }
  function onVisible(){if(doc.visibilityState!=='hidden')refresh();}
  doc.addEventListener('visibilitychange',onVisible);
  if(doc.defaultView)doc.defaultView.addEventListener('pageshow',onVisible);
  return Object.freeze({locate,reset:clear,clear,refresh,
   info:()=>Object.freeze({pending,state:fix?(drawn||'none'):'none',hasTimer:timer!==null,layers:layer?layer.getLayers().length:0,accuracy:fix?fix.accuracy:null})});
 }
 // Tekst dokładności (bez współrzędnych): „ok. 40 m”, „ok. 1,2 km”.
 function accuracyText(m){
  if(!Number.isFinite(m))return '';
  if(m<1000)return 'ok. '+Math.max(1,Math.round(m/(m<100?5:10))*(m<100?5:10))+' m';
  return 'ok. '+(Math.round(m/100)/10).toLocaleString('pl-PL')+' km';
 }
 const api=Object.freeze({STYLE,CONFIG,PANE,PANE_Z,CLS,BUSY_CLS,stateFor,nextChangeIn,fixTimeOf,accuracyText,createLocator});
 if(typeof module==='object'&&module.exports)module.exports=api;
 root.NTPositionMarker=api;
})(typeof window!=='undefined'?window:globalThis);
