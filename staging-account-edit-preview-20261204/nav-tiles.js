/* NORDIC TRAIL — NAV-02C.1: kafle mapy doczytywane z wyprzedzeniem podczas podążania.
 *
 * Problem: kafle były zamawiane tylko razem z moveend (co 128 px lub 1 s) i dokładnie dla widocznego obszaru. Przy większym zoomie
 * mapa przesuwa się szybciej i w rogach obróconej mapy na chwilę brakowało kafli.
 * Zasady:
 *  - dotyczy wyłącznie warstwy kafli: bez moveend, bez przerysowania znaczników i trasy (naprawy dotyku NAV-02B.1.1 bez zmian);
 *  - zapas marginPx z każdej strony oraz wyprzedzenie w kierunku ruchu: droga z leadMs, najwyżej leadMaxPx;
 *  - pomijane są kafle, których nie widać przy żadnym obrocie: poza kołem o promieniu połowy przekątnej ekranu (z zapasem i wyprzedzeniem);
 *  - sprawdzenie co stepPx przesunięcia; warstwa kafli jest aktualizowana tylko wtedy, gdy brakuje potrzebnego kafla (nie co klatkę);
 *  - tylko podczas nawigacji i tylko dla jednego egzemplarza warstwy; destroy() zdejmuje zmianę;
 *  - brak wymaganych funkcji Leaflet 1.9 lub błąd = dotychczasowe doczytywanie, nawigacja działa dalej;
 *  - przesunięcia widoku w pikselach tylko w pamięci: bez współrzędnych GPS, zapisu i logów. */
(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.NordicNavTiles=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const CONFIG=Object.freeze({
  marginPx:48,     // ze wszystkich stron: krok sprawdzania i początek zakrętu
  stepPx:32,       // co tyle pikseli przesunięcia sprawdzany jest zakres kafli (mniej niż marginPx)
  leadMs:1500,     // tyle czasu przed wejściem w kadr zamawiany jest kafel
  leadMaxPx:256,   // najwyżej jeden kafel wyprzedzenia
  tau:0.5          // s: wygładzanie prędkości przesuwania mapy
 });
 const num=v=>typeof v==='number'&&Number.isFinite(v);

 // Wyprzedzenie w pikselach mapy (bez Leaflet). x w prawo, y w dół, jak współrzędne kafli.
 function createLead(overrides){
  const cfg=Object.freeze({...CONFIG,...(overrides||{})});
  let vx=0,vy=0,last=null,z=null,run=0;
  function reset(){vx=vy=0;last=null;run=0;}
  // Przesunięcie kamery o (dx,dy) px. Zwraca true, gdy trzeba sprawdzić zakres kafli.
  function pan(dx,dy,now,zoom){
   if(!num(dx)||!num(dy)||!num(now))return false;
   if(num(zoom)){if(z!==null&&zoom!==z){const k=Math.pow(2,zoom-z);vx*=k;vy*=k;}z=zoom;}
   if(last!==null&&now>last){
    const dt=(now-last)/1000,k=1-Math.exp(-dt/cfg.tau);
    vx+=(dx/dt-vx)*k;vy+=(dy/dt-vy)*k;
   }
   last=now;run+=Math.hypot(dx,dy);
   if(run<cfg.stepPx)return false;
   run=0;return true;
  }
  function ahead(){
   let x=vx*cfg.leadMs/1000,y=vy*cfg.leadMs/1000;const l=Math.hypot(x,y);
   if(l>cfg.leadMaxPx){x*=cfg.leadMaxPx/l;y*=cfg.leadMaxPx/l;}
   return {x,y};
  }
  return Object.freeze({pan,ahead,reset,config:cfg});
 }

 // Odległość prostokąta kafla [x0,x0+size]×[y0,y0+size] od odcinka (a → a+v). Odcinek próbkowany co ≤ 1/8 kafla (16 px błędu mieści się w zapasie marginPx).
 function tileDistance(x0,y0,size,a,v){
  const n=Math.max(1,Math.ceil(Math.hypot(v.x,v.y)/(size/8)));let best=Infinity;
  for(let i=0;i<=n;i++){
   const px=a.x+v.x*i/n,py=a.y+v.y*i/n;
   best=Math.min(best,Math.hypot(Math.max(x0-px,0,px-x0-size),Math.max(y0-py,0,py-y0-size)));
  }
  return best;
 }

 /* createTiles({map, layer, L}) — layer: warstwa kafli mapy podstawowej. */
 function createTiles(opts){
  const map=opts.map,layer=opts.layer,L=opts.L,lead=createLead(opts.config);
  let on=false,failed=false,area=null;
  const stats={checks:0,updates:0};
  function supported(){return !!(L&&typeof L.version==='string'&&L.version.startsWith('1.9.')&&layer&&typeof layer._getTiledPixelBounds==='function'&&typeof layer._pxBoundsToTileRange==='function'&&typeof layer._update==='function'&&typeof layer._isValidTile==='function'&&typeof layer._tileCoordsToKey==='function');}
  function fail(){failed=true;destroy();}
  function enable(){
   if(on||failed)return on;
   if(!supported()){failed=true;return false;}
   const original=layer._getTiledPixelBounds,valid=layer._isValidTile;
   layer._getTiledPixelBounds=function(center){
    const b=original.call(this,center),v=lead.ahead(),m=lead.config.marginPx,box=map.getContainer();
    // Bez ograniczenia do koła podczas animacji zoomu i przy zoomie pośrednim: wtedy prowadzi Leaflet.
    area=!map._animatingZoom&&this._tileZoom===map.getZoom()?{c:b.getCenter(),v,r:Math.hypot(box.clientWidth,box.clientHeight)/2+m}:null;
    return L.bounds(b.min.subtract([m+Math.max(0,-v.x),m+Math.max(0,-v.y)]),b.max.add([m+Math.max(0,v.x),m+Math.max(0,v.y)]));
   };
   layer._isValidTile=function(coords){
    if(!valid.call(this,coords))return false;
    if(!area||coords.z!==this._tileZoom)return true;
    const s=this.getTileSize().x;
    return tileDistance(coords.x*s,coords.y*s,s,area.c,area.v)<=area.r;
   };
   on=true;lead.reset();
   return true;
  }
  function check(){
   stats.checks++;
   const r=layer._pxBoundsToTileRange(layer._getTiledPixelBounds(map.getCenter()));
   for(let y=r.min.y;y<=r.max.y;y++)for(let x=r.min.x;x<=r.max.x;x++){
    const p=L.point(x,y);p.z=layer._tileZoom;
    if(layer._isValidTile(p)&&!layer._tiles[layer._tileCoordsToKey(p)]){stats.updates++;layer._update();return;}
   }
  }
  // Wywoływane po każdym przesunięciu kamery nawigacji; animację zoomu prowadzi sam Leaflet.
  function pan(dx,dy,now){
   if(!on)return;
   try{if(lead.pan(dx,dy,now,map.getZoom())&&!map._animatingZoom&&layer._tileZoom===map.getZoom())check();}catch(_){fail();}
  }
  function rest(){if(on)lead.reset();} // brak podążania: bez wyprzedzenia
  function destroy(){if(!on)return;on=false;area=null;delete layer._getTiledPixelBounds;delete layer._isValidTile;lead.reset();}
  return Object.freeze({enable,pan,rest,destroy,info:()=>Object.freeze({active:on,failed,...stats})});
 }
 return Object.freeze({CONFIG,createLead,tileDistance,createTiles});
});
