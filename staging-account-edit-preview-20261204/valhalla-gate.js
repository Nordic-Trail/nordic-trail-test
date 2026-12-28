/* NORDIC TRAIL — LIMIT-01A: jedna bramka dla wszystkich zapytań do serwera Valhalla/FOSSGIS.
 *
 * Wspólne dla wszystkich kart i okien tej przeglądarki pod tym samym adresem:
 *  - limit 6 prób w stałym oknie 15 minut (od pierwszej próby), odstęp i pauza po odmowie serwera;
 *  - najwyżej jedno zapytanie naraz. Blokada Web Locks trwa od sprawdzenia licznika do odczytania całej odpowiedzi i zapisania stanu;
 *  - licznik w IndexedDB, zapisany PRZED wysłaniem. Bez wspólnego licznika lub blokady nic nie jest wysyłane.
 * Próba bez zapisanego końca = stan nieznany: mogła zakończyć się odmową, której czasu już nie znamy. Wysyłanie jest wstrzymane BEZTERMINOWO:
 * upływ czasu nie dowodzi, że serwer zakończył przerwę. Odblokowuje wyłącznie poprawna odpowiedź serwera na jedną próbę kontrolną
 * (send z probe:true), którą użytkownik uruchamia i potwierdza sam, najwcześniej po PROBE_AFTER. Zwykłe i automatyczne zapytania są wtedy odrzucane.
 *  - karta, która nie może zapisać końca, trzyma blokadę i ponawia sam zapis; inne karty w tym czasie nie wysyłają;
 *  - karta zamykana lub odświeżana po wysłaniu zapytania, a przed poznaniem wyniku, zostawia stan nieznany, tak samo jak awaria: przerwanie
 *    zapytania w przeglądarce nie dowodzi, że serwer go nie policzył ani że nie odmówił. Odmowa, która już dotarła, jest zapisywana ze swoją pauzą;
 *  - „Anuluj” po wysłaniu zatrzymuje tylko planer. Bramka trzyma blokadę i odbiera odpowiedź, bo odmowa z Retry-After dotyczy też anulowanych zapytań;
 *  - brak pełnej odpowiedzi do limitu czasu = stan nieznany, także po anulowaniu;
 *  - błąd połączenia jest uznawany za wynik dopiero po SAVE_RETRY[0], bo przeglądarka może przerwać zapytanie tuż przed pagehide;
 *  - czas przerwy po odmowie trafia od razu także do localStorage. Ta kopia może tylko wydłużyć przerwę lub podać jej dokładny czas, nigdy odblokować;
 *  - gdy nie ma ani zapisu końca, ani kopii tej próby, następna karta zapisuje stan nieznany.
 * Zapis zawiera tylko liczby, czasy i kod przyczyny pauzy: bez współrzędnych, trasy, konta i rodzaju zapytania.
 * Bez automatycznych ponowień. Moduł nie zna trasy ani zgody: warunki sprawdza funkcja check() podana przez planer.
 */
