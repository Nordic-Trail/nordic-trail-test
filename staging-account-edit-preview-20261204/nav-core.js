/* NORDIC TRAIL — NAV-01 / E1: silnik nawigacji (czysta logika).
 * Bez interfejsu, bez dostępu do GPS, bez kafli mapowych, bez sieci i bez pamięci przeglądarki.
 * Pozycje GPS istnieją wyłącznie w pamięci obiektu trackera i są usuwane przez reset()/dispose().
 * Geometria trasy NIE potwierdza legalności ani przejezdności drogi.
 */
(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.NordicNavCore=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';

 // Parametry startowe — konfigurowalne, wymagają testów terenowych.
 const NAV_CONFIG=Object.freeze({
  maxAccuracyMeters:50,          // odczyt o dokładności > 50 m jest odrzucany
  maxAgeSeconds:30,              // odczyt starszy niż 30 s jest odrzucany
  maxFutureSeconds:5,            // tolerancja zegara: odczyt „z przyszłości” > 5 s jest odrzucany
  signalLostSeconds:30,          // brak prawidłowego odczytu przez 30 s = brak sygnału GPS
  offRouteDriveMeters:50,        // zejście z trasy samochodowej: max(50 m, 1,5 × dokładność)
  offRouteWalkMeters:30,         // zejście z trasy pieszej: max(30 m, 1,5 × dokładność)
  offRouteAccuracyFactor:1.5,
  offRouteConfirmReadings:3,     // 3 kolejne prawidłowe odczyty ponad progiem
  rejoinMeters:25,               // powrót na trasę poniżej 25 m
  arrivalMeters:30,              // cel: odległość ≤ 30 m …
  arrivalMinProgress:0.95,       // … oraz postęp ≥ 95%
  gapJoinMeters:50,              // przerwa ≤ 50 m między punktem a trasą OSM = łącznik (próg planera)
  driveSpeedKmh:50,              // czas orientacyjny, gdy brak timeSeconds z Valhalla
  walkSpeedKmh:4,
  driveMaxSpeedKmh:140,          // okno dopasowania (ochrona przed przeskokiem)
  walkMaxSpeedKmh:20,
  windowBaseMeters:100,          // stała część okna do przodu
  windowBackMeters:30,           // tolerancja cofnięcia (szum GPS)
  tieMeters:5                    // kandydaci w tej odległości od najlepszego traktowani jako równorzędni
 });

 const R_EARTH=6371008.8,RAD=Math.PI/180;
 const MODES=['drive','walk'];
 const PROGRESS_CAP=0.99; // przed potwierdzonym celem postęp nigdy nie osiąga 100%
 const STATUS=Object.freeze({ON_ROUTE:'onRoute',OFF_ROUTE:'offRoute',NO_SIGNAL:'noSignal',GAP:'gap',SKETCH:'sketch',ARRIVED:'arrived'});

 function fail(msg){throw Error('NAV: '+msg);}
 function coord(p){
  if(!p||typeof p!=='object'||typeof p.lat!=='number'||typeof p.lon!=='number'||
   !Number.isFinite(p.lat)||!Number.isFinite(p.lon)||Math.abs(p.lat)>90||Math.abs(p.lon)>180)fail('nieprawidłowe współrzędne');
  return {lat:p.lat,lon:p.lon};
 }
 function meters(a,b){
  const dy=(b.lat-a.lat)*RAD,dx=(b.lon-a.lon)*RAD;
  const h=Math.sin(dy/2)**2+Math.cos(a.lat*RAD)*Math.cos(b.lat*RAD)*Math.sin(dx/2)**2;
  return R_EARTH*2*Math.atan2(Math.sqrt(Math.max(0,h)),Math.sqrt(Math.max(0,1-h)));
 }
 // Rzut punktu na odcinek a→b w lokalnym układzie metrycznym (wystarczający dla krótkich krawędzi).
 function project(p,a,b){
  const k=Math.cos(((a.lat+b.lat)/2)*RAD);
  const bx=(b.lon-a.lon)*RAD*R_EARTH*k,by=(b.lat-a.lat)*RAD*R_EARTH;
  const px=(p.lon-a.lon)*RAD*R_EARTH*k,py=(p.lat-a.lat)*RAD*R_EARTH;
  const len2=bx*bx+by*by;
  let t=len2>0?(px*bx+py*by)/len2:0;
  t=Math.max(0,Math.min(1,t));
  const at={lat:a.lat+(b.lat-a.lat)*t,lon:a.lon+(b.lon-a.lon)*t};
  return {t,at,dist:Math.hypot(px-bx*t,py-by*t)};
 }

 function mergeConfig(overrides){
  const out={...NAV_CONFIG};
  if(overrides!==undefined){
   if(!overrides||typeof overrides!=='object'||Array.isArray(overrides))fail('nieprawidłowa konfiguracja');
   for(const key of Object.keys(overrides)){
    if(!Object.prototype.hasOwnProperty.call(NAV_CONFIG,key))fail('nieznany parametr '+key);
    const v=overrides[key];
    if(typeof v!=='number'||!Number.isFinite(v)||v<0)fail('nieprawidłowa wartość '+key);
    out[key]=v;
   }
  }
  if(out.offRouteConfirmReadings<1||out.arrivalMinProgress>1||out.driveSpeedKmh<=0||out.walkSpeedKmh<=0)fail('nieprawidłowa konfiguracja');
  return Object.freeze(out);
 }

 /* buildPath — przebieg nawigacji z istniejącej geometrii planera (model danych bez zmian).
  * input.segments   — wynik NordicRoutingCore.displaySegments(trip, routes) (jak segments() w planerze);
  * input.manualGaps — szkice ręczne w formacie zapisu: [{segmentKey, side:'start'|'end', via:[{lat,lon}]}];
  * input.routes     — opcjonalnie surowy bufor tras (routes[key].timeSeconds z Valhalla, gdy dostępny).
  * Wynik: elementy w kolejności jazdy: route (OSM), join (≤ gapJoinMeters), sketch (szkic ręczny), gap (luka).
  * Luki NIE są łączone drogą — mają tylko długość w linii prostej (dolna granica, dystans niepełny).
  */
 function buildPath(input,configOverrides){
  const cfg=mergeConfig(configOverrides);
  if(!input||typeof input!=='object'||!Array.isArray(input.segments))fail('brak odcinków trasy');
  const segs=input.segments;
  if(!segs.length)fail('trasa wymaga co najmniej dwóch punktów');
  if(segs.length>100)fail('zbyt wiele odcinków');
  const gaps=Object.create(null);
  if(input.manualGaps!==undefined&&input.manualGaps!==null){
   if(!Array.isArray(input.manualGaps)||input.manualGaps.length>200)fail('nieprawidłowe szkice ręczne');
   for(const g of input.manualGaps){
    if(!g||typeof g.segmentKey!=='string'||!['start','end'].includes(g.side)||!Array.isArray(g.via)||g.via.length>20)fail('nieprawidłowy szkic ręczny');
    gaps[g.segmentKey+'|'+g.side]=g.via.map(coord);
   }
  }
  const routes=input.routes&&typeof input.routes==='object'?input.routes:null;
  const pieces=[];
  const push=(kind,mode,segmentIndex,points,extra)=>{
   const pts=[];
   for(const p of points){const c=coord(p);const last=pts[pts.length-1];if(!last||last.lat!==c.lat||last.lon!==c.lon)pts.push(c);}
   if(pts.length<2)return;
   pieces.push({kind,mode,segmentIndex,points:pts,...extra});
  };
  segs.forEach((s,i)=>{
   if(!s||!MODES.includes(s.mode)||!Array.isArray(s.points))fail('nieprawidłowy odcinek '+(i+1));
   const from=coord(s.from),to=coord(s.to);
   if(s.status!=='routed'||s.points.length<2){push('gap',s.mode,i,[from,to],{reason:'draft'});return;}
   const pts=s.points.map(coord),first=pts[0],last=pts[pts.length-1];
   const side=(which,a,b)=>{
    const d=meters(a,b);
    if(d===0)return;
    if(d<=cfg.gapJoinMeters){push('join',s.mode,i,[a,b]);return;}
    const via=s.mode==='walk'?gaps[s.key+'|'+which]:null;
    // Szkic zapisany jako [koniec trasy OSM, …via, punkt]; w kierunku jazdy po stronie startu — odwrotnie.
    if(via)push('sketch',s.mode,i,which==='start'?[a,...via.slice().reverse(),b]:[a,...via,b]);
    else push('gap',s.mode,i,[a,b],{reason:'endpoint'});
   };
   side('start',from,first);
   const t=routes&&routes[s.key]&&Number.isFinite(routes[s.key].timeSeconds)&&routes[s.key].timeSeconds>=0?routes[s.key].timeSeconds:null;
   push('route',s.mode,i,pts,{timeSeconds:t});
   side('end',last,to);
  });
  if(!pieces.length)fail('trasa nie ma długości');
  // Odległości skumulowane wzdłuż całego przebiegu (luki liczone w linii prostej).
  let s=0;
  const edges=[];
  pieces.forEach((p,pi)=>{
   p.start=s;p.cum=[s];
   for(let k=1;k<p.points.length;k++){
    const len=meters(p.points[k-1],p.points[k]);
    if(p.kind!=='gap')edges.push({piece:pi,a:p.points[k-1],b:p.points[k],s0:s,len});
    s+=len;p.cum.push(s);
   }
   p.end=s;p.length=p.end-p.start;
   if(p.kind==='route'&&p.timeSeconds!==null)p.secondsPerMeter=p.length>0?p.timeSeconds/p.length:0;
  });
  const destination=coord(segs[segs.length-1].to);
  const grid=buildGrid(edges);
  const count=k=>pieces.filter(p=>p.kind===k).length;
  return Object.freeze({
   pieces,edges,grid,totalMeters:s,destination,start:coord(segs[0].from),
   gapCount:count('gap'),sketchCount:count('sketch'),
   complete:count('gap')===0,
   valhallaTime:pieces.filter(p=>p.kind==='route').every(p=>p.timeSeconds!==null),
   config:cfg
  });
 }

 // Siatka przestrzenna (~250 m) krawędzi do wyszukiwania globalnego; tylko geometria trasy, bez pozycji GPS.
 const CELL_M=250;
 function buildGrid(edges){
  const lat0=edges.length?edges[0].a.lat:0;
  const dLat=CELL_M/(R_EARTH*RAD),dLon=dLat/Math.max(0.05,Math.cos(lat0*RAD));
  const cells=new Map();
  edges.forEach((e,i)=>{
   const y0=Math.floor(Math.min(e.a.lat,e.b.lat)/dLat),y1=Math.floor(Math.max(e.a.lat,e.b.lat)/dLat);
   const x0=Math.floor(Math.min(e.a.lon,e.b.lon)/dLon),x1=Math.floor(Math.max(e.a.lon,e.b.lon)/dLon);
   for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){const k=y+':'+x;let c=cells.get(k);if(!c)cells.set(k,c=[]);c.push(i);}
  });
  return {dLat,dLon,cells,cellMeters:CELL_M};
 }
 // Indeksy krawędzi w promieniu ring komórek od punktu (pierścień ring lub cały kwadrat, gdy full).
 function gridEdges(grid,p,ring,full){
  const cy=Math.floor(p.lat/grid.dLat),cx=Math.floor(p.lon/grid.dLon),out=new Set();
  for(let y=cy-ring;y<=cy+ring;y++)for(let x=cx-ring;x<=cx+ring;x++){
   if(!full&&Math.abs(y-cy)!==ring&&Math.abs(x-cx)!==ring)continue;
   const c=grid.cells.get(y+':'+x);if(c)for(const i of c)out.add(i);
  }
  return out;
 }
 // Pierwsza krawędź, która kończy się nie wcześniej niż s (krawędzie uporządkowane wzdłuż przebiegu).
 function firstEdgeFrom(edges,s){
  let lo=0,hi=edges.length;
  while(lo<hi){const m=(lo+hi)>>1;if(edges[m].s0+edges[m].len<s)lo=m+1;else hi=m;}
  return lo;
 }
 function pieceAt(path,s){
  const ps=path.pieces;
  for(let i=0;i<ps.length;i++)if(s<ps[i].end||i===ps.length-1)return i;
  return ps.length-1;
 }
 // Pozostały dystans i czas od pozycji s (m wzdłuż przebiegu).
 function remainingFrom(path,s,cfg){
  let known=0,gap=0,seconds=0,estimated=false;
  for(const p of path.pieces){
   const part=Math.max(0,p.end-Math.max(s,p.start));
   if(part<=0)continue;
   if(p.kind==='gap')gap+=part;else known+=part;
   if(p.kind==='route'&&p.secondsPerMeter!==undefined)seconds+=part*p.secondsPerMeter;
   else{seconds+=part/((p.mode==='drive'?cfg.driveSpeedKmh:cfg.walkSpeedKmh)/3.6);estimated=true;}
  }
  return {known,gap,seconds,estimated};
 }

 /* createTracker — dopasowanie odczytów GPS do przebiegu.
  * update(reading, now): reading={lat, lon, accuracy (m), timestamp (ms)}; now w ms (domyślnie Date.now()).
  * tick(now): kontrola utraty sygnału bez nowego odczytu.
  * Zwraca migawkę stanu. Pozycje tylko w pamięci; reset()/dispose() je usuwa.
  */
 function createTracker(path,configOverrides){
  if(!path||!Array.isArray(path.pieces)||!Array.isArray(path.edges))fail('brak przebiegu trasy');
  const cfg=configOverrides===undefined?path.config:mergeConfig({...pickOverrides(path.config),...configOverrides});
  let st,disposed=false;
  function fresh(){
   return {status:STATUS.NO_SIGNAL,signal:'waiting',s:null,lastFix:null,lastAcceptedAt:null,
    exceed:0,offRoute:false,inGap:false,arrived:false,lastRejected:null,distance:null,matched:null,pieceIndex:null,accuracy:null,direct:null,gapDist:null,fixes:0,anchor:null,excursion:false,confirmed:false};
  }
  st=fresh();
  const threshold=(mode,acc)=>Math.max(mode==='drive'?cfg.offRouteDriveMeters:cfg.offRouteWalkMeters,cfg.offRouteAccuracyFactor*acc);
  const maxSpeed=mode=>(mode==='drive'?cfg.driveMaxSpeedKmh:cfg.walkMaxSpeedKmh)/3.6;
  let continuityBack=0;
  // E1.3: dowód ruchu = przemieszczenie GPS od ostatniego dopasowanego odczytu + dokładność + tolerancja.
  // (Bez dokładności dopasowanie przy szumie i rzadkich odczytach zostaje w tyle — sprawdzone testami ósemki i pętli.)
  const evidenceFrom=(p,acc)=>st.anchor?meters(st.anchor.p,p)+Math.max(st.anchor.acc,acc)+cfg.tieMeters:Infinity;
  // E1.3: trasa „ze startem przy mecie” (pętla): cel wymaga wcześniejszego oddalenia się od mety.
  const maxRouteFromDestination=path.edges.reduce((m,e)=>Math.max(m,meters(e.a,path.destination),meters(e.b,path.destination)),0);
  const excursionMeters=Math.min(maxRouteFromDestination/2,cfg.arrivalMeters);
  const needsExcursion=meters(path.start,path.destination)<=cfg.arrivalMeters;

  const cand=(e,p)=>{const pr=project(p,e.a,e.b);return {s:e.s0+pr.t*e.len,dist:pr.dist,at:pr.at,piece:e.piece,s0:e.s0,s1:e.s0+e.len};};
  // Kandydaci w oknie wzdłuż przebiegu [lo, hi] (wyszukiwanie binarne).
  function candidates(p,lo,hi){
   const out=[],E=path.edges;
   for(let i=firstEdgeFrom(E,lo);i<E.length&&E[i].s0<=hi;i++)out.push(cand(E[i],p));
   return out;
  }
  // Kandydaci w całym przebiegu, ale tylko w promieniu limit (siatka); wynik w kolejności przebiegu.
  function candidatesNear(p,limit){
   const g=path.grid,ring=Math.ceil(limit/g.cellMeters)+1,out=[];
   for(const i of [...gridEdges(g,p,ring,true)].sort((a,b)=>a-b))out.push(cand(path.edges[i],p));
   return out;
  }
  // Wybór kandydata: najbliższy; przy równorzędnych odległościach preferencja ruchu do przodu (pętle, ósemki, powrót tą samą drogą).
  // plausible = fizycznie możliwy ruch do przodu od ostatniego odczytu (m).
  // evidence  = E1.3: ruch potwierdzony przemieszczeniem GPS od ostatniego dopasowanego odczytu (m).
  function choose(list,ref,limit,plausible,evidence){
   const ok=list.filter(c=>c.dist<=limit);
   if(!ok.length)return null;
   // E1.2 — pierwszy odczyt: PIERWSZE lokalne minimum odległości wzdłuż przebiegu (nie najbliższy punkt).
   // Gdy cała krótka pętla mieści się w progu, start wygrywa z metą, nawet jeśli meta jest bliżej.
   // Jednoznaczny odczyt w środku trasy ma jedno minimum, więc start w środku nadal działa.
   if(ref===null){
    let run=[ok[0]];
    for(let i=1;i<ok.length;i++){if(Math.abs(ok[i].s0-ok[i-1].s1)<1e-6)run.push(ok[i]);else break;}
    let i=0;
    while(i+1<run.length&&run[i+1].dist<run[i].dist-1e-6)i++;
    return run[i];
   }
   // E1.2 — kolejne odczyty: przeskok do przodu ponad fizycznie możliwy ruch jest kosztowny
   // (jak cofanie). Dalszy fragment wygrywa tylko, gdy jest jedynym dopasowaniem lub jest znacznie bliżej.
   const reach=Number.isFinite(plausible)?plausible:Infinity;
   const cost=c=>{const d=c.s-ref;
    if(d<0)return c.dist-d*0.5;
    return c.dist+Math.min(d,reach)*0.05+Math.max(0,d-reach)*0.5;};
   // E1.3 — ciągłość: jeśli pozycja pasuje do bieżącego fragmentu (przesunięcie wzdłuż trasy nie większe niż
   // przemieszczenie GPS + dokładność), zostajemy na nim, nawet gdy inny fragment (koniec pętli) jest bliżej.
   // Upływ czasu nie jest dowodem ruchu; przeskok tylko, gdy bieżący fragment przestał pasować.
   if(Number.isFinite(evidence)){
    const cont=ok.filter(c=>c.s-ref>=-continuityBack&&c.s-ref<=evidence);
    if(cont.length)return cont.reduce((a,b)=>cost(b)<cost(a)?b:a);
   }
   const best=Math.min(...ok.map(c=>c.dist));
   const pool=Number.isFinite(reach)?ok:ok.filter(c=>c.dist<=best+cfg.tieMeters);
   return pool.reduce((a,b)=>cost(b)<cost(a)?b:a);
  }
  // Najbliższa krawędź: pierścienie siatki aż do pewności (pierścień dalej niż najlepszy wynik).
  function nearestAny(p){
   const g=path.grid;let best=null;
   if(!path.edges.length)return null;
   for(let ring=0;;ring++){
    for(const i of gridEdges(g,p,ring,false)){const c=cand(path.edges[i],p);if(!best||c.dist<best.dist)best=c;}
    if(best&&(ring-1)*g.cellMeters>best.dist)return best;
    // > ~10 km od trasy: jednorazowe pełne przeszukanie (rzadkie; tylko do pokazania odległości od trasy).
    if(ring>40){for(const e of path.edges){const c=cand(e,p);if(!best||c.dist<best.dist)best=c;}return best;}
   }
  }
  // E1.1 — luka: postęp zachowawczy = koniec luki − odległość w linii prostej do końca luki.
  // Prawdziwa droga jest zawsze ≥ linii prostej, więc postęp nigdy nie jest zawyżony (dolna granica).
  // Bez rzutu na cięciwę: ruch ukośny lub w złym kierunku zwiększa pozostały dystans.
  function gapProgress(gapIdx,p){
   const g=path.pieces[gapIdx];
   st.gapDist=meters(p,g.points[g.points.length-1]); // pełna odległość, także gdy > długości luki (zły kierunek)
   return g.end-Math.min(g.length,st.gapDist);
  }
  function nextGapAfter(s){
   const i=pieceAt(path,s),p=path.pieces[i];
   if(p.kind==='gap')return i;
   const next=path.pieces[i+1];
   return next&&next.kind==='gap'&&p.end-s<=Math.max(cfg.offRouteDriveMeters,cfg.windowBackMeters)?i+1:-1;
  }

  function reject(reason){st.lastRejected=reason;return snapshot();}

  function update(reading,now){
   if(disposed)fail('tracker zamknięty');
   now=now===undefined?Date.now():now;
   if(st.arrived)return snapshot();
   if(!reading||typeof reading!=='object')return reject('invalid');
   const {lat,lon,accuracy,timestamp}=reading;
   if(typeof lat!=='number'||typeof lon!=='number'||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)return reject('invalid');
   if(typeof accuracy!=='number'||!Number.isFinite(accuracy)||accuracy<0)return reject('invalid');
   if(typeof timestamp!=='number'||!Number.isFinite(timestamp))return reject('invalid');
   if(accuracy>cfg.maxAccuracyMeters)return reject('accuracy');
   if(now-timestamp>cfg.maxAgeSeconds*1000)return reject('stale');
   if(timestamp-now>cfg.maxFutureSeconds*1000)return reject('future');
   if(st.lastFix&&timestamp<=st.lastFix.timestamp)return reject('outOfOrder');
   const p={lat,lon};
   // E2.2.2: po utracie sygnału (wykrytej przez tick albo przerwie między pomiarami > signalLostSeconds)
   // dawne potwierdzenie pozycji wygasa — „Na trasie” wymaga ponownego sprawdzenia bieżącego pomiaru.
   if(st.signal==='lost'||st.lastFix&&timestamp-st.lastFix.timestamp>cfg.signalLostSeconds*1000)st.confirmed=false;
   const dt=st.lastFix?Math.max(1,(timestamp-st.lastFix.timestamp)/1000):1;
   st.lastFix={timestamp};st.lastAcceptedAt=now;st.fixes++;st.signal='ok';st.lastRejected=null;st.accuracy=accuracy;
   step(p,accuracy,dt);
   const d=meters(p,path.destination);st.direct=d;
   // E1.3: oddalenie od mety (tylko trasy ze startem przy mecie): odczyt dalej od mety niż
   // min(połowa zasięgu trasy wokół mety, 30 m) z marginesem dokładności. Szum przy starcie tego nie spełni.
   if(!needsExcursion||d-accuracy>=excursionMeters&&d>=2*accuracy)st.excursion=true;
   // E1.2: cel nigdy na podstawie pierwszego odczytu (pozycja startowa bywa niejednoznaczna).
   if(st.fixes>1&&st.excursion&&st.s!==null&&d<=cfg.arrivalMeters&&st.s/path.totalMeters>=cfg.arrivalMinProgress-1e-9){st.arrived=true;st.offRoute=false;st.inGap=false;st.exceed=0;}
   st.status=statusOf();
   return snapshot();
  }

  function step(p,acc,dt){
   // 1. Pierwszy odczyt: najwcześniejszy pasujący fragment (pętla: start, nie meta).
   if(st.s===null){
    const c=choose(candidatesNear(p,Math.max(threshold('drive',acc),threshold('walk',acc))),null,threshold(modeAt(0),acc));
    if(c){setMatch(c,p);return;}
    if(path.pieces[0].kind==='gap'){st.s=gapProgress(0,p);st.inGap=true;st.pieceIndex=0;st.distance=null;st.matched=null;st.confirmed=true;return;}
    st.s=0;st.pieceIndex=0;st.distance=nearestAny(p)?.dist??null;st.exceed++;st.offRoute=st.exceed>=cfg.offRouteConfirmReadings;
    if(st.offRoute)st.confirmed=true;return;
   }
   // 2. Potwierdzone zejście: powrót tylko poniżej rejoinMeters, w dowolnym miejscu przebiegu (z preferencją do przodu).
   if(st.offRoute){
    continuityBack=cfg.windowBackMeters+acc;
    const c=choose(candidatesNear(p,cfg.rejoinMeters),st.s,cfg.rejoinMeters,undefined,evidenceFrom(p,acc));
    if(c){setMatch(c,p);st.offRoute=false;st.exceed=0;return;}
    st.distance=nearestAny(p)?.dist??null;st.confirmed=true;return; // bieżący pomiar sprawdzony: nadal poza trasą
   }
   // 3. Luka: wyjście na kolejny znany fragment albo powrót na poprzedni; bez liczenia zejścia.
   if(st.inGap){
    const gi=st.pieceIndex!==null&&path.pieces[st.pieceIndex].kind==='gap'?st.pieceIndex:pieceAt(path,st.s),g=path.pieces[gi];
    const span=cfg.windowBaseMeters+maxSpeed(g.mode)*dt+acc;
    const lo=path.pieces[gi-1]?path.pieces[gi-1].end-cfg.windowBackMeters-acc:g.start;
    const c=choose(candidates(p,lo,g.end+span),st.s,threshold(g.mode,acc));
    if(c){setMatch(c,p);st.inGap=false;st.exceed=0;return;}
    st.s=gapProgress(gi,p);st.distance=null;st.matched=null;st.confirmed=true;return;
   }
   // 4. Na trasie: dopasowanie w oknie wokół bieżącego postępu (ochrona przed przeskokiem na sąsiednie fragmenty).
   const mode=modeAt(st.s);
   const lo=st.s-cfg.windowBackMeters-acc,hi=st.s+cfg.windowBaseMeters+maxSpeed(mode)*dt+acc;
   const limit=threshold(mode,acc);
   continuityBack=cfg.windowBackMeters+acc;
   const c=choose(candidates(p,lo,hi),st.s,limit,maxSpeed(mode)*dt+acc+cfg.tieMeters,evidenceFrom(p,acc));
   if(c){setMatch(c,p);st.exceed=0;return;}
   const gi=nextGapAfter(st.s);
   if(gi>=0){st.inGap=true;st.exceed=0;st.pieceIndex=gi;st.s=Math.max(path.pieces[gi].start,gapProgress(gi,p));st.distance=null;st.matched=null;st.confirmed=true;return;}
   const near=candidates(p,lo,hi);
   st.distance=near.length?Math.min(...near.map(x=>x.dist)):(nearestAny(p)?.dist??null);
   st.exceed++;
   if(st.exceed>=cfg.offRouteConfirmReadings){st.offRoute=true;st.confirmed=true;}
  }
  function modeAt(s){return path.pieces[pieceAt(path,s)].mode;}
  function setMatch(c,p){st.s=c.s;st.pieceIndex=c.piece;st.distance=c.dist;st.matched={lat:c.at.lat,lon:c.at.lon};st.anchor={p:{lat:p.lat,lon:p.lon},acc:st.accuracy};st.confirmed=true;}

  function statusOf(){
   if(st.arrived)return STATUS.ARRIVED;
   if(st.signal!=='ok')return STATUS.NO_SIGNAL;
   if(st.offRoute)return STATUS.OFF_ROUTE;
   if(st.inGap)return STATUS.GAP;
   if(st.pieceIndex!==null&&path.pieces[st.pieceIndex].kind==='sketch')return STATUS.SKETCH;
   return STATUS.ON_ROUTE;
  }
  function tick(now){
   if(disposed)fail('tracker zamknięty');
   now=now===undefined?Date.now():now;
   // E1.2: aktualność liczona od chwili pomiaru GPS (timestamp odczytu), nie od chwili jego odebrania.
   if(!st.arrived&&st.lastFix!==null&&now-st.lastFix.timestamp>cfg.signalLostSeconds*1000){st.signal='lost';st.confirmed=false;}
   st.status=statusOf();
   return snapshot();
  }
  /* E1.1 — rozróżnienie dystansów:
   *  remainingRouteMeters — wzdłuż znanych odcinków (trasa, łączniki, szkice) od punktu dopasowania;
   *  remainingGapMeters   — luki: dolna granica w linii prostej (bieżąca luka: od pozycji do końca luki);
   *  directMeters         — rzeczywista odległość w linii prostej od ostatniej pozycji GPS do celu;
   *  remainingMeters      — wartość do prezentacji = max(wzdłuż trasy + luki, linia prosta).
   *  Prawdziwa droga do celu nie może być krótsza niż linia prosta, więc max() nigdy nie zaniża.
   *  progress 1 i remainingMeters 0 wyłącznie po potwierdzonym celu (status arrived).
   */
  function snapshot(){
   const s=st.s===null?0:st.s;
   const arrived=st.arrived;
   const rem=arrived?{known:0,gap:0,seconds:0,estimated:false}:remainingFrom(path,s,cfg);
   const piece=st.pieceIndex===null?null:path.pieces[st.pieceIndex];
   const gapAhead=!arrived&&(st.inGap||path.pieces.some(p=>p.kind==='gap'&&p.end>s));
   // Bieżąca luka: dolną granicą jest odległość do jej końca, nawet gdy przekracza długość luki.
   if(!arrived&&st.inGap&&st.gapDist!==null&&st.pieceIndex!==null&&path.pieces[st.pieceIndex].kind==='gap'){
    const g=path.pieces[st.pieceIndex],added=Math.max(0,st.gapDist-(g.end-s));
    rem.gap+=added;rem.seconds+=added/((g.mode==='drive'?cfg.driveSpeedKmh:cfg.walkSpeedKmh)/3.6);
   }
   const along=rem.known+rem.gap;
   const direct=st.direct;
   const remaining=arrived?0:Math.max(along,direct===null?0:direct);
   const mode=piece?piece.mode:path.pieces[0].mode;
   // Część dystansu w linii prostej ponad trasę: czas szacowany prędkością bieżącego trybu.
   const extra=remaining-along;
   const seconds=rem.seconds+(extra>0?extra/((mode==='drive'?cfg.driveSpeedKmh:cfg.walkSpeedKmh)/3.6):0);
   const raw=path.totalMeters>0?s/path.totalMeters:0;
   const progress=arrived?1:Math.min(PROGRESS_CAP,s+remaining>0?s/(s+remaining):0,raw);
   return Object.freeze({
    status:statusOf(),signal:st.signal,
    progress,routeProgress:arrived?1:Math.min(PROGRESS_CAP,raw),
    travelledMeters:s,totalMeters:path.totalMeters,
    remainingMeters:remaining,remainingRouteMeters:rem.known,remainingGapMeters:rem.gap,directMeters:direct,
    distanceComplete:!gapAhead,
    remainingSeconds:seconds,timeEstimated:rem.estimated||gapAhead||extra>0,
    distanceFromRoute:st.distance,
    mode,pieceKind:piece?piece.kind:null,
    offRouteCount:st.exceed,lastRejected:st.lastRejected,accuracy:st.accuracy,
    // NAV-01 E2.1: czas pomiaru (timestamp GPS, ms) ostatniego ZAAKCEPTOWANEGO odczytu; null przed pierwszym.
    // Tylko do odczytu, bez wpływu na dopasowanie. Służy do licznika „Brak sygnału GPS · 40 s”.
    lastFixTimestamp:st.lastFix?st.lastFix.timestamp:null,
    // NAV-01 E2.2.2: true dopiero, gdy aktualny zaakceptowany pomiar ma jednoznaczny wynik względem trasy
    // (dopasowanie do trasy/szkicu, luka albo potwierdzone zejście). Przed pierwszym pomiarem, w trakcie potwierdzania
    // zejścia bez wcześniejszego dopasowania oraz po utracie sygnału — false. Bez wpływu na dopasowanie.
    positionConfirmed:st.arrived||st.signal==='ok'&&st.confirmed,
    matched:st.matched?{...st.matched}:null
   });
  }
  function reset(){st=fresh();return snapshot();}
  function dispose(){st=fresh();disposed=true;}
  return Object.freeze({update,tick,snapshot,reset,dispose,config:cfg});
 }
 function pickOverrides(cfg){const o={};for(const k of Object.keys(NAV_CONFIG))o[k]=cfg[k];return o;}

 return Object.freeze({NAV_CONFIG,STATUS,buildPath,createTracker,metersBetween:meters});
});
