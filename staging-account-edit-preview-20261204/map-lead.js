/* NORDIC TRAIL — NAV-02D: kafle mapy zamawiane krótko przed wejściem w widok podczas przesuwania palcem (mapa główna i planer).
 *
 * Zasady:
 *  - wyprzedzenie tylko w kierunku ruchu i tylko w ruchu: droga z leadMs przy bieżącej prędkości, najwyżej leadMaxPx (pół kafla);
 *    nieruchoma mapa, zmiana zoomu i przeskok widoku = dokładnie dotychczasowy zakres (zasady OSM: krótkie wyprzedzenie, bez pobierania na zapas);
 *  - odstęp aktualizacji (updateInterval) i zachowywanie kafli (keepBuffer) bez zmian;
 *  - podczas nawigacji zakresem steruje nav-tiles.js — ten moduł jest wtedy bierny;
 *  - tylko warstwa kafli: bez moveend, bez przerysowania znaczników i trasy;
 *  - inna wersja Leaflet lub błąd = zwykła warstwa kafli;
 *  - przesunięcia w pikselach tylko w pamięci: bez współrzędnych, zapisu i logów. */
(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.NordicMapLead=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const CONFIG=Object.freeze({
  leadMs:200,      // tyle czasu ruchu naprzód = odstęp aktualizacji kafli (updateInterval)
  leadMaxPx:128,   // najwyżej pół kafla; pomiar: 192 i 256 px nie dawały dalszego zysku
  tau:60,          // ms: wygładzanie prędkości
  holdMs:400,      // tyle po ostatnim ruchu prędkość pozostaje ważna (przerwa między kolejnymi ruchami palca)
  jumpPx:400       // większe przesunięcie w jednym zdarzeniu = przeskok widoku, nie ruch palca
 });
 // Prędkość widoku i wyprzedzenie w pikselach (bez Leaflet). x w prawo, y w dół.
 function createMotion(overrides){
  const cfg=Object.freeze({...CONFIG,...(overrides||{})});
  let vx=0,vy=0,p=null,t=0;
  function reset(){vx=vy=0;p=null;}
  function move(x,y,now){
   if(![x,y,now].every(Number.isFinite)){reset();return;}
   if(p&&now>t){
    const dt=now-t,dx=x-p.x,dy=y-p.y;
    if(dt>cfg.holdMs||Math.hypot(dx,dy)>cfg.jumpPx)vx=vy=0;
    else{const k=1-Math.exp(-dt/cfg.tau);vx+=(dx/dt-vx)*k;vy+=(dy/dt-vy)*k;}
   }
   p={x,y};t=now;
  }
  function ahead(now){
   if(!p||!(now-t<cfg.holdMs))return {x:0,y:0};
   let x=vx*cfg.leadMs,y=vy*cfg.leadMs;const l=Math.hypot(x,y);
   if(l>cfg.leadMaxPx){x*=cfg.leadMaxPx/l;y*=cfg.leadMaxPx/l;}
   return {x,y};
  }
  return Object.freeze({move,ahead,reset,config:cfg});
 }
 let Lead=null;
 function build(L){
  const P=L.TileLayer.prototype;
  if(typeof L.version!=='string'||!L.version.startsWith('1.9.')||typeof P._getTiledPixelBounds!=='function'||typeof P.getEvents!=='function')return null;
  return L.TileLayer.extend({
   getEvents(){
    const events=P.getEvents.call(this),move=events.move,motion=this._ntMotion=createMotion(),layer=this;
    // Najpierw prędkość, potem zwykłe doczytywanie Leaflet (co updateInterval).
    if(move)events.move=function(e){
     const m=layer._map;
     if(m){if(m._animatingZoom||m.getZoom()!==layer._tileZoom)motion.reset();else{const q=m.containerPointToLayerPoint([0,0]);motion.move(q.x,q.y,performance.now());}}
     return move.call(this,e);
    };
    return events;
   },
   _getTiledPixelBounds(center){
    const b=P._getTiledPixelBounds.call(this,center),m=this._map;
    // Własna metoda na egzemplarzu = trwa nawigacja (nav-tiles.js).
    if(!this._ntMotion||!m||m._animatingZoom||m.getZoom()!==this._tileZoom||Object.prototype.hasOwnProperty.call(this,'_getTiledPixelBounds'))return b;
    const v=this._ntMotion.ahead(performance.now());
    return L.bounds(b.min.add([Math.min(0,v.x),Math.min(0,v.y)]),b.max.add([Math.max(0,v.x),Math.max(0,v.y)]));
   },
   _resetView(e){if(this._ntMotion)this._ntMotion.reset();return P._resetView.call(this,e);}
  });
 }
 // Zamiennik L.tileLayer(url, options).
 function tileLayer(L,url,options){
  try{Lead=Lead||build(L);if(Lead)return new Lead(url,options);}catch(_){}
  return L.tileLayer(url,options);
 }
 return Object.freeze({CONFIG,createMotion,tileLayer});
});
