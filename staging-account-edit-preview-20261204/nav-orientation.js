/* NORDIC TRAIL — NAV-02B.1: orientacja mapy podczas nawigacji (kierunek albo północ u góry).
 *
 * Dwie niezależne części:
 *  1. createOrientation — logika bez DOM i bez Leaflet: wybór orientacji, wiarygodność kierunku, płynny kąt mapy;
 *  2. createRotator     — obrót widoku Leaflet 1.9.4 wyłącznie na czas nawigacji, w całości odwracalny.
 *
 * Zasady:
 *  - domyślnie samochód: kierunek u góry, pieszo: północ u góry; zapamiętany wybór ma pierwszeństwo, osobno dla trybów;
 *  - kąt zmieniają tylko ŚWIEŻE pomiary PRZYJĘTE przez nawigację (nav-ui/nav-core). Pomiar odrzucony nie dociera tutaj,
 *    a nieaktualny (aged/stale) zatrzymuje obrót i kasuje potwierdzenie ruchu;
 *  - osobny egzemplarz nav-motion.js dla mapy: pomiar nieaktualny nie może potwierdzić ruchu (strzałka — bez zmian);
 *  - postój, dokładność > 25 m, zbyt mała prędkość, dotyk mapy, wyłączone centrowanie: mapa zachowuje ostatni kąt;
 *  - NAV-02E: obrót dwoma palcami (createTwist) daje kąt ręczny; GPS go nie zmienia do „Wróć do pozycji” (release) albo kompasu;
 *  - zapis w przeglądarce: wyłącznie „heading”/„north” dla dwóch trybów. Bez pozycji, kierunków i czasu;
 *  - każda awaria obrotu kończy się zwykłą mapą z północą u góry (rotator zdejmuje wszystkie swoje zmiany).
 * Kąt mapy (bearing): stopnie, 0 = północ u góry, 90 = wschód u góry. Na ekranie treść mapy obrócona o −bearing.
 */
