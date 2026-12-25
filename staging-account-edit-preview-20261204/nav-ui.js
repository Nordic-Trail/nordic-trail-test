/* NORDIC TRAIL — NAV-01 / E2.1 (+E2.1.1, E2.2): kontroler sesji nawigacji i panel (createPanel).
 * Łączy GPS urządzenia z silnikiem E1.3 (nav-core.js) i tekstami panelu (nav-texts.js).
 * Nie zawiera algorytmów dopasowania — wyłącznie cykl życia sesji.
 *
 * Zasady:
 *  - jedna aktywna sesja i jeden obserwator GPS (watchPosition) — start tylko po świadomym wyborze użytkownika;
 *  - pozycje GPS wyłącznie w pamięci operacyjnej: bez pamięci przeglądarki, bez sieci, bez logów i diagnostyki;
 *  - każde zdarzenie sesji niesie token; zdarzenia spóźnione (po zakończeniu lub z poprzedniej sesji) są ignorowane;
 *  - zakończenie (przycisk, cel, zamknięcie planera, zmiana konta, wylogowanie, pagehide) zawsze:
 *    clearWatch → zatrzymanie timera → zwolnienie Wake Lock → dispose() → usunięcie warstwy pozycji → nowy token;
 *  - brak Wake Lock nigdy nie blokuje nawigacji.
 * NAV-02B.1: position() niesie też tryb odcinka (mode: 'drive' | 'walk' | null) — wyłącznie do orientacji mapy.
 * Widok (panel, znacznik, mapa) podłącza E2.2 przez hooks: render(view), position(p|null), ended(reason, ref).
 * NAV-02 A: position() otrzymuje też heading, speed (null, gdy urządzenie ich nie podaje) i timestamp pomiaru — tylko do znacznika.
 * E2.2.2: po utracie sygnału (snapshot.signal === 'lost', ta sama reguła co „Brak sygnału GPS” w panelu) ostatnia
 *  znana pozycja jest przekazywana raz jako {stale:true} (bez dokładności i bez centrowania); pierwszy pomiar przyjęty
 *  przez silnik po odzyskaniu sygnału przywraca zwykły znacznik. Ostatnia pozycja tylko w pamięci sesji.
 * NAV-02A.2 (D-1): aktualność pozycji = wiek ostatniego pomiaru przyjętego przez silnik (czas pomiaru GPS, nie odbioru).
 *  Wiek > limit (jazda 5 s, marsz 15 s; nieznany tryb i brak prędkości: 5 s), ale sygnał nie utracony (≤ 30 s, nav-core)
 *  = pozycja nieaktualna: hooks.freshness(true), position({…, aged:true}) dla pomiaru opóźnionego, panel „Pozycja sprzed X s”.
 *  Pomiar opóźniony w promieniu celu (arrivalMeters silnika) nie trafia do silnika: nieaktualny pomiar nie potwierdza
 *  dotarcia do celu i nie kończy nawigacji. nav-core.js bez zmian.
 * NAV-02A.2.1: prędkość urządzenia zapamiętywana wyłącznie z pomiaru PRZYJĘTEGO przez silnik (brak prędkości w pomiarze = brak
 *  prędkości); odczyt odrzucony lub pominięty nie zmienia stanu aktualności. Pomiar w promieniu celu kwalifikowany limitem trybu
 *  odcinka celu (tam rozstrzyga się dotarcie) — spójnie przy zmianie trybu jazda ↔ marsz.
 */