(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.NordicValhallaGate=api.create(api.browserEnv(root));
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const LIMIT=6,WINDOW=900000;
 const START_GAP=1650,END_GAP=1000; // od startu poprzedniej próby i od jej końca (OPTIONS mogło opóźnić właściwe zapytanie)
 const QUEUE=30000;                 // najdłuższe czekanie na inną kartę
 const MAX_ATTEMPT=30000;           // dłużej niż każdy limit czasu próby; granica dla próby przerwanej
 // Najwcześniejsza próba kontrolna po próbie o nieznanym wyniku i po kolejnych nierozstrzygniętych próbach kontrolnych. To minimum czekania, nie dowód końca przerwy.
 const PROBE_AFTER=Object.freeze([1,2,4,8,24].map(h=>h*3600000));
 const SAVE_RETRY=Object.freeze([1000,2000,5000,10000,30000]); // ponawianie zapisu końca; potem co 30 s, dopóki karta działa
 const PAUSE=Object.freeze({429:300000,403:300000,503:300000,net:60000}),MIN_RETRY=60000;
 const LOCK='nt-valhalla-v1',DB='nt-valhalla-gate',STORE='state',KEY='v1',CHANNEL='nt-valhalla-v1',BACKUP='nt-valhalla-gate-pause-v1';
 const FIELDS=Object.freeze(['v','windowStart','used','lastStart','lastEnd','open','pauseUntil','pauseCause','unknown','probeAt','probeStep']);
 const CAUSES=['','429','403','503','net'],MAX_TIME=8.64e15;

 // ---------- stan (funkcje czyste) ----------
 const fresh=()=>({v:1,windowStart:0,used:0,lastStart:0,lastEnd:0,open:false,pauseUntil:0,pauseCause:'',unknown:false,probeAt:0,probeStep:0});
 const time=n=>Number.isSafeInteger(n)&&n>=0&&n<=MAX_TIME;
 function valid(s){
  return !!s&&typeof s==='object'&&s.v===1&&Object.keys(s).length===FIELDS.length&&FIELDS.every(k=>k in s)&&
   [s.windowStart,s.lastStart,s.lastEnd,s.pauseUntil,s.probeAt].every(time)&&Number.isInteger(s.used)&&s.used>=0&&s.used<=LIMIT&&typeof s.open==='boolean'&&typeof s.unknown==='boolean'&&Number.isInteger(s.probeStep)&&s.probeStep>=0&&s.probeStep<PROBE_AFTER.length&&CAUSES.includes(s.pauseCause);
 }
 // Uszkodzony zapis mógł zawierać przerwę serwera: limit działa jak wykorzystany, a stan jest nieznany.
 function normalize(raw,now){
  if(raw===undefined||raw===null)return fresh();
  if(!valid(raw))return {...fresh(),windowStart:now,used:LIMIT,unknown:true,probeAt:Math.min(MAX_TIME,now+PROBE_AFTER[0])};
  const s={...raw};
  for(const k of ['windowStart','lastStart','lastEnd'])if(s[k]>now)s[k]=now; // cofnięty zegar: okno i odstęp liczone od teraz, bez odnowienia
  if(s.used&&now-s.windowStart>=WINDOW)s.used=0;
  if(s.pauseUntil<=now){s.pauseUntil=0;s.pauseCause='';}
  return s;
 }
 // Kopia przerwy: {v, attempt (czas startu próby), until, cause, exact}. Nieprawidłowa kopia jest pomijana, bo i tak niczego nie odblokowuje.
 function validBackup(b){return !!b&&typeof b==='object'&&b.v===1&&Object.keys(b).length===5&&time(b.attempt)&&time(b.until)&&['429','403','503'].includes(b.cause)&&typeof b.exact==='boolean';}
 function extend(s,until,cause){return until>s.pauseUntil?{...s,pauseUntil:Math.min(MAX_TIME,until),pauseCause:cause}:s;} // istniejąca dłuższa przerwa nie jest skracana
 function undecided(s,from,step){const n=Math.min(step,PROBE_AFTER.length-1);return {...s,unknown:true,probeStep:n,probeAt:Math.max(s.probeAt,Math.min(MAX_TIME,from+PROBE_AFTER[n]))};}
 const decided=s=>({...s,unknown:false,probeAt:0,probeStep:0});
 // Wynik próby: {pause:{until,cause,exact}|null, confirmed, sent}. Stan nieznany kończy tylko potwierdzona odpowiedź albo odmowa z dokładnym czasem.
 function conclude(s,at,{pause=null,confirmed=false,sent=true}={}){
  s={...s,open:false,lastEnd:Math.max(s.lastEnd,at)};
  if(s.unknown&&sent)s=confirmed||pause&&pause.exact?decided(s):undecided(s,at,s.probeStep+1);
  return pause?extend(s,pause.until,pause.cause):s;
 }
 // Wywoływane wyłącznie przez kartę trzymającą blokadę: otwarta próba oznacza więc wynik nieznany, a nie próbę w toku.
 function settle(s,now,backup){
  if(!s.open)return s;
  const end=Math.min(now,s.lastStart+MAX_ATTEMPT);
  if(validBackup(backup)&&backup.attempt===s.lastStart)return conclude(s,end,{pause:backup}); // odmowa tej próby zachowana w kopii
  return s.unknown?conclude(s,end):undecided({...s,open:false,lastEnd:Math.max(s.lastEnd,end)},s.lastStart+MAX_ATTEMPT,0);
 }
 function merged(raw,now,backup){const s=normalize(raw,now);return validBackup(backup)&&backup.until>now?extend(s,backup.until,backup.cause):s;}
 function decide(raw,now,{backup=null,probe=false}={}){
  let s=settle(normalize(raw,now),now,backup);if(validBackup(backup)&&backup.until>now)s=extend(s,backup.until,backup.cause);
  if(s.unknown){
   const until=Math.max(s.probeAt,s.pauseUntil);
   if(!probe||until>now)return {action:'unknown',until,state:s};
  }else if(probe)return {action:'resolved',state:s}; // inna karta już wyjaśniła stan: próba kontrolna jest zbędna
  if(s.pauseUntil>now)return {action:'pause',until:s.pauseUntil,cause:s.pauseCause,state:s};
  if(s.used>=LIMIT)return {action:'limit',until:s.windowStart+WINDOW,state:s};
  const wait=Math.max(s.lastStart+START_GAP,s.lastEnd+END_GAP)-now;
  if(wait>0)return {action:'wait',wait,state:s};
  return {action:'send',state:{...s,windowStart:s.used?s.windowStart:now,used:s.used+1,lastStart:now,open:true}};
 }
 function finish(raw,now,outcome){
  let s=normalize(raw,now);
  if(!s.used)s={...s,used:1,windowStart:now}; // okno minęło w trakcie: ta próba nadal się liczy
  return conclude({...s,lastEnd:Math.min(s.lastEnd,now)},now,outcome);
 }
 function view(raw,now,backup){
  const s=merged(raw,now,backup),paused=s.pauseUntil>now,probeAt=s.unknown?Math.max(s.probeAt,s.pauseUntil):0;
  return Object.freeze({ok:true,used:s.used,left:paused||s.unknown?0:LIMIT-s.used,resetAt:s.used?s.windowStart+WINDOW:0,pauseUntil:paused?s.pauseUntil:0,pauseCause:paused?s.pauseCause:'',
   unknown:s.unknown,probeAt,probeReady:s.unknown&&probeAt<=now});
 }
 // Retry-After: sekundy albo data HTTP. Poprawna wartość nigdy nie jest skracana. null = brak lub niepoprawna.
 const HTTP_DATE=/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;
 function retryAfter(value,serverDate,now){
  const v=typeof value==='string'?value.trim():'';
  if(/^\d+$/.test(v))return Math.min(MAX_TIME,Number(v)*1000);
  if(!HTTP_DATE.test(v))return null;
  const at=Date.parse(v);if(!Number.isFinite(at))return null;
  // Data serwera, jeśli czytelna, usuwa wpływ źle ustawionego zegara telefonu. Wybierana jest dłuższa z dwóch pauz.
  const base=typeof serverDate==='string'&&HTTP_DATE.test(serverDate.trim())?Date.parse(serverDate):NaN;
  return Math.max(0,at-now,Number.isFinite(base)?at-base:0);
 }
 function pauseFor(status,header,serverDate,now){
  if(![429,403,503].includes(status))return null;
  const asked=retryAfter(header,serverDate,now);
  return {cause:String(status),until:Math.min(MAX_TIME,now+(asked===null?PAUSE[status]:Math.max(MIN_RETRY,asked))),exact:asked!==null};
 }

 // ---------- błędy ----------
 // stop: zakończ całą operację. counted: próba zużyła limit.
 function fail(code,message,{stop=true,counted=false,until=0}={}){
  const e=new Error(message);e.name='NTGateError';e.code=code;e.stop=stop;e.counted=counted;e.until=until;return e;
 }
 function clock(at,now){
  const d=new Date(at),p=n=>String(n).padStart(2,'0'),hour=p(d.getHours())+':'+p(d.getMinutes());
  return new Date(now).toDateString()===d.toDateString()?hour:p(d.getDate())+'.'+p(d.getMonth()+1)+'.'+d.getFullYear()+' '+hour;
 }
 // Pełna minuta w górę: podana godzina nie może być wcześniejsza niż rzeczywista.
 const upTo=at=>Math.min(MAX_TIME,Math.ceil(at/60000)*60000);
 const TEXT={
  unavailable:'Obliczenia online są niedostępne: przeglądarka nie pozwala zapisać wspólnego licznika zapytań.',
  busy:'Inna karta wysyła zapytanie lub zapisuje jego wynik. Spróbuj ponownie za chwilę.',
  limit:(at,now)=>'Wykorzystano limit '+LIMIT+' zapytań. Odnowienie o '+clock(upTo(at),now)+'.',
  settling:'Zapisywanie wyniku zapytania. Spróbuj ponownie za chwilę.',
  unsaved:'Nie udało się zapisać wyniku poprzedniego zapytania. Wysyłanie jest wstrzymane do czasu zapisu.',
  unknown:(at,now)=>'Nie wiadomo, czy serwer tras zakończył przerwę w zapytaniach. Wysyłanie jest wstrzymane.'+(at<=now?' Możesz sprawdzić połączenie z serwerem.':' Sprawdzenie połączenia będzie możliwe: '+clock(upTo(at),now)+'.'),
  resolved:'Stan serwera został już wyjaśniony w innej karcie. Próba kontrolna nie jest potrzebna.',
  pause:(at,now,cause)=>(cause==='net'?'Krótka przerwa po błędzie połączenia':'Serwer tras odmówił kolejnych zapytań. Przerwa')+' do '+clock(upTo(at),now)+'.'
 };

 // env: {locks, transact(fn), read(), keep(), onLeave(f), backup:{read(),write(b),clear()}, fetch, now, setTimeout, clearTimeout, online, post}
 function create(env){
  const listeners=new Set();let snapshot=Object.freeze({ok:null,used:0,left:LIMIT,resetAt:0,pauseUntil:0,pauseCause:'',unknown:false,probeAt:0,probeReady:false}),timer=null;
  let unsaved=null; // {until, cause} — ta karta zna wynik próby, ale nie zdołała go zapisać
  // Trwająca próba tej karty: {raw, outcome, end, keep, abort, known, lost}. known: wynik ustalony (odmowa dotarła albo próba się zakończyła).
  // lost: strona zniknęła albo minął limit czasu po wysłaniu, a przed poznaniem wyniku. Tego stanu nie cofa już żaden późniejszy zapis tej próby.
  let current=null;
  const now=()=>Math.floor(env.now());
  function publish(next){
   snapshot=next;if(timer)env.clearTimeout(timer);timer=null;
   const at=[next.resetAt,next.pauseUntil,next.probeAt].filter(x=>x>now()).sort((a,b)=>a-b)[0];
   if(at)timer=env.setTimeout(()=>{timer=null;void refresh();},Math.min(at-now()+50,2000000000)); // tylko odświeża napisy; niczego nie wysyła
   for(const f of listeners)try{f(snapshot);}catch(_){}
  }
  const down=()=>Object.freeze({ok:false,used:0,left:0,resetAt:0,pauseUntil:0,pauseCause:'',unknown:false,probeAt:0,probeReady:false});
  const copy=()=>{try{return env.backup?.read()??null;}catch(_){return null;}};
  function show(raw){
   const t=now(),v=view(raw,t,copy());
   const p=unsaved&&unsaved.until>Math.max(t,v.pauseUntil)?{pauseUntil:unsaved.until,pauseCause:unsaved.cause}:null;
   publish(unsaved?Object.freeze({...v,...p,left:0,unsaved:true}):v);
  }
  async function refresh(){
   if(!env.locks||!env.transact){publish(down());return snapshot;}
   try{show(await env.read());}catch(_){publish(down());}
   return snapshot;
  }
  const announce=()=>{try{env.post?.();}catch(_){}};
  async function transact(fn){
   let state;
   const result=await env.transact(raw=>{const r=fn(raw);state=r.state;return r;});
   show(state);announce();return result;
  }
  function sleep(ms,signal){
   return new Promise((resolve,reject)=>{
    const id=env.setTimeout(()=>{signal?.removeEventListener('abort',stop);resolve();},ms);
    function stop(){env.clearTimeout(id);reject(fail('cancelled','Anulowano.'));}
    if(signal?.aborted)stop();else signal?.addEventListener('abort',stop,{once:true});
   });
  }
  function blocked(){
   if(!unsaved)return;
   if(unsaved.until>now())throw fail('pause',TEXT.pause(unsaved.until,now(),unsaved.cause),{until:unsaved.until});
   throw fail('unavailable',unsaved.settling?TEXT.settling:TEXT.unsaved);
  }
  function guard({signal,check}){
   if(signal?.aborted)throw fail('cancelled','Anulowano.');
   const problem=check?check():'';if(problem)throw fail('cancelled',problem);
   if(env.online()===false)throw fail('offline','Brak internetu.');
  }
  // Cała próba pod blokadą: licznik → odstęp → licznik → zapytanie → pełna odpowiedź → zapis stanu.
  // Zwraca {error|value, save}. save: funkcja ponawiająca zapis końca; dopóki się nie uda, blokady nie wolno oddać.
  // abandon(): wywoływane przy anulowaniu po wysłaniu; oddaje sterowanie planerowi, próba trwa dalej.
  async function attempt(job,abandon){
   let keep=null,d=null,own=null;const leave=new AbortController();
   try{
    try{keep=await env.keep();}catch(_){publish(down());throw fail('unavailable',TEXT.unavailable);} // połączenie do domknięcia zapisu przy zamykaniu karty
    for(let i=0;;i++){
     guard(job);
     try{d=await transact(raw=>{
      const r=decide(raw,now(),{backup:copy(),probe:job.probe===true});
      if(r.action==='send')own=current={raw:r.state,outcome:{pause:null,confirmed:false,sent:false},end:0,keep,known:false,lost:false,abort:()=>leave.abort()}; // od tej chwili zamknięcie karty domyka także niewysłaną próbę
      return r;
     });}
     catch(_){current=null;publish(down());throw fail('unavailable',TEXT.unavailable);}
     if(d.action==='unknown')throw fail('unknown',TEXT.unknown(d.until,now()),{until:d.until});
     if(d.action==='resolved')throw fail('resolved',TEXT.resolved);
     if(d.action==='pause')throw fail('pause',TEXT.pause(d.until,now(),d.cause),{until:d.until});
     if(d.action==='limit')throw fail('limit',TEXT.limit(d.until,now()),{until:d.until});
     if(d.action==='send')break;
     if(i>=5)throw fail('unavailable',TEXT.unavailable);
     await sleep(d.wait,job.signal);
    }
   }catch(error){keep?.close();return {error,save:null};}
   const out={save:null};
   try{env.backup?.clear();}catch(_){} // decyzja „send” oznacza, że zapisana w kopii przerwa minęła
   try{
    try{guard(job);job.onSend?.();if(leave.signal.aborted||job.signal?.aborted)throw fail('cancelled','Anulowano.');}catch(e){e.counted=true;throw e;} // anulowano między zapisem a wysłaniem: policzone, niewysłane
    own.outcome.sent=true;job.signal?.addEventListener('abort',abandon,{once:true});out.value=await exchange(job,leave.signal,own);
   }catch(e){out.error=e;}finally{job.signal?.removeEventListener('abort',abandon);}
   own.end=now();
   const save=async()=>{own.known=true;await transact(raw=>({state:closing(raw===undefined?own.raw:raw,own)}));current=null;unsaved=null;keep.close();};
   // Błąd połączenia mógł powstać dlatego, że strona właśnie znika. Planer dostaje go od razu, ale zapis i zwolnienie blokady czekają.
   if(out.error?.code==='net'&&!own.lost){const p=own.outcome.pause;unsaved={until:p?p.until:0,cause:p?p.cause:'',settling:true};out.save=()=>{if(unsaved)unsaved.settling=false;return save();};return out;}
   try{await save();}catch(_){try{await save();}catch(__){
    const p=own.outcome.pause;unsaved=p?{until:p.until,cause:p.cause}:{until:0,cause:''};out.save=save;
   }}
   return out;
  }
  async function persist(save){
   for(let i=0;;i++){
    await sleep(SAVE_RETRY[Math.min(i,SAVE_RETRY.length-1)]);
    try{await save();await refresh();return;}catch(_){}
   }
  }
  // Stan po próbie. Wynik utracony: dokładnie to, co następna karta zapisałaby po awarii.
  const closing=(raw,c)=>c.lost?settle(normalize(raw,now()),now(),null):finish(raw,c.end||now(),c.outcome);
  // Zamykanie lub odświeżanie karty: zapis wysłany synchronicznie przez otwarte połączenie. Jeśli się nie uda, próba pozostaje otwarta = też stan nieznany.
  env.onLeave?.(()=>{
   if(!current)return;
   const c=current;
   if(c.outcome.sent&&!c.known)c.lost=true; // przed abort(): przerwanie nie może uchodzić za wynik
   try{c.keep.put(closing(c.raw,c));}catch(_){}
   c.abort();
  });
  async function exchange({url,body,timeout,maxLength,probe,verify},leaving,own){
   const ctrl=new AbortController(),stop=()=>ctrl.abort();let late=false;
   const id=env.setTimeout(()=>{late=true;ctrl.abort();},timeout);
   leaving.addEventListener('abort',stop,{once:true}); // sygnał planera celowo nie przerywa zapytania
   const counted={counted:true};
   try{
    const response=await env.fetch(url,{method:'POST',mode:'cors',headers:{'Content-Type':'application/json','X-Client-Id':'nordic-trail.github.io'},
     body,signal:ctrl.signal,credentials:'omit',cache:'no-store',referrerPolicy:'strict-origin'});
    if(!response.ok){
     const pause=pauseFor(response.status,response.headers.get('Retry-After'),response.headers.get('Date'),now());
     if(pause){
      own.outcome.pause=pause;own.known=true; // odmowa dotarła: zamknięcie karty zachowa tę pauzę
      // Kopia od razu, synchronicznie, zanim cokolwiek innego może zawieść. Wcześniejsza dłuższa przerwa zostaje.
      try{const old=copy(),longer=validBackup(old)&&old.until>pause.until;env.backup?.write({v:1,attempt:own.raw.lastStart,until:longer?old.until:pause.until,cause:pause.cause,exact:pause.exact});}catch(_){}
     }
     try{await response.text();}catch(_){} // odmowa też jest odczytana do końca przed zwolnieniem blokady
     throw fail('http','HTTP '+response.status+(response.status===429?' — limit serwera demonstracyjnego.':'.'),{stop:!!pause,counted:true});
    }
    const text=await response.text();
    if(text.length>maxLength)throw fail('size','Zbyt duża odpowiedź serwera.',{stop:false,counted:true});
    if(probe){try{verify(text);own.outcome.confirmed=true;}catch(_){throw fail('invalid','Odpowiedź serwera jest nieprawidłowa.',{counted:true});}} // samo HTTP 200 nie wystarcza
    return text;
   }catch(e){
    if(e&&e.name==='NTGateError')throw e;
    if(leaving.aborted)throw fail('cancelled','Anulowano.',counted);
    if(late){own.lost=true;throw fail('timeout','Limit czasu. Serwer mógł odmówić, więc wysyłanie jest wstrzymane.',counted);} // serwer mógł odmówić później: stan nieznany
    // Odmowa bez nagłówków CORS wygląda w przeglądarce jak zwykły błąd połączenia, dlatego krótka wspólna pauza.
    if(env.online()!==false)own.outcome.pause={cause:'net',until:now()+PAUSE.net,exact:false};
    throw fail('net','Błąd połączenia lub CORS.',counted);
   }finally{env.clearTimeout(id);}
  }
  /* send({url, body, timeout, maxLength, signal, check, onQueue, onSend, probe, verify}) → tekst odpowiedzi albo NTGateError.
   * check(): '' = można wysłać, inaczej powód rezygnacji. onQueue(own): czekamy na inną kartę albo (own) na odpowiedź na wcześniejsze zapytanie tej karty.
   * signal: przed wysłaniem rezygnuje z próby; po wysłaniu odrzuca wynik od razu, ale bramka nadal czeka na odpowiedź.
   * probe:true: próba kontrolna w stanie nieznanym, tylko po potwierdzeniu użytkownika; verify(tekst) musi przejść, aby odblokować wysyłanie. */
  async function send(job){
   if(!env.locks||!env.transact){publish(down());throw fail('unavailable',TEXT.unavailable);}
   blocked();guard(job);
   const queue=new AbortController(),stop=()=>queue.abort();let expired=false,granted=false;
   const limit=env.setTimeout(()=>{expired=true;queue.abort();},QUEUE),notice=env.setTimeout(()=>{if(!granted)job.onQueue?.(!!current);},400);
   const clear=()=>{env.clearTimeout(limit);env.clearTimeout(notice);job.signal?.removeEventListener('abort',stop);};
   job.signal?.addEventListener('abort',stop,{once:true});
   return new Promise((resolve,reject)=>{
    env.locks.request(LOCK,{mode:'exclusive',signal:queue.signal},async()=>{
     granted=true;clear();
     const out=await attempt(job,()=>reject(fail('cancelled','Anulowano.',{counted:true})));
     if(out.error)reject(out.error);else resolve(out.value); // po anulowaniu bez skutku: planer dostał już odpowiedź
     if(out.save){show(null);await persist(out.save);} // wynik oddany planerowi, ale blokada zostaje do udanego zapisu
    }).catch(()=>{
     if(!granted&&job.signal?.aborted)reject(fail('cancelled','Anulowano.'));
     else if(!granted&&expired)reject(fail('busy',TEXT.busy));
     else{publish(down());reject(fail('unavailable',TEXT.unavailable,{counted:granted}));}
    }).finally(clear);
   });
  }
  function describe(){
   const v=snapshot,t=now();
   if(v.ok===false)return TEXT.unavailable;
   if(v.unknown&&!v.unsaved)return TEXT.unknown(v.probeAt,t);
   if(v.pauseUntil>t)return TEXT.pause(v.pauseUntil,t,v.pauseCause);
   if(v.unsaved)return unsaved?.settling?TEXT.settling:TEXT.unsaved;
   if(!v.left)return TEXT.limit(v.resetAt,t);
   return 'Pozostałe zapytania testowe: '+v.left+' z '+LIMIT+'.'+(v.used&&v.resetAt>t?' Odnowienie o '+clock(upTo(v.resetAt),t)+'.':'');
  }
  return Object.freeze({LIMIT,WINDOW,send,refresh,view:()=>snapshot,describe,onChange(f){listeners.add(f);return ()=>listeners.delete(f);}});
 }

 // ---------- przeglądarka ----------
 function browserEnv(w){
  const IDB_TIMEOUT=5000;
  // Jedna transakcja: odczyt, decyzja i zapis. Wynik dopiero po jej zakończeniu. fn===null = tylko odczyt.
  function run(fn){
   return new Promise((resolve,reject)=>{
    let db=null,tx=null,done=false,result;
    const end=(f,x)=>{if(done)return;done=true;clearTimeout(id);try{db?.close();}catch(_){}f(x);};
    const id=setTimeout(()=>{try{tx?.abort();}catch(_){}end(reject,Error('IDB_TIMEOUT'));},IDB_TIMEOUT);
    let open;try{open=w.indexedDB.open(DB,1);}catch(e){end(reject,e);return;}
    open.onupgradeneeded=()=>open.result.createObjectStore(STORE);
    open.onerror=()=>end(reject,open.error||Error('IDB_OPEN'));open.onblocked=()=>end(reject,Error('IDB_BLOCKED'));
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
  // Połączenie otwarte na czas próby. put() zleca zapis synchronicznie, bez oczekiwania: tylko tak może zdążyć przed zniknięciem strony.
  function keep(){
   return new Promise((resolve,reject)=>{
    let open,done=false;const id=setTimeout(()=>{done=true;reject(Error('IDB_TIMEOUT'));},IDB_TIMEOUT);
    try{open=w.indexedDB.open(DB,1);}catch(e){clearTimeout(id);reject(e);return;}
    open.onupgradeneeded=()=>open.result.createObjectStore(STORE);
    open.onerror=()=>{clearTimeout(id);reject(open.error||Error('IDB_OPEN'));};
    open.onsuccess=()=>{
     const db=open.result;clearTimeout(id);if(done){db.close();return;}
     db.onversionchange=()=>db.close();
     resolve({put(state){const tx=db.transaction(STORE,'readwrite');tx.objectStore(STORE).put(state,KEY);tx.commit?.();},close(){try{db.close();}catch(_){}}});
    };
   });
  }
  const backup={read(){const t=w.localStorage.getItem(BACKUP);return t?JSON.parse(t):null;},write(b){w.localStorage.setItem(BACKUP,JSON.stringify(b));},clear(){if(w.localStorage.getItem(BACKUP)!==null)w.localStorage.removeItem(BACKUP);}};
  let channel=null;
  let idb=false;try{idb=!!w.indexedDB;}catch(_){}
  const locks=w.navigator&&w.navigator.locks;
  return {locks:locks&&typeof locks.request==='function'?locks:null,transact:idb?run:null,read:()=>run(null),keep,backup,onLeave:f=>w.addEventListener('pagehide',f),
   fetch:(...a)=>w.fetch(...a),now:()=>Date.now(),setTimeout:(f,ms)=>setTimeout(f,ms),clearTimeout:id=>clearTimeout(id),online:()=>w.navigator.onLine,
   post:()=>channel?.postMessage(0),
   listen(f){try{channel=new w.BroadcastChannel(CHANNEL);channel.onmessage=f;}catch(_){channel=null;}}};
 }
 return Object.freeze({LIMIT,WINDOW,START_GAP,END_GAP,QUEUE,MAX_ATTEMPT,PROBE_AFTER,SAVE_RETRY,PAUSE,BACKUP,MIN_RETRY,FIELDS,LOCK,fresh,valid,normalize,decide,finish,view,retryAfter,pauseFor,create:env=>{const g=create(env);env.listen?.(()=>{void g.refresh();});return g;},browserEnv});
});
