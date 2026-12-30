/* NORDIC TRAIL — ROADCHECK-01 E1: jedyna droga zapytań Kontroli dróg do serwera Overpass (ovp.dresel.systems).
 *
 * Niezależna od valhalla-gate.js: własna blokada, własny licznik, własne przerwy. Wspólna dla kart tej przeglądarki pod tym samym adresem:
 *  - limit 3 zapytań w stałym oknie 15 minut (od pierwszego) i najwyżej jedno zapytanie naraz;
 *  - licznik w IndexedDB, zapisany PRZED wysłaniem. Bez wspólnego licznika lub blokady nic nie jest wysyłane;
 *  - po wyniku nieznanym lub błędzie serwera przerwa 5 → 15 → 60 minut. Retry-After może ją tylko wydłużyć. Poprawna odpowiedź przywraca 5 minut;
 *  - stan nierozstrzygnięty (unresolved): nie wiemy, jak długiej przerwy oczekuje serwer (wynik utracony albo odmowa bez czytelnego Retry-After).
 *    Upływ przerwy go NIE kończy. Wysłać można tylko próbę świadomie potwierdzoną przez użytkownika (probe:true), a stan kończy poprawna odpowiedź
 *    albo odmowa z dokładnym czasem;
 *  - odmowa (403, 406 i inne 4xx poza 400 i 429) oraz nieczytelny Retry-After: co najmniej 60 minut;
 *  - 400: serwer odrzucił szablon zapytania. Zapisywany jest tylko numer QUERY_VERSION. Ta i starsze wersje szablonu nie wysyłają już nic,
 *    w żadnej karcie, także po odświeżeniu i po potwierdzeniu użytkownika. Dopuszcza dopiero wyższa wersja. Numer nigdy nie maleje;
 *  - zmiana QUERY_VERSION nie zmienia licznika, przerw, Retry-After ani stanu nierozstrzygniętego;
 *  - status i Retry-After są zapisywane zaraz po nagłówkach, przed odczytem treści, dla każdego statusu, także 200. Przerwanie odczytu ich nie zmienia;
 *  - karta, która nie może zapisać wyniku, trzyma blokadę i ponawia sam zapis (nie zapytanie). Inne karty w tym czasie nie wysyłają;
 *  - karta zamknięta po wysłaniu, a przed poznaniem wyniku, zostawia próbę otwartą = stan nierozstrzygnięty, z przerwą liczoną od najpóźniejszego możliwego końca próby.
 * Adres, treść i limit rozmiaru zapytania są stałe w tym pliku. Do zapytania trafiają wyłącznie sprawdzone identyfikatory dróg.
 * Zapis zawiera tylko liczby, czasy i kod przyczyny przerwy: bez dróg, trasy, współrzędnych i konta. Bez automatycznych ponowień i zapasowego serwera.
 */
