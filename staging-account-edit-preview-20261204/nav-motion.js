/* NORDIC TRAIL — NAV-02 A: płynny znacznik pozycji i kierunek ruchu (logika bez DOM i bez Leaflet).
 *
 * Zasady:
 *  - wyłącznie warstwa wyświetlania: dane przekazywane silnikowi NAV-01 (nav-core.js) nie są zmieniane;
 *  - interpolacja tylko pomiędzy przyjętymi pomiarami: odcinek od WYŚWIETLANEJ pozycji do ostatniego pomiaru,
 *    nigdy poza ostatni pomiar (brak ekstrapolacji); nowy pomiar może zastąpić cel przed jego osiągnięciem;
 *  - pozycje i kierunki tylko w pamięci, bez zapisu i bez sieci;
 *  - wszystkie progi w jednym miejscu (CONFIG) — strojenie po testach terenowych bez zmiany mechanizmu.
 * Czas: `now` = zegar odbioru (performance.now() w przeglądarce, ms). Prędkość z pozycji liczona z czasów pomiarów GPS.
 * Kurs: stopnie, 0 = północ, zgodnie z ruchem wskazówek zegara (jak coords.heading).
 */
(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.NordicNavMotion=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';

 const CONFIG=Object.freeze({
  // Interpolacja pozycji: czas odcinka = średnia krocząca odstępów między przyjętymi pomiarami × factor, w granicach [minMs, maxMs].
  emaAlpha:0.3, factor:1.0, minMs:400, maxMs:1200, initMs:1000,
  snapGapMs:3000,          // przerwa między pomiarami > 3 s → przeskok bez animacji (bez fikcyjnej drogi)
  snapMeters:120,          // przesunięcie > 120 m (≈ 3 s × 40 m/s) → przeskok bez animacji
  // Ruch / postój
  startSpeed:1.0,          // m/s (3,6 km/h): włączenie ruchu przy prędkości z urządzenia …
  startCount:2,            // … w 2 kolejnych pomiarach
  stopSpeed:0.5,           // m/s: poniżej …
  stopMs:3000,             // … przez 3 s = postój
  windowMaxMs:20000,       // okno adaptacyjne 1–20 s (brak coords.speed)
  windowMinMeters:8,       // przesunięcie w oknie ≥ max(8 m, 1,5 × dokładność)
  windowAccFactor:1.5,
  windowStartCount:3,      // włączenie ruchu z okna: 3 kolejne pomiary z prędkością ≥ startSpeed …
  windowBearingDeg:45,
  windowFastMs:3000,       // przesunięcie ≥ progu w ≤ 3 s = ruch pojazdu (bez czekania na pełne okno)     // … i kierunkiem zgodnym w granicach 45° (dryf GPS nie ma stałego kierunku)
  windowStopMs:5000,       // brak przesunięcia w oknie przez 5 s = postój
  // Kierunek
  headingMaxAccuracy:25,   // m: gorsza dokładność nie zmienia kierunku
  deviceHeadingMinSpeed:1.5, // m/s: coords.heading używany od 1,5 m/s
  tauFast:0.25, tauMid:0.5, tauSlow:1.5, // s: wygładzanie kursu dla ≥ 5 m/s, 2–5 m/s, < 2 m/s
  fastSpeed:5, midSpeed:2,
  deadbandDrive:2, deadbandWalk:6, deadbandSpeed:2, // °: strefa martwa (≥ 2 m/s / wolniej)
  outlierSlowDeg:90, outlierSlowSpeed:3,     // zmiana > 90° przy < 3 m/s wymaga potwierdzenia
  outlierRateDegS:60, outlierFastSpeed:15,   // > 60°/s przy ≥ 15 m/s wymaga potwierdzenia
  confirmDeg:30,           // potwierdzenie: kolejny kurs w promieniu 30° od oczekującego
  holdMs:120000,           // postój: strzałka z ostatnim kierunkiem przez 120 s, potem niebieska kropka
  holdMinMovingMs:10000,   // kierunek „wiarygodny” do zachowania na postoju dopiero po ≥ 10 s ruchu (krótki fałszywy ruch → kropka)
  expireMs:10000,          // ruch bez wiarygodnej aktualizacji kierunku przez 10 s → kropka
  settleDeg:0.1,
  zeroSegmentMeters:0.001, // NAV-02A.1: odcinek krótszy niż 1 mm nie jest animowany (pozycja bez zmian → pętla może stanąć)
  // Filtr postoju (wyłącznie wizualny)
  stillFilterMeters:4,     // przy potwierdzonym postoju przesunięcia < 4 m nie ruszają znacznika
  stillDeviceSpeed:0.3,    // potwierdzenie: coords.speed < 0,3 m/s …
  stillCount:3,            // … w 3 kolejnych pomiarach, albo:
  stillWindowMs:20000,     // wszystkie pomiary z 20 s w promieniu max(3 m, 0,3 × dokładność), 3 razy z rzędu
  stillRadiusMin:3, stillRadiusAccFactor:0.3,
  // NAV-02C: widoczna strzałka 28 px przy z12 … 36 px przy z16, liniowo; poza zakresem wartości graniczne
  arrowMinZoom:12, arrowMaxZoom:16, arrowMinPx:28, arrowMaxPx:36
 });

 const R_EARTH=6371008.8, D2R=Math.PI/180;
 function meters(a,b){
  const k=Math.cos((a.lat+b.lat)/2*D2R);
  return Math.hypot((b.lon-a.lon)*D2R*R_EARTH*k,(b.lat-a.lat)*D2R*R_EARTH);
 }
 function bearing(a,b){
  const k=Math.cos((a.lat+b.lat)/2*D2R),e=(b.lon-a.lon)*k,n=b.lat-a.lat;
  return ((Math.atan2(e,n)/D2R)+360)%360;
 }
 // Najkrótsza różnica kątów (−180, 180]: 359° → 1° = +2°.
 function angleDiff(to,from){return ((to-from)%360+540)%360-180;}
 function lerp(a,b,s){return {lat:a.lat+(b.lat-a.lat)*s,lon:a.lon+(b.lon-a.lon)*s};}
 function arrowSize(zoom,cfg){
  cfg=cfg||CONFIG;
  const z=Number.isFinite(zoom)?Math.max(cfg.arrowMinZoom,Math.min(cfg.arrowMaxZoom,zoom)):cfg.arrowMaxZoom;
  return cfg.arrowMinPx+(cfg.arrowMaxPx-cfg.arrowMinPx)*(z-cfg.arrowMinZoom)/(cfg.arrowMaxZoom-cfg.arrowMinZoom);
 }
 const num=v=>typeof v==='number'&&Number.isFinite(v);

 function createMotion(overrides){
  const cfg=Object.freeze({...CONFIG,...(overrides||{})});
  let st;
  function reset(){
   st={hist:[],disp:null,seg:null,ema:null,lastRecv:null,snapNext:true,target:null,accuracy:null,speed:null,
    moving:false,movCount:0,stopSince:null,lastHit:null,lastBrg:null,movingSince:null,stoppedAt:null,stillCount:0,still:false,frozen:null,
    hTarget:null,hFrom:null,hSeg:null,hDisp:null,hLast:null,pending:null,lastFrame:null,stale:false};
  }
  reset();
  function dispAt(now){
   if(!st.seg)return st.disp;
   const s=Math.min(1,(now-st.seg.t0)/st.seg.d);
   return lerp(st.seg.from,st.seg.to,s);
  }
  function headingInterp(now){
   if(st.hTarget===null)return null;
   if(!st.hSeg)return st.hTarget;
   const s=Math.min(1,(now-st.hSeg.t0)/st.hSeg.d);
   return st.hFrom+(st.hTarget-st.hFrom)*s;
  }
  function clearHeading(){st.hTarget=st.hFrom=st.hSeg=st.hDisp=st.hLast=st.pending=null;}
  function tau(){const v=st.speed||0;return v>=cfg.fastSpeed?cfg.tauFast:v>=cfg.midSpeed?cfg.tauMid:cfg.tauSlow;}

  // Przyjęty pomiar: {lat, lon, accuracy, heading?, speed?, timestamp?}. Zwraca opis odcinka (bez historii).
  function fix(r,now){
   if(!r||!num(r.lat)||!num(r.lon))return null;
   const acc=num(r.accuracy)&&r.accuracy>=0?r.accuracy:cfg.headingMaxAccuracy;
   const t=num(r.timestamp)?r.timestamp:now;
   const cur={lat:r.lat,lon:r.lon,acc,t};
   st.stale=false;
   const h=st.hist;
   while(h.length&&(t-h[0].t>cfg.windowMaxMs+5000||h[0].t>t))h.shift();
   // ---- prędkość: coords.speed albo najkrótsze okno (1–20 s) z przesunięciem ≥ max(8 m, 1,5 × dokładność)
   const vDev=num(r.speed)&&r.speed>=0?r.speed:null;
   let hit=null;
   const R=Math.max(cfg.windowMinMeters,cfg.windowAccFactor*acc);
   for(let i=h.length-1;i>=0;i--){
    const dt=(t-h[i].t)/1000;
    if(dt>cfg.windowMaxMs/1000)break;
    if(dt<=0)continue;
    const d=meters(h[i],cur);
    if(d>=R){hit={v:d/dt,brg:bearing(h[i],cur),dt};break;}
   }
   // Pełne okno (≈ 20 s): przesunięcie względem pomiaru sprzed 18–20 s.
   let full=null;
   for(let i=0;i<h.length;i++){const dt=(t-h[i].t)/1000;if(dt<=cfg.windowMaxMs/1000&&dt>=0.9*cfg.windowMaxMs/1000){full=meters(h[i],cur);}else if(dt<0.9*cfg.windowMaxMs/1000)break;}
   const v=vDev!==null?vDev:hit?hit.v:null;
   st.speed=v;
   // ---- ruch / postój
   const wasMoving=st.moving;
   if(vDev!==null){
    st.movCount=vDev>=cfg.startSpeed?st.movCount+1:0;
    if(!st.moving&&st.movCount>=cfg.startCount)st.moving=true;
    if(vDev<cfg.stopSpeed){if(st.stopSince===null)st.stopSince=now;}else st.stopSince=null;
    if(st.moving&&st.stopSince!==null&&now-st.stopSince>=cfg.stopMs)st.moving=false;
   }else{
    // Ruch bez prędkości z urządzenia: szybkie przesunięcie (okno ≤ 3 s) albo przesunięcie w pełnym oknie 18–20 s,
    // w obu przypadkach ≥ max(8 m, 1,5 × dokładność) i ze zgodnym kierunkiem. Dryf GPS rzadko spełnia oba warunki.
    const ok=!!hit&&(hit.dt<=cfg.windowFastMs/1000||(full!==null&&full>=R))&&(st.lastBrg===null||Math.abs(angleDiff(hit.brg,st.lastBrg))<=cfg.windowBearingDeg);
    st.movCount=ok?st.movCount+1:0;
    st.lastBrg=hit?hit.brg:null;
    if(ok)st.lastHit=now;
    if(!st.moving&&st.movCount>=cfg.windowStartCount)st.moving=true;
    if(st.moving&&(st.lastHit===null||now-st.lastHit>=cfg.windowStopMs))st.moving=false;
   }
   if(!wasMoving&&st.moving)st.movingSince=now;
   if(wasMoving&&!st.moving){st.stoppedAt=now;if(st.movingSince===null||now-st.movingSince<cfg.holdMinMovingMs)clearHeading();}
   if(st.moving)st.stoppedAt=null;
   // ---- potwierdzony postój (filtr 4 m): pozytywny dowód, inaczej filtr wyłączony
   let stillNow=false;
   if(vDev!==null)stillNow=vDev<cfg.stillDeviceSpeed;
   else{
    const rad=Math.max(cfg.stillRadiusMin,cfg.stillRadiusAccFactor*acc);
    const win=h.filter(p=>t-p.t<=cfg.stillWindowMs);
    stillNow=win.length>0&&t-win[0].t>=cfg.stillWindowMs*0.9&&win.every(p=>meters(p,cur)<rad);
   }
   st.stillCount=stillNow&&!st.moving?st.stillCount+1:0;
   const still=st.stillCount>=cfg.stillCount;
   if(!still)st.frozen=null;
   h.push(cur);
   // ---- kandydat kursu
   const hasPrev=st.lastRecv!==null;
   const dtRecv=hasPrev?now-st.lastRecv:null;
   if(st.moving&&acc<=cfg.headingMaxAccuracy){
    let cand=null;
    if(num(r.heading)&&vDev!==null&&vDev>=cfg.deviceHeadingMinSpeed)cand=((r.heading%360)+360)%360;
    else if(hit)cand=hit.brg;
    if(cand!==null)acceptHeading(cand,v||0,dtRecv,now);
   }
   if(st.moving&&st.hLast!==null&&now-st.hLast>cfg.expireMs)clearHeading();
   // ---- odcinek pozycji
   let target={lat:r.lat,lon:r.lon};
   if(still){
    if(!st.frozen)st.frozen=st.target||target;
    if(meters(st.frozen,target)<cfg.stillFilterMeters)target=st.frozen;
    else{st.frozen=null;st.stillCount=0;}
   }
   if(hasPrev&&dtRecv<=cfg.snapGapMs)st.ema=st.ema===null?dtRecv:st.ema+cfg.emaAlpha*(dtRecv-st.ema);
   const d=Math.min(cfg.maxMs,Math.max(cfg.minMs,cfg.factor*(st.ema===null?cfg.initMs:st.ema)));
   const from=dispAt(now);
   const snap=st.snapNext||!from||(hasPrev&&dtRecv>cfg.snapGapMs)||meters(from,target)>cfg.snapMeters;
   if(snap){
    st.disp=target;st.seg=null;st.snapNext=false;
    if(st.hTarget!==null){st.hSeg=null;st.hDisp=st.hTarget;}
   }else if(meters(from,target)<cfg.zeroSegmentMeters){
    // NAV-02A.1: identyczny pomiar lub pozycja zamrożona filtrem postoju — bez odcinka zerowej długości.
    // Kurs (hSeg) wygładzany niezależnie; następny rzeczywisty ruch tworzy zwykły odcinek.
    st.disp=from;st.seg=null;
    if(st.hSeg&&st.hSeg.t0===now)st.hSeg.d=d;
   }else{
    st.disp=from;st.seg={from,to:target,t0:now,d};
    if(st.hSeg&&st.hSeg.t0===now)st.hSeg.d=d;
   }
   st.target=target;st.accuracy=acc;st.lastRecv=now;
   return {snap,d,animated:!!st.seg,target:{lat:target.lat,lon:target.lon},frozen:!!st.frozen&&target===st.frozen};
  }
  function acceptHeading(cand,v,dtRecv,now){
   const base=headingInterp(now);
   if(base===null){st.hFrom=st.hTarget=st.hDisp=cand;st.hSeg=null;st.hLast=now;st.pending=null;return;}
   const delta=angleDiff(cand,base);
   const dts=Math.max(0.2,(dtRecv||1000)/1000);
   const outlier=(v<cfg.outlierSlowSpeed&&Math.abs(delta)>cfg.outlierSlowDeg)||(v>=cfg.outlierFastSpeed&&Math.abs(delta)/dts>cfg.outlierRateDegS);
   if(outlier){
    if(st.pending!==null&&Math.abs(angleDiff(cand,st.pending))<=cfg.confirmDeg)st.pending=null; // potwierdzony
    else{st.pending=cand;return;}
   }else st.pending=null;
   st.hLast=now;
   if(Math.abs(delta)<(v>=cfg.deadbandSpeed?cfg.deadbandDrive:cfg.deadbandWalk))return;
   st.hFrom=base;st.hTarget=base+delta;st.hSeg={t0:now,d:cfg.initMs};
  }
  // Utrata sygnału: szara kropka w ostatniej znanej pozycji, bez kierunku i bez animacji.
  function stale(now,p){
   const at=p&&num(p.lat)&&num(p.lon)?{lat:p.lat,lon:p.lon}:st.target;
   const keep={ema:st.ema};
   reset();st.ema=keep.ema;
   st.stale=true;st.disp=at;st.target=at;
  }
  // Powrót do widocznej strony: następny pomiar przeskokiem, bieżący odcinek kończony od razu.
  function discontinuity(){
   st.snapNext=true;
   if(st.seg){st.disp=st.seg.to;st.seg=null;}
   if(st.hTarget!==null){st.hSeg=null;st.hDisp=st.hTarget;}
  }
  function frame(now){
   if(!st.disp)return null;
   let pos=st.disp,active=false;
   if(st.seg){
    const s=(now-st.seg.t0)/st.seg.d;
    if(s>=1){st.disp=st.seg.to;st.seg=null;pos=st.disp;}
    else{pos=lerp(st.seg.from,st.seg.to,Math.max(0,s));active=true;}
   }
   if(!st.moving&&st.stoppedAt!==null&&st.hTarget!==null&&now-st.stoppedAt>cfg.holdMs)clearHeading();
   let rotation=null;
   if(st.hTarget!==null){
    const hi=headingInterp(now);
    if(st.hSeg&&now-st.hSeg.t0>=st.hSeg.d)st.hSeg=null;
    const dt=st.lastFrame===null?0:Math.min(0.1,Math.max(0,(now-st.lastFrame)/1000));
    if(st.hDisp===null)st.hDisp=hi;
    else st.hDisp+= (hi-st.hDisp)*(1-Math.exp(-dt/tau()));
    if(Math.abs(hi-st.hDisp)<cfg.settleDeg&&!st.hSeg)st.hDisp=hi;
    else active=true;
    rotation=st.hDisp;
   }
   st.lastFrame=active?now:null;
   const state=st.stale?'stale':rotation!==null?(st.moving?'moving':'held'):'none';
   return {lat:pos.lat,lon:pos.lon,accuracy:st.accuracy,rotation,heading:rotation===null?null:((rotation%360)+360)%360,state,active};
  }
  function displayed(now){const p=dispAt(now);return p?{lat:p.lat,lon:p.lon}:null;}
  return Object.freeze({fix,stale,discontinuity,frame,displayed,reset,config:cfg,
   info:()=>Object.freeze({moving:st.moving,still:st.stillCount>=cfg.stillCount,frozen:!!st.frozen,speed:st.speed,ema:st.ema,
    hasHeading:st.hTarget!==null,pending:st.pending!==null,stale:st.stale,animating:!!st.seg})});
 }
 return Object.freeze({CONFIG,createMotion,arrowSize,meters,bearing,angleDiff});
});