(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.NordicNavOrientation=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';

 const HEADING='heading',NORTH='north';
 // Jedyny zapis nawigacji w przeglądarce: {"drive":"heading|north","walk":"heading|north"}, tylko po dotknięciu kompasu.
 const STORAGE_KEY='nt-account-edit-preview-20261204:nt-nav-orientation-v1';
 const DEFAULTS=Object.freeze({drive:HEADING,walk:NORTH});
 // Wartości początkowe do strojenia po jazdach próbnych (NAV-02B.3).
 const CONFIG=Object.freeze({
  maxAccuracy:25,        // m: gorsza dokładność nie obraca mapy (jak headingMaxAccuracy w nav-motion.js)
  minSpeedDrive:1.5,     // m/s: wolniej (dojazd do świateł, postój) mapa zachowuje kąt
  minSpeedWalk:0.8,      // oba progi dotyczą coords.speed ORAZ prędkości liczonej z pozycji (D-1); próg włącznie
  recentDriveMs:4000,    // D-1: prędkość z pozycji sprawdzana też na ostatnim odcinku czasu — po zatrzymaniu próg
  recentWalkMs:8000,     // przestaje być spełniony najpóźniej po tym czasie (samo okno nav-motion.js sięga 20 s)
  speedEps:0.001,        // m/s: zaokrąglenia prędkości liczonej ze współrzędnych
  confirmFixes:2,        // kolejne wiarygodne pomiary przed obrotem (po ruszeniu, przerwie lub utracie GPS)
  gapMs:3000,            // przerwa między pomiarami → ponowne potwierdzenie
  modeConfirmFixes:3,    // zmiana trybu na trasie mieszanej: 3 kolejne pomiary na odcinku nowego trybu
  deadbandDeg:5,         // mniejsze zmiany kierunku nie ruszają mapy
  settleDeg:0.2,
  tau:0.35,              // s: wygładzanie
  maxRateDegS:90,        // °/s
  minRateDegS:6,         // °/s: bez ciągnącej się końcówki obrotu
  // NAV-02E: obrót dwoma palcami, wspólny dla samochodu i pieszo (do strojenia po próbach na telefonie)
  twistDeg:10,           // obrót palców, od którego rusza mapa
  twistZoomDeg:20,       // próg, gdy palce już wyraźnie zmieniły zoom (zwykłe przybliżanie nie kręci mapą)
  twistZoomRatio:1.2,    // „wyraźna” zmiana rozstawu palców
  twistMinPx:40          // bliżej położone palce dają niepewny kąt
 });
 const num=v=>typeof v==='number'&&Number.isFinite(v);
 const isMode=m=>m==='drive'||m==='walk';
 const isChoice=c=>c===HEADING||c===NORTH;
 function angleDiff(to,from){return ((to-from)%360+540)%360-180;}
 function meters(a,b){const r=Math.PI/180,k=Math.cos((a.lat+b.lat)/2*r);return Math.hypot((b.lon-a.lon)*r*6371008.8*k,(b.lat-a.lat)*r*6371008.8);}
 // Minimalna prędkość obrotu, wspólna dla obu źródeł. Brak prędkości = za mało danych, bez obrotu.
 function fastEnough(speed,mode,cfg){
  cfg=cfg||CONFIG;
  return num(speed)&&speed>=(mode==='walk'?cfg.minSpeedWalk:cfg.minSpeedDrive)-cfg.speedEps;
 }

 /* NAV-02E: createTwist() — kąt między dwoma palcami, bez DOM. Punkty {x,y} w pikselach ekranu.
  * start(a,b) — drugi palec na mapie; move(a,b) — null przed progiem, potem {deg,first}: obrót palców w ° (zgodnie z zegarem +)
  * liczony OD PRZEKROCZENIA PROGU, więc mapa rusza bez skoku. first = pierwszy wynik tego gestu. */
 function createTwist(config){
  const cfg={...CONFIG,...(config||{})};
  let on=false,turning=false,last=0,sum=0,dist=0,zoomed=false;
  const angle=(a,b)=>Math.atan2(b.y-a.y,b.x-a.x)*180/Math.PI,gap=(a,b)=>Math.hypot(b.x-a.x,b.y-a.y);
  function end(){on=false;turning=false;}
  function start(a,b){on=true;turning=false;sum=0;last=angle(a,b);dist=gap(a,b);zoomed=false;}
  function move(a,b){
   if(!on)return null;
   const d=gap(a,b),now=angle(a,b);
   if(d<cfg.twistMinPx){last=now;return turning?{deg:sum,first:false}:null;} // kąt niepewny: obrót czeka, bez skoku po rozsunięciu
   sum+=angleDiff(now,last);last=now;
   if(dist<cfg.twistMinPx)dist=d;
   const ratio=d/dist;if(ratio>=cfg.twistZoomRatio||ratio<=1/cfg.twistZoomRatio)zoomed=true;
   if(turning)return {deg:sum,first:false};
   const limit=zoomed?cfg.twistZoomDeg:cfg.twistDeg;
   if(Math.abs(sum)<limit)return null;
   turning=true;sum-=Math.sign(sum)*limit;
   return {deg:sum,first:true};
  }
  return Object.freeze({start,move,end,turning:()=>turning});
 }

 // Zapamiętany wybór: {"drive":"heading|north","walk":"heading|north"}; brak lub uszkodzony wpis = wartości domyślne.
 function createStore(storage,key){
  storage=storage||(()=>localStorage);key=key||STORAGE_KEY;
  function read(){
   const out={};
   try{const v=JSON.parse(storage().getItem(key));for(const m of ['drive','walk'])if(v&&isChoice(v[m]))out[m]=v[m];}catch(_){}
   return out;
  }
  function write(v){
   const out={};for(const m of ['drive','walk'])if(isChoice(v[m]))out[m]=v[m];
   try{storage().setItem(key,JSON.stringify(out));return true;}catch(_){return false;} // brak pamięci: wybór działa do zamknięcia strony
  }
  return Object.freeze({read,write});
 }

 /* createOrientation({motion, store, mode, config})
  *  motion — osobny egzemplarz NordicNavMotion.createMotion(); mode — tryb pierwszego odcinka trasy ('drive'|'walk'). */
 function createOrientation(opts){
  const cfg=Object.freeze({...CONFIG,...(opts.config||{})}),motion=opts.motion,store=opts.store||null;
  let saved=store?store.read():{};
  let mode=isMode(opts.mode)?opts.mode:'drive',nextMode=null,nextCount=0;
  let bearing=0,rolling=false,command=false,good=0,lastGood=null,lastFrame=null,recent=[];
  // NAV-02E: manual — kąt ustawiony palcami; northing — powrót do północy bez opuszczania widoku ręcznego;
  // home — ostatni wiarygodny kierunek z czasu widoku ręcznego; back — cel po „Wróć”, dopóki kierunek nie jest wiarygodny (postój).
  let manual=false,northing=false,home=null,back=null;
  const choice=()=>saved[mode]||DEFAULTS[mode];

  // Utrata ciągłości (pomiar nieaktualny, utrata GPS, ukryta strona): kąt zostaje, ruch i kierunek od nowa.
  function interrupt(){recent=[];good=0;lastGood=null;motion.reset();nextMode=null;nextCount=0;}
  // Prędkość bez coords.speed: mniejsza z dwóch — z nav-motion.js (potwierdza ruch) i z ostatnich kilku sekund (wykrywa zatrzymanie).
  function positionSpeed(p,now,fromMotion){
   const t=num(p.timestamp)?p.timestamp:now,span=mode==='walk'?cfg.recentWalkMs:cfg.recentDriveMs;
   recent=recent.filter(q=>q.t<t&&t-q.t<=span);
   const first=recent[0]||null;
   recent.push({lat:p.lat,lon:p.lon,t});
   return first&&num(fromMotion)?Math.min(fromMotion,meters(first,p)/((t-first.t)/1000)):null;
  }
  // Pomiar PRZYJĘTY przez nawigację: {lat,lon,accuracy,heading,speed,timestamp,mode,aged,stale}. Zwraca true, gdy kierunek jest wiarygodny.
  function fix(p,now){
   if(!p||p.stale||p.aged){interrupt();return false;}
   if(isMode(p.mode)&&p.mode!==mode){
    nextCount=p.mode===nextMode?nextCount+1:1;nextMode=p.mode;
    if(nextCount>=cfg.modeConfirmFixes){mode=p.mode;nextMode=null;nextCount=0;command=false;}
   }else{nextMode=null;nextCount=0;}
   if(lastGood!==null&&now-lastGood>cfg.gapMs)good=0;
   // Prędkość urządzenia; wartość ujemna (np. −1) oznacza brak danych, tak jak w nav-motion.js.
   const device=num(p.speed)&&p.speed>=0?p.speed:null;
   if(!num(p.accuracy)||p.accuracy>cfg.maxAccuracy||(device!==null&&!fastEnough(device,mode,cfg))){good=0;return false;}
   motion.fix(p,now);
   // D-1: bez prędkości urządzenia ten sam próg dotyczy prędkości, którą nav-motion.js liczy z pozycji.
   const i=motion.info(),speed=device!==null?device:positionSpeed(p,now,i.speed);
   if(i.moving&&i.hasHeading&&!i.pending&&fastEnough(speed,mode,cfg)){
    good++;lastGood=now;
    if(good===cfg.confirmFixes)motion.discontinuity(); // cel obrotu = bieżący kierunek, bez pozostałości z czasu poniżej progu
   }else good=0;
   if(good>=cfg.confirmFixes){
    back=null;
    if(manual){motion.discontinuity();const f=motion.frame(now);if(f&&f.heading!==null)home=f.heading;}
   }
   return good>=cfg.confirmFixes;
  }
  const reliable=()=>good>=cfg.confirmFixes;
  /* Jedna klatka. following = centrowanie działa i pozycja jest aktualna; held = palec na mapie lub trwająca zmiana zoomu. */
  function frame(now,ctx){
   const dt=lastFrame===null?0.016:Math.min(0.1,Math.max(0,(now-lastFrame)/1000));
   let goal=null,sourceActive=false;
   if(!ctx.held){
    if(manual){if(northing)goal=0;}
    else if(choice()===NORTH){if(ctx.following||command)goal=0;}
    else if(ctx.following&&reliable()){
     const f=motion.frame(now);
     if(f&&f.rotation!==null){goal=f.rotation;sourceActive=f.active;}
    }else if(back!==null&&(ctx.following||command))goal=back;
   }
   if(goal===null){rolling=false;lastFrame=null;return {bearing,active:false};}
   const diff=angleDiff(goal,bearing),abs=Math.abs(diff);
   if(!rolling&&abs>(manual||choice()===NORTH||goal===back?0:cfg.deadbandDeg))rolling=true;
   if(rolling){
    if(abs<=cfg.settleDeg){bearing=((goal%360)+360)%360;rolling=false;command=false;northing=false;back=null;}
    else{
     const size=Math.min(abs,cfg.maxRateDegS*dt,Math.max(cfg.minRateDegS*dt,abs*(1-Math.exp(-dt/cfg.tau))));
     bearing=(((bearing+Math.sign(diff)*size)%360)+360)%360;
    }
   }
   const active=rolling||sourceActive;
   lastFrame=active?now:null;
   return {bearing,active};
  }
  // NAV-02E: kąt z gestu. Od tej chwili kierunek jazdy i północ nie zmieniają mapy do release() albo kompasu.
  function turnTo(deg){
   if(!num(deg))return bearing;
   if(!manual){manual=true;home=choice()===HEADING?(back!==null?back:bearing):null;}
   bearing=((deg%360)+360)%360;northing=false;rolling=false;command=false;back=null;
   return bearing;
  }
  // „Wróć do pozycji”: z powrotem orientacja wybrana dla bieżącego trybu. Na postoju: ostatni znany kierunek.
  function release(){
   if(!manual)return false;
   manual=false;northing=false;rolling=false;command=true;
   back=choice()===HEADING&&!reliable()?home:null;home=null;
   return true;
  }
  const atNorth=()=>northing||Math.abs(angleDiff(bearing,0))<0.5;
  // Stan dla kompasu: 'heading' | 'north' | 'manual' (mapa obrócona ręcznie, północ nie u góry).
  const view=()=>!manual?choice():atNorth()?NORTH:'manual';
  // Kompas: jedno dotknięcie przełącza orientację bieżącego trybu i zapamiętuje ją tylko dla tego trybu.
  function toggle(){
   // NAV-02E: mapa obrócona ręcznie — tylko północ u góry; zapamiętany wybór i widok ręczny zostają do „Wróć do pozycji”.
   if(manual&&!atNorth()){northing=true;rolling=false;return NORTH;}
   // Odczyt przed zapisem: wybór drugiego trybu zmieniony w innej karcie nie zostaje nadpisany.
   const next=manual||choice()===NORTH?HEADING:NORTH;
   saved={...saved,...(store?store.read():{}),[mode]:next};
   if(store)store.write(saved);
   release();
   command=true;
   return next;
  }
  function zero(){bearing=0;rolling=false;command=false;manual=false;northing=false;home=null;back=null;}
  return Object.freeze({fix,interrupt,frame,toggle,turnTo,release,view,zero,reliable,choice,manual:()=>manual,mode:()=>mode,bearing:()=>bearing,config:cfg,
   info:()=>Object.freeze({mode,choice:choice(),reliable:reliable(),rolling,bearing,manual})});
 }

 /* createRotator({map, L, doc, onFail}) — obrót widoku mapy.
  * Warstwa mapy (.leaflet-map-pane) na czas nawigacji trafia do pojemnika .nt-map-rotor, obracanego wokół środka ekranu.
  * Przyciski i przypisanie autorów pozostają poza nim. „Rozmiar mapy” obejmuje przekątną ekranu, żeby kafle pokrywały rogi.
  * Leaflet pracuje cały czas w układzie z północą u góry; przeliczane są tylko współrzędne dotyku, myszy i klawiszy strzałek.
  * Zmiany dotyczą jednego egzemplarza mapy (bez modyfikacji klas Leaflet) i są zdejmowane w destroy(). */
 function createRotator(opts){
  const map=opts.map,L=opts.L,doc=opts.doc||document,win=doc.defaultView;
  const box=map.getContainer();
  let rotor=null,bearing=0,wide=false,drag=null,keys=null,boxZoom=false,alive=false,failed=false;
  const own=(name,fn)=>{map[name]=fn;};
  const turn=(x,y,deg)=>{const a=deg*Math.PI/180,c=Math.cos(a),s=Math.sin(a);return L.point(x*c-y*s,x*s+y*c);};
  const size=()=>{
   const w=box.clientWidth||0,h=box.clientHeight||0;
   if(!wide)return {w,h,W:w,H:h};
   const d=Math.ceil(Math.hypot(w,h))+2; // ta sama parzystość co ekran: środek na pełnym pikselu
   return {w,h,W:d+((d-w)&1),H:d+((d-h)&1)};
  };
  function layout(s){rotor.style.width=s.W+'px';rotor.style.height=s.H+'px';rotor.style.left=(s.w-s.W)/2+'px';rotor.style.top=(s.h-s.H)/2+'px';}
  function onPreDrag(){
   const d=drag,s=d._parentScale||{x:1,y:1}; // Draggable dzieli przez skalę obróconego pojemnika — cofnięcie
   const v=turn((d._newPos.x-d._startPos.x)*s.x,(d._newPos.y-d._startPos.y)*s.y,bearing);
   d._newPos=d._startPos.add(v);
  }
  function onKey(){
   const k=map.keyboard;if(!keys||!k)return;
   for(const c in keys){const p=L.point(keys[c]);k._panKeys[c]=turn(p.x,p.y,bearing).round();}
  }
  function supported(){
   return typeof L.version==='string'&&L.version.startsWith('1.9.')&&!!map._mapPane&&map._mapPane.parentNode===box&&
    typeof map.invalidateSize==='function'&&typeof map.mouseEventToContainerPoint==='function'&&
    !!(map.dragging&&map.dragging._draggable&&typeof map.dragging._draggable.on==='function');
  }
  // Kontrola po każdej zmianie układu: środek mapy, przeliczenie dotyku i położenie warstwy muszą się zgadzać.
  function verify(){
   const s=map.getSize(),r=box.getBoundingClientRect();
   const c=map.latLngToContainerPoint(map.getCenter()),m=map.mouseEventToContainerPoint({clientX:r.left+box.clientLeft+box.clientWidth/2,clientY:r.top+box.clientTop+box.clientHeight/2});
   if(map._mapPane.parentNode!==rotor||rotor.parentNode!==box||c.distanceTo(s.divideBy(2))>2||m.distanceTo(s.divideBy(2))>2)throw Error('NAV-ORIENT: niezgodny układ mapy');
  }
  function fail(){
   if(failed)return;
   failed=true;destroy();
   if(typeof opts.onFail==='function')try{opts.onFail();}catch(_){}
  }
  function guard(fn){if(!alive)return false;try{fn();return true;}catch(_){fail();return false;}}
  function enable(){
   if(alive||failed)return alive;
   try{
    if(!supported())throw Error('NAV-ORIENT: brak wymaganych funkcji Leaflet');
    map.stop();
    alive=true;
    rotor=doc.createElement('div');rotor.className='nt-map-rotor';
    own('getSize',function(){
     if(!this._size||this._sizeChanged){const s=size();layout(s);this._size=L.point(s.W,s.H);this._sizeChanged=false;}
     return this._size.clone();
    });
    own('mouseEventToContainerPoint',function(e){
     const r=box.getBoundingClientRect(),s=this.getSize();
     return turn(e.clientX-r.left-box.clientLeft-box.clientWidth/2,e.clientY-r.top-box.clientTop-box.clientHeight/2,bearing).add(s.divideBy(2));
    });
    box.insertBefore(rotor,map._mapPane);rotor.appendChild(map._mapPane);
    layout(size());
    drag=map.dragging._draggable;drag.on('predrag',onPreDrag);
    if(map.keyboard&&map.keyboard._panKeys){keys={...map.keyboard._panKeys};win.addEventListener('keydown',onKey,true);}
    if(map.boxZoom&&map.boxZoom.enabled()){map.boxZoom.disable();boxZoom=true;} // ramka Shift+przeciąganie nie ma sensu na obróconej mapie
    verify();
    return true;
   }catch(_){fail();return false;}
  }
  // Obszar kafli powiększony tylko wtedy, gdy mapa jest lub może zostać obrócona (mniej zapytań przy północy u góry).
  function widen(on){
   on=!!on;
   if(!alive||on===wide)return alive;
   return guard(()=>{wide=on;map.invalidateSize({pan:true,animate:false});verify();});
  }
  function set(deg){
   if(!alive)return false;
   if(!num(deg)){fail();return false;}
   if(deg===bearing)return true;
   return guard(()=>{
    bearing=deg;
    rotor.style.transform=deg?'rotate('+(-deg).toFixed(3)+'deg)':'';
    rotor.style.setProperty('--nt-map-bearing',deg.toFixed(3)+'deg');
   });
  }
  // Zdjęcie wszystkich zmian. Każdy krok osobno: błąd jednego nie blokuje pozostałych.
  function destroy(){
   if(!alive&&!rotor)return;
   alive=false;bearing=0;wide=false;
   const step=f=>{try{f();}catch(_){}};
   step(()=>map.stop());
   step(()=>{if(drag)drag.off('predrag',onPreDrag);});drag=null;
   step(()=>win.removeEventListener('keydown',onKey,true));
   step(()=>{if(keys&&map.keyboard)map.keyboard._panKeys=keys;});keys=null;
   step(()=>{if(boxZoom)map.boxZoom.enable();});boxZoom=false;
   step(()=>{delete map.getSize;});step(()=>{delete map.mouseEventToContainerPoint;});
   step(()=>{if(rotor){if(map._mapPane.parentNode!==box)box.insertBefore(map._mapPane,rotor.parentNode===box?rotor:box.firstChild);rotor.remove();}});rotor=null;
   step(()=>map.invalidateSize({pan:true,animate:false}));
  }
  return Object.freeze({enable,widen,set,destroy,fail,
   info:()=>Object.freeze({active:alive,failed,wide,bearing})});
 }

 return Object.freeze({HEADING,NORTH,STORAGE_KEY,DEFAULTS,CONFIG,angleDiff,fastEnough,createTwist,createStore,createOrientation,createRotator});
});