(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.NordicOverpassGate=api.create(api.browserEnv(root));
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const URL='https://ovp.dresel.systems/api/interpreter';
 const LIMIT=3,WINDOW=900000,MAX_WAYS=400,MAX_BYTES=2000000;
 const TIMEOUT=40000,MAX_ATTEMPT=60000; // limit czasu zapytania i najpóźniejszy możliwy koniec próby przerwanej
 const SAVE_RETRY=Object.freeze([1000,2000,5000,10000,30000]); // ponawianie zapisu wyniku; potem co 30 s
 const STEPS=Object.freeze([300000,900000,3600000]),REFUSED=3600000,MAX_TIME=8.64e15;
 const LOCK='nt-overpass-v1',DB='nt-overpass-gate',STORE='state',KEY='v1',CHANNEL='nt-overpass-v1',BACKUP='nt-overpass-gate-pause-v1',MARK='nt-overpass-gate-rejected-v1';
 const FIELDS=Object.freeze(['v','windowStart','used','lastStart','open','pauseUntil','pauseCause','step','unresolved','rejected']);
 const CAUSES=Object.freeze(['','unknown','limit','server','refused','query','content']);

 // ---------- zapytanie ----------
 // Każda zmiana szablonu w query() wymaga podniesienia numeru o 1. Numeru nie wolno obniżać.
 const QUERY_VERSION=1;
 const validId=id=>Number.isSafeInteger(id)&&id>0;
 // Posortowane numery dróg nie zdradzają kolejności przejazdu.
 function query(ids){
  if(!Array.isArray(ids)||!ids.length||ids.length>MAX_WAYS||!ids.every(validId)||new Set(ids).size!==ids.length)throw fail('query','Nieprawidłowa lista dróg.');
  return '[out:json][timeout:25][maxsize:67108864];way(id:'+[...ids].sort((a,b)=>a-b).join(',')+');out tags;';
 }

 // ---------- stan (funkcje czyste) ----------
 const fresh=()=>({v:1,windowStart:0,used:0,lastStart:0,open:false,pauseUntil:0,pauseCause:'',step:0,unresolved:false,rejected:0});
 const version=n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000;
 const time=n=>Number.isSafeInteger(n)&&n>=0&&n<=MAX_TIME;
 function valid(s){
  return !!s&&typeof s==='object'&&s.v===1&&Object.keys(s).length===FIELDS.length&&FIELDS.every(k=>k in s)&&
   [s.windowStart,s.lastStart,s.pauseUntil].every(time)&&Number.isInteger(s.used)&&s.used>=0&&s.used<=LIMIT&&
   typeof s.open==='boolean'&&typeof s.unresolved==='boolean'&&CAUSES.includes(s.pauseCause)&&Number.isInteger(s.step)&&s.step>=0&&s.step<STEPS.length&&version(s.rejected);
 }
 // Zapis paczki E1 sprzed QUERY_VERSION: brak pola nie może wyzerować licznika ani przerwy.
 const upgrade=raw=>raw&&typeof raw==='object'&&!('rejected' in raw)&&valid({...raw,rejected:0})?{...raw,rejected:0}:raw;
 function validBackup(b){return !!b&&typeof b==='object'&&b.v===1&&Object.keys(b).length===6&&typeof b.unresolved==='boolean'&&time(b.attempt)&&time(b.until)&&CAUSES.includes(b.cause)&&b.cause!==''&&Number.isInteger(b.step)&&b.step>=0&&b.step<STEPS.length;}
 function extend(s,until,cause){return until>s.pauseUntil?{...s,pauseUntil:Math.min(MAX_TIME,until),pauseCause:cause}:s;} // dłuższa przerwa nigdy nie jest skracana
 // Przerwa po próbie. asked: Retry-After w ms, null = brak, NaN = nieczytelny.
 function pause(s,at,cause,asked=null){
  let wait=STEPS[s.step];
  if(cause==='refused'||Number.isNaN(asked))wait=Math.max(wait,REFUSED);
  if(Number.isFinite(asked))wait=Math.max(wait,asked);
  // Znany jest tylko dokładny Retry-After. Brak nagłówka może oznaczać, że ukrył go CORS. Błędna treść po HTTP 200 nie jest odmową.
  const unresolved=Number.isFinite(asked)?false:cause==='content'&&asked===null?s.unresolved:true;
  return {...extend(s,at+wait,cause),open:false,unresolved,step:Math.min(s.step+1,STEPS.length-1)};
 }
 function normalize(input,now,backup,mark=0){
  const raw=upgrade(input);let s;
  if(raw===undefined||raw===null)s=fresh();
  else if(!valid(raw))s={...fresh(),windowStart:now,used:LIMIT,pauseUntil:now+REFUSED,pauseCause:'unknown',step:STEPS.length-1,unresolved:true}; // uszkodzony zapis mógł zawierać przerwę
  else s={...raw};
  for(const k of ['windowStart','lastStart'])if(s[k]>now)s[k]=now; // cofnięty zegar: okno liczone od teraz, bez odnowienia
  if(validBackup(backup)){
   if(raw&&valid(raw)&&s.open&&backup.attempt===raw.lastStart)s={...s,open:false,step:backup.step,unresolved:backup.unresolved};
   if(backup.until>now||raw===undefined||raw===null)s=extend({...s,step:Math.max(s.step,backup.step),unresolved:s.unresolved||backup.unresolved},backup.until,backup.cause);
  }
  if(s.used&&now-s.windowStart>=WINDOW)s.used=0;
  if(s.pauseUntil<=now){s.pauseUntil=0;s.pauseCause='';}
  // Najwyższy znany numer, także z uszkodzonego zapisu i z osobnej kopii, której nie rusza starsza wersja aplikacji.
  s.rejected=Math.max(s.rejected,version(mark)?mark:0,raw&&version(raw.rejected)?raw.rejected:0);
  return s;
 }
 // Wynik próby zapisywany na stan zmieniony przez inną wersję lub kartę: zawsze wygrywa ostrzejsze ograniczenie.
 function merge(own,input){
  const raw=upgrade(input);if(!valid(raw))return own;
  const rejected=Math.max(own.rejected,raw.rejected);
  if(raw.lastStart===own.lastStart)return {...own,rejected};
  const late=raw.pauseUntil>own.pauseUntil?raw:own;
  return {...own,rejected,windowStart:Math.max(own.windowStart,raw.windowStart),used:Math.max(own.used,raw.used),lastStart:Math.max(own.lastStart,raw.lastStart),open:own.open||raw.open,
   pauseUntil:late.pauseUntil,pauseCause:late.pauseCause,step:Math.max(own.step,raw.step),unresolved:own.unresolved||raw.unresolved};
 }
 // Wywoływane tylko pod blokadą: otwarta próba nie trwa już w żadnej karcie, więc jej wynik jest nieznany.
 function settle(raw,now,backup,mark){
  const s=normalize(raw,now,backup,mark);if(!s.open)return s;
  const next=pause(s,s.lastStart+MAX_ATTEMPT,'unknown');
  return next.pauseUntil>now?next:{...next,pauseUntil:0,pauseCause:''};
 }
 function decide(raw,now,backup,{send=false,probe=false}={},mark=0){
  const s=settle(raw,now,backup,mark);
  if(s.rejected>=QUERY_VERSION)return {action:'rejected',state:s}; // ani czas, ani potwierdzenie tego nie znosi
  if(s.pauseUntil>now)return {action:'pause',until:s.pauseUntil,cause:s.pauseCause,state:s};
  if(s.used>=LIMIT)return {action:'limit',until:s.windowStart+WINDOW,state:s};
  if(s.unresolved&&!probe)return {action:'unresolved',state:s}; // sam upływ czasu nie kończy przerwy serwera
  if(!send)return {action:'ready',state:s};
  return {action:'send',state:{...s,windowStart:s.used?s.windowStart:now,used:s.used+1,lastStart:now,open:true}};
 }
 function view(raw,now,backup,mark){
  const s=normalize(raw,now,backup,mark),paused=s.pauseUntil>now;
  return Object.freeze({ok:true,rejected:s.rejected>=QUERY_VERSION,used:s.used,left:paused?0:LIMIT-s.used,unresolved:s.unresolved||s.open&&now>=s.lastStart+MAX_ATTEMPT,blockedUntil:paused?s.pauseUntil:s.used>=LIMIT?s.windowStart+WINDOW:0});
 }
 // Sekundy albo data HTTP. null = brak nagłówka (albo ukryty przez CORS), NaN = nieczytelny.
 const HTTP_DATE=/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;
 function retryAfter(value,serverDate,now){
  if(value===null||value===undefined)return null;
  const v=String(value).trim();
  if(/^\d+$/.test(v))return Math.min(MAX_TIME,Number(v)*1000);
  if(!HTTP_DATE.test(v)||!Number.isFinite(Date.parse(v)))return NaN;
  const at=Date.parse(v),base=typeof serverDate==='string'&&HTTP_DATE.test(serverDate.trim())?Date.parse(serverDate):NaN;
  return Math.max(0,at-now,Number.isFinite(base)?at-base:0); // zły zegar telefonu nie skraca przerwy
 }
 const causeOf=status=>status===429?'limit':status===400?'query':status>=400&&status<500?'refused':'server';

 // ---------- komunikaty ----------
 function fail(code,message,{until=0,counted=false}={}){const e=new Error(message);e.name='NTOverpassError';e.code=code;e.until=until;e.counted=counted;return e;}
 function when(at,now){
  const d=new Date(Math.min(MAX_TIME,Math.ceil(at/60000)*60000)),p=n=>String(n).padStart(2,'0'),hour=p(d.getHours())+':'+p(d.getMinutes());
  return new Date(now).toDateString()===d.toDateString()?hour:p(d.getDate())+'.'+p(d.getMonth()+1)+'.'+d.getFullYear()+' '+hour;
 }
 const REASON={unknown:'Serwer danych o drogach nie odpowiedział.',limit:'Serwer danych o drogach poprosił o przerwę.',server:'Serwer danych o drogach jest teraz niedostępny.',refused:'Serwer danych o drogach odmówił odpowiedzi.',query:'Serwer nie przyjął zapytania.',content:'Serwer danych o drogach zwrócił nieprawidłowe dane.'};
 const REJECTED='Kontrola dróg wymaga aktualizacji aplikacji.',UNAVAILABLE='Kontrola dróg jest niedostępna: przeglądarka nie pozwala zapisać licznika zapytań.',BUSY='Kontrola dróg trwa w innej karcie. Spróbuj za chwilę.',UNSAVED='Nie udało się zapisać wyniku poprzedniej kontroli. Wysyłanie jest wstrzymane do czasu zapisu.',UNRESOLVED='Nie wiadomo, czy serwer danych o drogach zakończył przerwę. Kontrolę musisz potwierdzić osobno.';
 const paused=(until,cause,now)=>(REASON[cause]||REASON.unknown)+' Spróbuj po '+when(until,now)+'.';

 // env: {locks, transact(fn), read(), backup:{read,write,clear}, mark:{read,write}, fetch, now, setTimeout, clearTimeout, online, post}
 function create(env){
  const listeners=new Set();let timer=null,unsaved=null;
  let snapshot=Object.freeze({ok:null,rejected:false,used:0,left:LIMIT,unresolved:false,blockedUntil:0});
  const now=()=>Math.floor(env.now());
  const copy=()=>{try{return env.backup.read();}catch(_){return null;}};
  const mark=()=>{try{const n=env.mark?.read();return version(n)?n:0;}catch(_){return 0;}};
  // Numer tylko rośnie: starsza karta nie może nadpisać wyższego.
  function keepMark(n){try{if(n>mark())env.mark?.write(n);}catch(_){}}
  const current=raw=>unsaved?merge(unsaved,raw):raw;
  function publish(next){
   snapshot=next;if(timer!==null)env.clearTimeout(timer);timer=null;
   if(next.blockedUntil>now())timer=env.setTimeout(()=>{timer=null;void refresh();},Math.min(next.blockedUntil-now()+50,2000000000)); // tylko odświeża napis; niczego nie wysyła
   for(const f of listeners)try{f(snapshot);}catch(_){}
  }
  const down=()=>publish(Object.freeze({ok:false,rejected:false,used:0,left:0,unresolved:false,blockedUntil:0}));
  async function refresh(){
   if(!env.locks||!env.transact){down();return snapshot;}
   try{const raw=await env.read();publish(view(current(raw),now(),copy(),mark()));}catch(_){down();}
   return snapshot;
  }
  // unsaved: wynik, którego nie udało się zapisać. Ma pierwszeństwo i jest zapisywany przy następnej okazji.
  async function transact(fn){
   let state;
   const result=await env.transact(raw=>{const r=fn(current(raw));state=r.state;return r;});
   unsaved=null;keepMark(state.rejected);publish(view(state,now(),copy(),mark()));try{env.post();}catch(_){}
   return result;
  }
  // false = wynik jest tylko w pamięci tej karty; blokady nie wolno wtedy oddać.
  async function store(state){
   unsaved=state;
   for(let i=0;i<2;i++)try{await transact(raw=>({state:merge(state,raw)}));return true;}catch(_){}
   publish(view(state,now(),copy(),mark()));return false;
  }
  async function persist(){
   for(let i=0;unsaved;i++){
    await new Promise(f=>env.setTimeout(f,SAVE_RETRY[Math.min(i,SAVE_RETRY.length-1)]));
    if(unsaved){const state=unsaved;try{await transact(raw=>({state:merge(state,raw)}));}catch(_){}}
   }
  }
  const refused=(until,cause)=>fail('pause',paused(until,cause,now()),{until});
  // Ta karta zna wynik, którego jeszcze nie zapisała.
  function blocked(){
   if(mark()>=QUERY_VERSION||unsaved&&unsaved.rejected>=QUERY_VERSION)throw fail('rejected',REJECTED);
   if(!unsaved)return;if(unsaved.pauseUntil>now())throw refused(unsaved.pauseUntil,unsaved.pauseCause);throw fail('unavailable',UNSAVED);}
  async function admit(options){
   let d;try{d=await transact(raw=>decide(raw,now(),copy(),options,mark()));}catch(_){down();throw fail('unavailable',UNAVAILABLE);}
   if(d.action==='rejected')throw fail('rejected',REJECTED);
   if(d.action==='pause')throw refused(d.until,d.cause);
   if(d.action==='limit')throw fail('limit','Wykorzystano limit '+LIMIT+' kontroli dróg. Spróbuj po '+when(d.until,now())+'.',{until:d.until});
   if(d.action==='unresolved')throw fail('unresolved',UNRESOLVED);
   return d.state;
  }
  // Wynik fn trafia do wywołującego od razu; blokada zostaje do udanego zapisu.
  function locked(fn){
   return new Promise((resolve,reject)=>{
    if(!env.locks||!env.transact){down();reject(fail('unavailable',UNAVAILABLE));return;}
    try{blocked();}catch(e){reject(e);return;}
    const broken=()=>{down();reject(fail('unavailable',UNAVAILABLE));};
    try{
     Promise.resolve(env.locks.request(LOCK,{mode:'exclusive',ifAvailable:true},async lock=>{
      if(!lock){reject(fail('busy',BUSY));return;}
      try{resolve(await fn());}catch(e){if(e&&e.name==='NTOverpassError')reject(e);else broken();}
      if(unsaved)await persist();
     })).catch(broken);
    }catch(_){broken();}
   });
  }
  function guard(job){
   if(job.signal?.aborted)throw fail('cancelled','Przerwano.');
   const problem=job.check?job.check():'';if(problem)throw fail('cancelled',problem);
   if(env.online()===false)throw fail('offline','Brak internetu.');
  }
  async function readText(response){
   if(!response.body||typeof response.body.getReader!=='function'){const t=await response.text();if(t.length>MAX_BYTES)throw fail('size','');return t;}
   const reader=response.body.getReader(),decoder=new TextDecoder();let size=0,text='';
   for(;;){
    const {done,value}=await reader.read();if(done)return text+decoder.decode();
    size+=value.byteLength;if(size>MAX_BYTES){void reader.cancel().catch(()=>{});throw fail('size','');}
    text+=decoder.decode(value,{stream:true});
   }
  }
  async function attempt(job,body){
   guard(job);let state=await admit({send:true,probe:job.probe===true});
   try{env.backup.clear();}catch(_){} // zgoda na wysłanie oznacza, że zapisana w kopii przerwa minęła
   try{guard(job);}catch(e){await store({...state,open:false});e.counted=true;throw e;} // policzone, ale niewysłane
   const ctrl=new AbortController(),id=env.setTimeout(()=>ctrl.abort(),TIMEOUT);let refusal='',value;
   const before=state;let asked=null,at=0;
   // Najpierw synchronicznie kopie, potem licznik.
   const record=async(next,cause)=>{
    state=next;keepMark(state.rejected);
    try{env.backup.write({v:1,attempt:state.lastStart,until:state.pauseUntil,cause,step:state.step,unresolved:state.unresolved});}catch(_){}
    await store(state);
   };
   // Retry-After liczy się od nagłówków, przerwa 5/15/60 od końca próby. Wygrywa dłuższa.
   const conclude=async cause=>{
    refusal=cause;const next=pause(before,now(),cause,Number.isFinite(asked)?Math.max(0,at+asked-now()):asked);
    if(cause==='query')next.rejected=Math.max(next.rejected,QUERY_VERSION);
    await record(next,cause);
   };
   try{
    const response=await env.fetch(URL,{method:'POST',mode:'cors',headers:{'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8'},body:'data='+encodeURIComponent(body),
     signal:ctrl.signal,credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'strict-origin'});
    at=now();asked=retryAfter(response.headers.get('Retry-After'),response.headers.get('Date'),at);
    if(response.status!==200){
     await conclude(causeOf(response.status));
     try{await readText(response);}catch(_){} // treść nie zmienia zapisanego wyniku
    }else{
     // HTTP 200 z Retry-After: termin zapisany jak dla odpowiedzi utraconej, zanim zacznie się odczyt treści.
     if(asked!==null)await record(pause(before,at,'unknown',asked),'unknown');
     const type=response.headers.get('Content-Type')||'',text=await readText(response);
     try{if(!/^application\/json\b/i.test(type.trim()))throw Error('typ');value=job.verify(text);}
     catch(_){await conclude('content');}
    }
   }catch(e){
    if(!refusal)await conclude(e&&e.code==='size'?'content':'unknown'); // sieć, CORS, limit czasu, przerwana treść: wynik nieznany
   }finally{env.clearTimeout(id);}
   if(refusal==='query')throw fail('query',REASON.query+' '+REJECTED,{counted:true});
   if(refusal)throw fail(refusal,paused(state.pauseUntil,refusal,now()),{until:state.pauseUntil,counted:true});
   const done={...before,open:false,step:0,unresolved:Number.isNaN(asked)};
   if(asked===null)await store(done);
   else await record(extend(done,at+(Number.isNaN(asked)?REFUSED:asked),'limit'),'limit'); // wynik jest poprawny, ale serwer prosi o przerwę
   return value;
  }
  /* send({ids, verify, check, signal, probe}) → wynik verify(tekst) albo NTOverpassError.
   * verify musi rzucić wyjątek dla niepełnej lub błędnej odpowiedzi. check(): '' = można wysłać, inaczej powód rezygnacji.
   * probe:true: użytkownik potwierdził kontrolę mimo nierozstrzygniętego stanu serwera.
   * signal: przed wysłaniem rezygnuje z próby. Po wysłaniu oddaje sterowanie od razu, ale bramka nadal odbiera odpowiedź i zapisuje jej wynik. */
  async function send(job){
   const body=query(job.ids);
   if(typeof job.verify!=='function')throw fail('query','Brak kontroli odpowiedzi.');
   guard(job);
   const work=locked(()=>attempt(job,body));
   if(!job.signal)return work;
   return new Promise((resolve,reject)=>{
    const stop=()=>reject(fail('cancelled','Przerwano.'));job.signal.addEventListener('abort',stop,{once:true});
    work.then(resolve,reject).finally(()=>job.signal.removeEventListener('abort',stop));
   });
  }
  // Czy można teraz wysłać zapytanie. Niczego nie wysyła i nie zużywa limitu.
  const ready=({probe=false}={})=>locked(async()=>{await admit({probe});});
  return Object.freeze({LIMIT,WINDOW,MAX_WAYS,send,ready,refresh,view:()=>snapshot,when:at=>when(at,now()),onChange(f){listeners.add(f);return ()=>listeners.delete(f);}});
 }

 // ---------- przeglądarka ----------
 function browserEnv(w){
  const IDB_TIMEOUT=5000;
  // Jedna transakcja: odczyt, decyzja i zapis. fn===null = tylko odczyt, bez tworzenia pustej bazy.
  function run(fn){
   return new Promise((resolve,reject)=>{
    let db=null,tx=null,done=false,result;
    const end=(f,x)=>{if(done)return;done=true;clearTimeout(id);try{db?.close();}catch(_){}f(x);};
    const id=setTimeout(()=>{try{tx?.abort();}catch(_){}end(reject,Error('IDB_TIMEOUT'));},IDB_TIMEOUT);
    let open,missing=false;try{open=w.indexedDB.open(DB,1);}catch(e){end(reject,e);return;}
    open.onupgradeneeded=()=>{if(fn)open.result.createObjectStore(STORE);else{missing=true;open.transaction.abort();}};
    open.onerror=e=>{e.preventDefault?.();if(missing)end(resolve,undefined);else end(reject,open.error||Error('IDB_OPEN'));};
    open.onblocked=()=>end(reject,Error('IDB_BLOCKED'));
    open.onsuccess=()=>{
     db=open.result;if(done){db.close();return;}
     db.onversionchange=()=>db.close();
     try{
      tx=db.transaction(STORE,fn?'readwrite':'readonly');const store=tx.objectStore(STORE),get=store.get(KEY);
      get.onsuccess=()=>{try{if(!fn){result=get.result;return;}result=fn(get.result);store.put(result.state,KEY);}catch(e){try{tx.abort();}catch(_){}end(reject,e);}};
      tx.oncomplete=()=>end(resolve,result);tx.onabort=tx.onerror=()=>end(reject,tx.error||Error('IDB_TX'));
     }catch(e){end(reject,e);}
    };
   });
  }
  const backup={read(){const t=w.localStorage.getItem(BACKUP);return t?JSON.parse(t):null;},write(b){w.localStorage.setItem(BACKUP,JSON.stringify(b));},clear(){if(w.localStorage.getItem(BACKUP)!==null)w.localStorage.removeItem(BACKUP);}};
  const mark={read(){const t=w.localStorage.getItem(MARK);return t!==null&&/^\d{1,7}$/.test(t)?Number(t):0;},write(n){w.localStorage.setItem(MARK,String(n));}};
  let channel=null,idb=false;try{idb=!!w.indexedDB;}catch(_){}
  let locks=null;try{locks=w.navigator.locks;}catch(_){}
  return {locks:locks&&typeof locks.request==='function'?locks:null,transact:idb?run:null,read:()=>run(null),backup,mark,
   fetch:(...a)=>w.fetch(...a),now:()=>Date.now(),setTimeout:(f,ms)=>setTimeout(f,ms),clearTimeout:id=>clearTimeout(id),online:()=>w.navigator.onLine,
   post:()=>channel?.postMessage(0),
   listen(f){try{channel=new w.BroadcastChannel(CHANNEL);channel.onmessage=f;}catch(_){channel=null;}}};
 }
 return Object.freeze({URL,QUERY_VERSION,LIMIT,WINDOW,MAX_WAYS,MAX_BYTES,TIMEOUT,MAX_ATTEMPT,SAVE_RETRY,STEPS,REFUSED,BACKUP,MARK,FIELDS,LOCK,query,fresh,valid,normalize,settle,merge,decide,pause,view,retryAfter,causeOf,when,
  create:env=>{const g=create(env);env.listen?.(()=>{void g.refresh();});return g;},browserEnv});
});
