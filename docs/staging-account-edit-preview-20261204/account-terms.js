// REG-01: akceptacja regulaminu zalogowanego konta. Tylko odczyt i zapis w Supabase; bez interfejsu i bez pamięci przeglądarki.
// Zasada: dostęp daje wyłącznie odczytany z serwera WŁASNY wpis dla wersji, która obowiązuje PO odczycie wpisu.
// Brak odpowiedzi, błąd i nieoczekiwane dane to zawsze 'error', nigdy zgoda.
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.NTAccountTerms=factory();})(typeof self!=='undefined'?self:this,function(){
 'use strict';
 const ERROR=Object.freeze({state:'error',document:null});
 function readDocument(row,lang){
  if(!row||row.lang!==lang||!/^[0-9]{1,3}\.[0-9]{1,3}$/.test(row.version)||row.url!=='regulamin-'+row.version+'-'+lang+'.html')return null;
  return Object.freeze({version:row.version,lang,url:row.url});
 }
 function create({client,lang='pl',timeout=15000}){
  const limited=work=>{let timer;return Promise.race([Promise.resolve().then(work),new Promise((_,no)=>{timer=setTimeout(()=>no(Error('timeout')),timeout);})]).finally(()=>clearTimeout(timer));};
  async function read(userId){
   const db=client();if(!db||!userId)return ERROR;
   const own=await db.from('terms_acceptances').select('user_id,version').eq('user_id',userId);
   if(own.error||!Array.isArray(own.data)||own.data.some(r=>r.user_id!==userId))return ERROR;
   // Kolejność ma znaczenie: obowiązująca wersja jest czytana po wpisach, więc dawny wpis nie otworzy konta po zmianie dokumentu.
   const current=await db.from('terms_current').select('version,lang,url').eq('lang',lang).maybeSingle();
   const doc=current.error?null:readDocument(current.data,lang);
   return doc?{state:own.data.some(r=>r.version===doc.version)?'accepted':'required',document:doc}:ERROR;
  }
  async function check(userId){try{return await limited(()=>read(userId));}catch(_){return ERROR;}}
  // Żądanie zapisu niesie konto, które kliknęło. Baza przyjmuje je tylko wtedy, gdy to samo konto uwierzytelnia TO żądanie (RLS),
  // więc zmiana sesji w dowolnej chwili kończy się odmową, a nie wpisem dla innego konta. Wcześniejsze sprawdzenie sesji by tego nie dało.
  // Wynik zapisu (sukces, duplikat, odmowa, utracona odpowiedź) nie rozstrzyga. Rozstrzyga ponowny odczyt.
  async function accept(userId,document){
   if(!document||!userId)return ERROR;
   try{
    await limited(()=>client().from('terms_acceptances').insert({user_id:userId,version:document.version,lang:document.lang}));
   }catch(_){/* decyduje odczyt poniżej */}
   return check(userId);
  }
  return Object.freeze({check,accept});
 }
 return Object.freeze({create});
});