(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.NordicNavUI=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';

 const UI_CONFIG=Object.freeze({
  tickMs:1000,               // cykliczny tick także bez nowych odczytów
  followStartZoom:17,        // NAV-02C: zoom po starcie nawigacji (do sprawdzenia w terenie)
  followMaxZoom:19,          // NAV-02C: maksymalny zoom podczas nawigacji = najwyższy poziom kafli OSM; tylko tryb nawigacji
  // NAV-02A.2 D-1: limit aktualności pozycji (wiek pomiaru). Utrata sygnału > 30 s pozostaje w nav-core (signalLostSeconds).
  freshDriveSeconds:5,       // jazda
  freshWalkSeconds:15,       // marsz
  freshDriveSpeed:3,         // m/s: nieznany tryb (brak dopasowania, poza trasą) — prędkość z ostatniego PRZYJĘTEGO pomiaru ≥ 3 m/s = jazda, mniejsza = marsz
  gpsOptions:Object.freeze({enableHighAccuracy:true,maximumAge:0})
 });
 // E2.1.1: znany błąd starszego WebKit — timestamp liczony od 2001-01-01 zamiast od 1970-01-01.
 // Przesunięcie dokładnie 978 307 200 000 ms. Korekta wyłącznie wtedy, gdy po dodaniu DOKŁADNIE tego przesunięcia
 // pomiar mieści się w oknie aktualności silnika (wiek ≤ maxAgeSeconds, przyszłość ≤ maxFutureSeconds).
 // Rzeczywisty wiek pomiaru zostaje zachowany. Każdy inny odbiegający znacznik trafia do silnika bez zmian i jest odrzucany.
 const WEBKIT_2001_EPOCH_MS=978307200000;
 function correctEpoch(ts,now,coreCfg){
  if(!Number.isFinite(ts)||!Number.isFinite(now)||!coreCfg)return {ts,corrected:false};
  const fresh=t=>now-t<=coreCfg.maxAgeSeconds*1000&&t-now<=coreCfg.maxFutureSeconds*1000;
  if(fresh(ts))return {ts,corrected:false};
  const shifted=ts+WEBKIT_2001_EPOCH_MS;
  return fresh(shifted)?{ts:shifted,corrected:true}:{ts,corrected:false};
 }
 const END=Object.freeze({USER:'user',ARRIVED:'arrived',PLANNER_CLOSED:'plannerClosed',ACCOUNT_CHANGED:'accountChanged',
  SIGNED_OUT:'signedOut',PAGEHIDE:'pagehide',ERROR:'error'});
 const END_REASONS=Object.freeze(Object.values(END));

 // Szerokość kafla (m) na danej szerokości geograficznej: obwód × cos(φ) / 2^z.
 // Np. z16: równik ≈ 611 m, Sztokholm (59,3°) ≈ 312 m, Kiruna (67,9°) ≈ 230 m — im dalej na północ, tym dokładniej kafel wskazuje obszar.
 function tileWidthMeters(lat,zoom){
  if(!Number.isFinite(lat)||!Number.isFinite(zoom))return NaN;
  return 40075016.686*Math.cos(Math.max(-85.0511,Math.min(85.0511,lat))*Math.PI/180)/Math.pow(2,zoom);
 }
 // Zoom trybu nawigacji: nigdy powyżej followMaxZoom; pozostałe tryby mapy bez zmian (wywołuje tylko nav).
 function followZoom(currentZoom,cfg){
  cfg=cfg||UI_CONFIG;
  const z=Number.isFinite(currentZoom)?currentZoom:cfg.followStartZoom;
  return Math.min(z,cfg.followMaxZoom);
 }

 /* Środowisko przeglądarki. Testy podstawiają własne (symulowany GPS, zegar, timery, Wake Lock). */
 function browserEnv(win){
  win=win||(typeof window!=='undefined'?window:null);
  const nav=win&&win.navigator;
  const doc=win&&win.document;
  const geo=nav&&nav.geolocation&&typeof nav.geolocation.watchPosition==='function'?nav.geolocation:null;
  const wl=nav&&nav.wakeLock&&typeof nav.wakeLock.request==='function'?nav.wakeLock:null;
  return {
   secure:!!(win&&win.isSecureContext),
   geo:geo?{watch:(ok,err,opt)=>geo.watchPosition(ok,err,opt),clear:id=>geo.clearWatch(id)}:null,
   wakeLock:wl?{request:()=>wl.request('screen')}:null,
   now:()=>Date.now(),
   setInterval:(fn,ms)=>win.setInterval(fn,ms),
   clearInterval:id=>win.clearInterval(id),
   isVisible:()=>!doc||doc.visibilityState==='visible',
   onVisibility(cb){if(!doc)return()=>{};const h=()=>cb(doc.visibilityState==='visible');doc.addEventListener('visibilitychange',h);return()=>doc.removeEventListener('visibilitychange',h);},
   onPageHide(cb){if(!win)return()=>{};win.addEventListener('pagehide',cb);return()=>win.removeEventListener('pagehide',cb);}
  };
 }

 /* createController({core, texts, env, hooks, config})
  * hooks.render(view)        — zamrożony obiekt tekstów panelu (bez współrzędnych);
  * hooks.position(p|null)    — {lat, lon, accuracy, follow, stale} dla znacznika (tylko pamięć) albo null = usuń warstwę;
  *                             stale:true = ostatnia znana pozycja po utracie sygnału (accuracy null, follow false);
  * hooks.ended(reason, ref)  — sesja zamknięta; ref = nieprzezroczysty opis trasy do powrotu do podglądu.
  */
 function createController(opts){
  opts=opts||{};
  const core=opts.core,texts=opts.texts;
  if(!core||typeof core.buildPath!=='function'||typeof core.createTracker!=='function')throw Error('NAV-UI: brak silnika nav-core');
  if(!texts||typeof texts.panel!=='function')throw Error('NAV-UI: brak tekstów nav-texts');
  const env=opts.env||browserEnv();
  const hooks=opts.hooks||{};
  const cfg=Object.freeze({...UI_CONFIG,...(opts.config||{})});

  let token=0;                  // rośnie przy każdym starcie i zakończeniu → unieważnia spóźnione zdarzenia
  let s=null;                   // bieżąca sesja albo null
  let lastKey='';
  const stats={sessions:0,readings:0,ignoredLate:0,epochCorrected:0,renders:0,staleMarks:0,delayed:0,heldNearDestination:0}; // tylko liczniki, bez współrzędnych
  let unVis=null,unHide=null;

  function call(name,...args){const f=hooks[name];if(typeof f==='function'){try{f(...args);}catch(_){}}}
  function emitView(view){
   const key=JSON.stringify(view);
   if(key===lastKey)return;
   lastKey=key;stats.renders++;call('render',view);
  }
  function ctx(){return {phase:s.deviceIssue&&s.lastSnap&&s.lastSnap.lastFixTimestamp==null?s.deviceIssue:s.phase==='active'?'active':s.phase,
   now:env.now(),recenter:s.recenter,aged:!!s.aged};}
  // NAV-02A.2 D-1: limit aktualności (ms). Tryb z dopasowanego odcinka trasy; poza trasą i przed dopasowaniem — prędkość z ostatniego
  // przyjętego pomiaru; bez trybu i bez prędkości — limit jazdy (najkrótszy).
  function modeLimitMs(mode){return (mode==='walk'?cfg.freshWalkSeconds:cfg.freshDriveSeconds)*1000;}
  function knownMode(snap){
   return !!snap&&snap.pieceKind!==null&&snap.pieceKind!==undefined&&snap.status!=='offRoute'&&(snap.mode==='drive'||snap.mode==='walk')?snap.mode:null;
  }
  function freshLimitMs(snap){
   const known=knownMode(snap);
   const mode=known?known:typeof s.speed==='number'?(s.speed>=cfg.freshDriveSpeed?'drive':'walk'):'drive';
   return modeLimitMs(mode);
  }
  function isAged(now){
   const snap=s&&s.lastSnap;
   if(!snap||s.phase!=='active'||snap.signal!=='ok'||typeof snap.lastFixTimestamp!=='number')return false;
   return now-snap.lastFixTimestamp>freshLimitMs(snap);
  }
  function syncFresh(){
   const aged=isAged(env.now());
   if(aged!==s.aged){s.aged=aged;call('freshness',aged);}
  }
  // E2.2.2: znacznik ostatniej znanej pozycji po utracie sygnału — jednorazowo przy przejściu do stanu utraty.
  function syncStale(){
   if(!s||s.phase!=='active'||!s.pos||s.posStale||!s.lastSnap||s.lastSnap.signal!=='lost')return;
   s.posStale=true;stats.staleMarks++;
   call('position',{lat:s.pos.lat,lon:s.pos.lon,accuracy:null,follow:false,stale:true});
  }
  function render(){
   if(!s)return;
   syncStale();
   if(s.phase==='active')syncFresh();
   if(s.phase==='arrived'||s.phase==='denied'||s.phase==='unavailable'){emitView(s.frozenView);return;}
   emitView(texts.panel(s.lastSnap,ctx()));
  }

  // ---------- Wake Lock: aktywacja, automatyczne zwolnienie, ponowna próba po powrocie, zwolnienie przy końcu ----------
  function wakeAcquire(){
   if(!s)return;
   if(!env.wakeLock){s.wake='unsupported';return;}
   if(s.wake==='pending'||s.wake==='held')return;
   if(!env.isVisible()){s.wake='released';return;} // ukryta strona: przeglądarka i tak odmówi — próba po powrocie
   const my=token,sess=s;
   sess.wake='pending';
   let p;
   try{p=env.wakeLock.request();}catch(_){sess.wake='denied';return;}
   Promise.resolve(p).then(sentinel=>{
    if(my!==token||s!==sess||sess.phase!=='active'){try{sentinel&&sentinel.release();}catch(_){}return;} // sesja już zamknięta
    sess.sentinel=sentinel;sess.wake='held';
    try{sentinel.addEventListener('release',()=>{if(sess.sentinel===sentinel){sess.sentinel=null;if(sess.wake==='held')sess.wake='released';}});}catch(_){}
   },()=>{if(s===sess&&sess.wake==='pending')sess.wake='denied';});
  }
  function wakeRelease(sess){
   const w=sess.sentinel;sess.sentinel=null;sess.wake=sess.wake==='unsupported'?'unsupported':'off';
   if(w){try{const r=w.release();if(r&&typeof r.catch==='function')r.catch(()=>{});}catch(_){}}
  }

  // ---------- GPS i timery ----------
  function stopSensors(sess){
   if(sess.watchId!==null&&env.geo){try{env.geo.clear(sess.watchId);}catch(_){}}
   sess.watchId=null;
   if(sess.timer!==null){env.clearInterval(sess.timer);sess.timer=null;}
   wakeRelease(sess);
   if(sess.tracker){try{sess.tracker.dispose();}catch(_){}sess.tracker=null;}
   sess.pos=null;sess.posStale=false;
   if(sess.aged){sess.aged=false;call('freshness',false);}
   sess.speed=null;
   call('position',null); // usunięcie warstwy lokalizacji
  }
  // Odczyt → silnik. Zachowany timestamp rzeczywistego pomiaru.
  function onPosition(my,pos){
   if(my!==token||!s||s.phase!=='active'||!s.tracker){stats.ignoredLate++;return;}
   const c=pos&&pos.coords;
   if(!c){return;}
   stats.readings++;
   const now=env.now();
   // Zachowany czas rzeczywistego pomiaru. Brak zastępowania czasem odbioru (E2.1.1).
   const fixed=correctEpoch(typeof pos.timestamp==='number'?pos.timestamp:NaN,now,s.tracker.config);
   const ts=fixed.ts;
   if(fixed.corrected)stats.epochCorrected++;
   const reading={lat:c.latitude,lon:c.longitude,accuracy:c.accuracy,timestamp:ts};
   // NAV-02A.2 D-1 / NAV-02A.2.1: pomiar w promieniu celu (warunek dotarcia w silniku) kwalifikowany limitem trybu odcinka celu.
   // Opóźniony — nie trafia do silnika (brak dotarcia i brak zakończenia); nie zmienia też prędkości ani stanu aktualności.
   let nearDest=false;
   try{nearDest=core.metersBetween({lat:reading.lat,lon:reading.lon},s.destination)<=s.tracker.config.arrivalMeters;}catch(_){nearDest=false;}
   if(nearDest&&now-ts>modeLimitMs(s.destinationMode)){stats.delayed++;stats.heldNearDestination++;render();return;}
   let snap;
   try{snap=s.tracker.update(reading,now);}catch(_){return;}
   s.lastSnap=snap;
   // Odczyt przyjęty przez silnik: brak powodu odrzucenia i czas pomiaru = czas ostatniego zaakceptowanego pomiaru.
   if(snap.lastRejected===null&&snap.lastFixTimestamp===ts&&snap.status!=='arrived'){
    s.deviceIssue=null;
    s.pos={lat:reading.lat,lon:reading.lon};s.posStale=false;
    // NAV-02 A: kurs i prędkość z urządzenia (jeżeli podane) wyłącznie do wyświetlania; odczyt silnika (reading) bez zmian.
    const fin=v=>typeof v==='number'&&Number.isFinite(v)?v:null;
    // NAV-02A.2.1 A/B: prędkość tylko z przyjętego pomiaru; pomiar bez prędkości kasuje poprzednią (nieznany tryb → limit 5 s).
    s.speed=fin(c.speed)!==null&&c.speed>=0?c.speed:null;
    // NAV-02A.2 D-1: jedno źródło stanu aktualności — ten sam czas i ta sama migawka dla znacznika (aged) i panelu (s.aged);
    // późniejsza zmiana (tick) trafia do widoku przez hooks.freshness.
    const aged=isAged(now);s.aged=aged;if(aged)stats.delayed++;
    call('position',{lat:reading.lat,lon:reading.lon,accuracy:reading.accuracy,heading:fin(c.heading),speed:fin(c.speed),timestamp:ts,follow:!s.recenter,stale:false,aged,mode:knownMode(snap)});
   }
   if(snap.status==='arrived'){arrive();return;}
   render();
  }
  function onError(my,err){
   if(my!==token||!s||s.phase!=='active'){stats.ignoredLate++;return;}
   const code=err&&err.code;
   if(code===1){freeze('denied');return;}           // PERMISSION_DENIED — bez ponawiania
   if(code===2){s.deviceIssue='unavailable';render();} // POSITION_UNAVAILABLE — obserwator działa dalej
   // code 3 (TIMEOUT) — utratę sygnału rozpoznaje tick() z czasu ostatniego pomiaru
  }
  function onTick(my){
   if(my!==token||!s||s.phase!=='active'||!s.tracker){stats.ignoredLate++;return;}
   try{s.lastSnap=s.tracker.tick(env.now());}catch(_){return;}
   render();
  }
  // Stan końcowy bez GPS (cel, odmowa, brak urządzenia): panel zostaje do „Zakończ”.
  function freeze(phase){
   const view=texts.panel(s.lastSnap,{phase,now:env.now(),recenter:false});
   s.phase=phase;s.recenter=false;
   stopSensors(s);
   s.lastSnap=null; // migawka zawiera dopasowaną pozycję — usuwana razem z trackerem
   s.frozenView=view;
   token++; // spóźnione odczyty i ticki tej sesji są od teraz ignorowane
   render();
  }
  function arrive(){freeze('arrived');}

  function onVisible(visible){
   if(!s||s.phase!=='active'||!visible)return;
   wakeAcquire(); // ponowna próba po powrocie do aktywnej aplikacji
   onTick(token); // natychmiastowa kontrola aktualności (stare odczyty odrzuca silnik)
  }

  // ---------- API ----------
  function start(input,ref){
   if(s)return {ok:false,reason:'busy'};
   let path;
   try{path=core.buildPath(input);}catch(_){return {ok:false,reason:'invalidRoute'};}
   // E2.2.1: bez ani jednego wyznaczonego odcinka (same szkice/luki) nawigacja nie startuje i nie uruchamia GPS.
   if(!Array.isArray(path.pieces)||!path.pieces.some(p=>p.kind==='route'))return {ok:false,reason:'noRoutedSegment'};
   token++;stats.sessions++;lastKey='';
   const my=token;
   s={phase:'active',ref:ref===undefined?null:ref,tracker:null,watchId:null,timer:null,sentinel:null,wake:'off',
    recenter:false,lastSnap:null,deviceIssue:null,frozenView:null,pos:null,posStale:false,aged:false,speed:null,destination:path.destination||null,
    destinationMode:(()=>{const last=path.pieces&&path.pieces[path.pieces.length-1];return last&&(last.mode==='walk'||last.mode==='drive')?last.mode:'drive';})()};
   if(!unVis)unVis=env.onVisibility(onVisible);
   if(!unHide)unHide=env.onPageHide(()=>stop(END.PAGEHIDE));
   s.tracker=core.createTracker(path);
   s.lastSnap=s.tracker.snapshot();
   if(!env.secure||!env.geo){freeze('unavailable');return {ok:true,phase:'unavailable'};}
   try{s.watchId=env.geo.watch(pos=>onPosition(my,pos),err=>onError(my,err),{...cfg.gpsOptions});}
   catch(_){freeze('unavailable');return {ok:true,phase:'unavailable'};}
   s.timer=env.setInterval(()=>onTick(my),cfg.tickMs);
   wakeAcquire();
   render();
   return {ok:true,phase:'active'};
  }
  function stop(reason){
   if(!s)return false;
   const sess=s,why=END_REASONS.includes(reason)?reason:END.USER;
   token++;s=null;lastKey='';
   stopSensors(sess);
   sess.lastSnap=null;sess.frozenView=null;
   if(unVis){unVis();unVis=null;}
   if(unHide){unHide();unHide=null;}
   call('ended',why,sess.ref);
   return true;
  }
  // Ręczne przesunięcie/przybliżenie mapy przez użytkownika: wstrzymanie centrowania, nawigacja działa dalej.
  function userMovedMap(){if(!s||s.phase!=='active'||s.recenter)return;s.recenter=true;render();}
  function recenter(){if(!s||!s.recenter)return;s.recenter=false;render();}

  return Object.freeze({
   start,stop,userMovedMap,recenter,
   isActive:()=>!!s,
   following:()=>!!s&&s.phase==='active'&&!s.recenter,
   // Stan techniczny bez współrzędnych (testy, E2.2): faza, obserwator, timer, Wake Lock.
   // E2.2.2: position = 'none' | 'live' | 'stale' (bez współrzędnych).
   // NAV-02A.2: position = 'none' | 'live' | 'aged' | 'stale'.
   info:()=>Object.freeze(s?{phase:s.phase,watching:s.watchId!==null,ticking:s.timer!==null,wake:s.wake,recenter:s.recenter,hasRef:s.ref!==null,
     position:!s.pos?'none':s.posStale?'stale':s.aged?'aged':'live'}:
    {phase:'idle',watching:false,ticking:false,wake:'off',recenter:false,hasRef:false,position:'none'}),
   stats:()=>Object.freeze({...stats}),
   config:cfg
  });
 }

 /* ---------- E2.2: panel nawigacji (DOM). Tylko textContent, bez HTML z danych. ----------
  * Układ zatwierdzonej wizualizacji: [dystans  czas] / [● status]  |  [Zakończ]; nad panelem „Wróć do pozycji” (stan D).
  * Dopisek „+ luka 340 m” wyświetlany mniejszą czcionką obok dystansu (jak czas), żeby nie łamać wiersza 27 px.
  */
 function createPanel(doc,host){
  const make=(tag,cls,attrs)=>{const n=doc.createElement(tag);if(cls)n.className=cls;for(const k in attrs||{})n.setAttribute(k,attrs[k]);return n;};
  const dock=make('div','nt-nav-dock',{id:'nt-nav-dock'});dock.hidden=true;
  const recenter=make('button','nt-nav-recenter',{type:'button',id:'nt-nav-recenter'});recenter.hidden=true;
  const panel=make('section','nt-nav-panel',{id:'nt-nav-panel','aria-label':'Nawigacja'});
  const info=make('div','nt-nav-info');
  const row=make('div','nt-nav-row');
  const dist=make('span','nt-nav-distance'),extra=make('span','nt-nav-extra'),time=make('span','nt-nav-time');
  const status=make('div','nt-nav-status');
  const dot=make('span','nt-nav-dot',{'aria-hidden':'true'}),statusText=make('span','nt-nav-status-text');
  const live=make('span','nt-nav-live',{role:'status','aria-live':'polite','aria-atomic':'true'}); // tylko zmiana stanu (nie licznik co sekundę)
  const end=make('button','nt-nav-end',{type:'button',id:'nt-nav-end'});
  row.append(dist,extra,time);status.append(dot,statusText);info.append(row,status,live);panel.append(info,end);dock.append(recenter,panel);
  host.appendChild(dock);
  let lastState='';
  function render(v){
   if(!v)return;
   dock.hidden=false;
   panel.dataset.state=v.state;
   const parts=String(v.distance||'').split(' + ');
   dist.textContent=parts[0]||'';
   extra.textContent=parts.length>1?'+ '+parts.slice(1).join(' + '):'';extra.hidden=parts.length<2;
   time.textContent=v.time||'';time.hidden=!v.time;
   dot.hidden=!v.dot;
   statusText.textContent=v.status||'';
   end.textContent=v.end;end.setAttribute('aria-label',v.endAria);
   recenter.textContent=v.recenter;recenter.hidden=!v.showRecenter;
   if(v.state!==lastState){lastState=v.state;live.textContent=(v.distance?v.distance+'. ':'')+(v.status||'');}
  }
  function hide(){dock.hidden=true;recenter.hidden=true;lastState='';live.textContent='';}
  function destroy(){dock.remove();}
  return Object.freeze({dock,panel,end,recenter,render,hide,destroy});
 }

 return Object.freeze({UI_CONFIG,END,WEBKIT_2001_EPOCH_MS,correctEpoch,createController,createPanel,browserEnv,tileWidthMeters,followZoom});
});
