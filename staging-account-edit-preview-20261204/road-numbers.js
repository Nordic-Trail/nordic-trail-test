/* NORDIC TRAIL — ROADREF-02: dodawanie numerów dróg do gotowej trasy bez jej przeliczania.
 *
 * Aplikacja wysyła zapisaną geometrię odcinka samochodowego do Valhalli (trace_attributes, edge_walk) i dostaje drogi, po których ona biegnie.
 * Zasady:
 *  - odpowiedź jest przyjęta tylko, gdy jej geometria jest identyczna punkt w punkt, a drogi pokrywają cały odcinek bez luk;
 *  - zapisywane jest wyłącznie pole signs; każda inna zmiana odcinka = wyjątek i brak zapisu;
 *  - moduł nie wysyła zapytań, nie zapisuje niczego i nie zna konta. Sieć, limit, anulowanie i historię obsługuje planer.
 */
(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.NordicRoadNumbers=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const MAX_POINTS=16000; // domyślny limit punktów Valhalli dla dopasowania; dłuższego odcinka nie wysyłamy
 const MAX_EDGES=20000;
 const ATTRIBUTES=Object.freeze(['shape','edge.names','edge.sign.exit_number','edge.use','edge.begin_shape_index','edge.end_shape_index']);

 function request(points,R,encode){
  if(!Array.isArray(points)||points.length<2)throw Error('Brak geometrii odcinka.');
  if(points.length>MAX_POINTS)throw Error('Odcinek ma zbyt wiele punktów.');
  return {encoded_polyline:encode(points,R),costing:R.profile('drive'),shape_match:'edge_walk',filters:{action:'include',attributes:[...ATTRIBUTES]}};
 }
 // Zwraca drogi odcinka albo rzuca wyjątek. Bez dopasowania przybliżonego.
 function verify(trace,points,R){
  const bad=()=>Error('Odpowiedź serwera nie pasuje do trasy.');
  if(!trace||typeof trace!=='object'||typeof trace.shape!=='string'||!Array.isArray(trace.edges)||!trace.edges.length||trace.edges.length>MAX_EDGES)throw bad();
  let shape;try{shape=R.decodePolyline6(trace.shape);}catch(_){throw bad();}
  if(shape.length!==points.length||shape.some((p,i)=>p.lat!==points[i].lat||p.lon!==points[i].lon))throw bad();
  let end=0;
  for(const e of trace.edges){
   if(!e||!Number.isInteger(e.begin_shape_index)||!Number.isInteger(e.end_shape_index)||e.begin_shape_index!==end||e.end_shape_index<=end||e.end_shape_index>=points.length)throw bad();
   end=e.end_shape_index;
  }
  if(end!==points.length-1)throw bad();
  return trace.edges;
 }
 // Nowy zestaw odcinków z numerami. Wejściowy obiekt pozostaje nietknięty. found: [{key,signs}]; keep: walidacja zapisu (NordicIntegratedTrip.routesFor).
 function apply(routes,found,keep){
  const next=Object.assign(Object.create(null),routes);
  const rest=r=>{const {signs,...other}=r;return JSON.stringify(other);};
  for(const {key,signs} of found){
   if(!routes[key]||!Array.isArray(signs)||!signs.length)throw Error('Brak odcinka.');
   next[key]={...routes[key],signs};
  }
  const saved=keep(next),before=keep(routes);
  if(Object.keys(saved).join()!==Object.keys(before).join())throw Error('Niezgodny zapis.');
  for(const key of Object.keys(saved))if(rest(saved[key])!==rest(before[key]))throw Error('Zmiana odcinka jest niedozwolona.');
  for(const {key,signs} of found)if(JSON.stringify(saved[key]&&saved[key].signs)!==JSON.stringify(signs))throw Error('Nieprawidłowe numery.');
  return next;
 }
 return Object.freeze({MAX_POINTS,ATTRIBUTES,request,verify,apply});
});
