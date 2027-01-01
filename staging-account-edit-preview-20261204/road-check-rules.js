/* NORDIC TRAIL — ROADCHECK-01 E1.2: reguły Kontroli dróg dla samochodu osobowego.
 *
 * Wejście: tagi OSM z odpowiedzi Overpass i przejechane fragmenty z odpowiedzi Valhalli. Wyjście: powody ostrzeżeń, grupy i miejsca na trasie.
 * Zasady:
 *  - moduł nie wysyła zapytań, niczego nie zapisuje i nie zmienia trasy. Żaden wynik nie potwierdza prawa przejazdu;
 *  - każdy powód jest zwracany osobno: zakaz nie zasłania warunku, a kierunek nie zasłania zakazu;
 *  - dostęp: motorcar → motor_vehicle → vehicle → access. Oznaczenie szczegółowe wygrywa z ogólnym, a kierunkowe z bezkierunkowym tego samego rodzaju;
 *  - kierunek: edge.forward mówi, czy jedziemy zgodnie z rysunkiem drogi, a edge.traversability, który kierunek RYSUNKU jest otwarty.
 *    traversability=forward występuje także przy jeździe pod prąd, dlatego potrzebne są oba pola. Brak lub sprzeczność = ostrzeżenie zostaje;
 *  - warunki czasowe są opisywane, nigdy rozstrzygane: aplikacja nie zna daty przejazdu. Nierozpoznany warunek jest pokazywany dosłownie;
 *  - limity wysokości, szerokości i masy oraz brody są opisywane, nigdy porównywane z pojazdem: aplikacja nie zna jego wymiarów. Limit prawny, limit fizyczny i szerokość jezdni to różne rzeczy;
 *  - wejściem są tylko tagi DRÓG. Brody, szlabany i bramki zapisane jako punkty nie są sprawdzane (COVERAGE);
 *  - każdy powód wskazuje klucze, z których powstał (keys). Ich pełna treść zawsze trafia do danych technicznych;
 *  - nazwy i warunki z OSM są danymi obcymi: wolno je wyświetlać tylko jako zwykły tekst.
 */
(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.NordicRoadRules=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const MODES=Object.freeze(['motorcar','motor_vehicle','vehicle','access']); // od najbardziej szczegółowego
 const ONEWAY=Object.freeze(['oneway:motorcar','oneway:motor_vehicle','oneway:vehicle','oneway']);
 const FORBIDDEN=Object.freeze({no:'Zakaz przejazdu samochodem',private:'Droga prywatna',agricultural:'Tylko ruch rolniczy',forestry:'Tylko ruch leśny',delivery:'Tylko dostawy',customers:'Tylko dla klientów',
  permit:'Wymagane zezwolenie',emergency:'Tylko służby ratunkowe',official:'Tylko pojazdy uprawnione',military:'Teren wojskowy',bus:'Tylko autobusy'});
 const ALLOWED=new Set(['yes','designated','permissive']);
 const PATHS=new Set(['footway','cycleway','path','steps','bridleway','pedestrian','corridor']);
 const CLASS=Object.freeze({motorway:'Autostrada',trunk:'Droga główna',primary:'Droga główna',secondary:'Droga drugorzędna',tertiary:'Droga lokalna',unclassified:'Droga lokalna',residential:'Ulica',living_street:'Strefa zamieszkania',service:'Droga dojazdowa',track:'Droga gruntowa',
  motorway_link:'Łącznica',trunk_link:'Łącznica',primary_link:'Łącznica',secondary_link:'Łącznica',tertiary_link:'Łącznica'});
 const PATH_NAME=Object.freeze({footway:'Droga dla pieszych',cycleway:'Droga dla rowerów',path:'Ścieżka',steps:'Schody',bridleway:'Droga dla koni',pedestrian:'Strefa piesza',corridor:'Przejście w budynku'});
 // Kolejność = kolejność na liście w obrębie priorytetu. kind: legal = prawo dostępu, technical = stan drogi, vehicle = limit wymiaru lub masy, direction = kierunek, data = brak lub niejasność danych.
 const CAUSES=Object.freeze({
  forbidden:[1,'legal','Zakaz lub brak dostępu'],path:[1,'legal','Droga nie dla samochodów'],against:[1,'direction','Możliwa jazda pod prąd'],
  impassable:[2,'technical','Droga nieprzejezdna'],fourwd:[2,'technical','Tylko napęd 4×4'],
  ford:[2,'technical','Bród'],height:[2,'vehicle','Ograniczenie wysokości'],width:[2,'vehicle','Ograniczenie szerokości pojazdu'],weight:[2,'vehicle','Ograniczenie masy'],limit_value:[2,'data','Nieodczytana wartość limitu'],
  condition:[2,'legal','Ograniczenie warunkowe'],seasonal:[2,'legal','Droga sezonowa'],destination:[2,'legal','Zakaz przejazdu na wylot'],
  oneway_variable:[2,'direction','Zmienny kierunek ruchu'],oneway_condition:[2,'direction','Kierunek zależny od warunku'],direction_access:[2,'direction','Ograniczenie zależne od kierunku'],direction_conflict:[2,'direction','Sprzeczne dane o kierunku'],
  lanes_closed:[2,'legal','Wszystkie pasy niedostępne'],barrier:[2,'data','Przeszkoda na drodze'],track:[2,'data','Droga gruntowa bez danych o dostępie'],path_conflict:[2,'data','Niespójne dane o dostępie'],access_unknown:[2,'data','Nieznane oznaczenie dostępu'],access_other:[2,'data','Inne oznaczenie dostępu'],class_unknown:[2,'data','Nierozpoznany rodzaj drogi'],
  direction_unknown:[3,'direction','Nieustalony kierunek jazdy'],lanes:[3,'legal','Ograniczenia na pasach ruchu'],condition_general:[3,'legal','Warunek dla ogółu pojazdów'],limit_other:[3,'data','Inne oznaczenie limitu'],
  missing:[4,'data','Brak danych o drodze']});
 const ORDER=Object.keys(CAUSES);
 const PRIORITY=Object.freeze({1:'Zakazy i możliwa jazda pod prąd',2:'Sprawdź przed wyjazdem',3:'Nieustalone',4:'Drogi niesprawdzone'});
 const COVERAGE='Nie sprawdzono obiektów zapisanych jako punkty: części brodów, szlabanów i bramek wysokości.';

 // ---------- tekst z OSM ----------
 // Bez znaków sterujących i zmieniających kierunek pisma; długość ograniczona.
 function clean(value,max=120){
  const s=String(value).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g,' ').replace(/\s+/g,' ').trim(),chars=[...s];
  return chars.length>max?chars.slice(0,max-1).join('')+'…':s;
 }
 const has=(tags,key)=>Object.prototype.hasOwnProperty.call(tags,key);
 const get=(tags,key)=>has(tags,key)&&tags[key]!==''?tags[key]:undefined;

 // ---------- warunki (…:conditional) ----------
 const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
 const MONTH=['styczeń','luty','marzec','kwiecień','maj','czerwiec','lipiec','sierpień','wrzesień','październik','listopad','grudzień'];
 const MONTH_OF=['stycznia','lutego','marca','kwietnia','maja','czerwca','lipca','sierpnia','września','października','listopada','grudnia'];
 const DAYS=Object.freeze({Mo:'pon.',Tu:'wt.',We:'śr.',Th:'czw.',Fr:'pt.',Sa:'sob.',Su:'niedz.',PH:'święta',SH:'ferie szkolne'});
 const WORDS=Object.freeze({winter:'zimą',summer:'latem',snow:'na śniegu',wet:'na mokrej nawierzchni','sunset-sunrise':'od zachodu do wschodu słońca','sunrise-sunset':'od wschodu do zachodu słońca','24/7':'całą dobę',destination:'dojazd do celu',delivery:'dostawy',residents:'mieszkańcy'});
 const SIZES=Object.freeze({weight:['masa pojazdu','t'],weightrating:['dopuszczalna masa całkowita','t'],axleload:['nacisk osi','t'],length:['długość pojazdu','m'],width:['szerokość pojazdu','m'],height:['wysokość pojazdu','m']});
 const M='('+MONTHS.join('|')+')',D='(?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)',T='(?:[01]\\d|2[0-4]):[0-5]\\d';
 const DATE=new RegExp('^'+M+'(?: (\\d{1,2}))?(?: ?- ?(?:'+M+'(?: (\\d{1,2}))?|(\\d{1,2})))?(?=$|[ :])[ :]*'),DAY=new RegExp('^('+D+'(?:-'+D+')?(?:, ?'+D+'(?:-'+D+')?)*)(?=$|[ :])[ :]*'),TIME=new RegExp('^'+T+' ?- ?'+T+'(?:, ?'+T+' ?- ?'+T+')*$');
 // Jeden warunek po polsku albo null, gdy choć część jest niezrozumiała.
 function clause(text){
  const word=Object.prototype.hasOwnProperty.call(WORDS,text)?WORDS[text]:null;if(word)return word;
  const size=/^(weight|weightrating|axleload|length|width|height) ?(<=|>=|<|>|=) ?(\d+(?:\.\d+)?)(?: ?(t|m))?$/.exec(text);
  if(size)return size[4]&&size[4]!==SIZES[size[1]][1]?null:SIZES[size[1]][0]+' '+size[2]+' '+size[3].replace('.',',')+' '+SIZES[size[1]][1];
  const out=[];let rest=text,m;
  if((m=DATE.exec(rest))){
   if([m[2],m[4],m[5]].some(d=>d!==undefined&&(Number(d)<1||Number(d)>31))||m[5]&&!m[2])return null;
   const name=(month,day)=>day?Number(day)+' '+MONTH_OF[MONTHS.indexOf(month)]:MONTH[MONTHS.indexOf(month)];
   out.push(name(m[1],m[2])+(m[3]?'–'+name(m[3],m[4]):m[5]?'–'+name(m[1],m[5]):''));rest=rest.slice(m[0].length);
  }
  if((m=DAY.exec(rest))){out.push(m[1].split(/, ?/).map(x=>x.split('-').map(d=>DAYS[d]).join('–')).join(', '));rest=rest.slice(m[0].length);}
  if(rest&&TIME.test(rest)){out.push(rest.split(/, ?/).map(x=>x.replace(/ ?- ?/,'–')).join(', '));rest='';}
  return rest||!out.length?null:out.join(', ');
 }
 const strip=s=>{s=s.trim();if(s[0]!=='('||s.at(-1)!==')')return s;let n=0;for(let i=0;i<s.length;i++){if(s[i]==='(')n++;else if(s[i]===')'&&--n===0&&i<s.length-1)return s;}return n===0?s.slice(1,-1).trim():s;};
 function describe(condition){
  const parts=strip(condition).split(/\s*;\s*/).filter(Boolean).map(rule=>{const all=rule.split(/\s+AND\s+/i).map(x=>clause(strip(x)));return all.includes(null)?null:all.join(' i ');});
  return !parts.length||parts.includes(null)?null:parts.join('; ');
 }
 function split(value){ // średnik w nawiasie należy do warunku
  const out=[];let depth=0,part='';
  for(const c of value){if(c==='(')depth++;else if(c===')')depth--;if(c===';'&&depth===0){out.push(part);part='';}else part+=c;}
  return [...out,part].filter(x=>x.trim());
 }
 const valueText=v=>v==='no'?'zakaz':Object.prototype.hasOwnProperty.call(FORBIDDEN,v)?FORBIDDEN[v].toLowerCase():ALLOWED.has(v)?'dozwolone':v==='destination'?'tylko dojazd do celu':null;
 const DRAWN=Object.freeze({forward:'zgodnie z rysunkiem drogi w OSM',backward:'przeciwnie do rysunku drogi w OSM'});
 // yes/1 i -1 to przeciwne kierunki. dir: pewny kierunek jazdy względem rysunku drogi; null = opis względem rysunku i dosłowna wartość.
 const onewayText=dir=>v=>v==='yes'||v==='1'||v==='-1'?'ruch jednokierunkowy '+(dir?((v==='-1'?'backward':'forward')===dir?'zgodnie z kierunkiem trasy':'przeciwnie do kierunku trasy'):DRAWN[v==='-1'?'backward':'forward']+' (wartość '+v+')'):v==='no'?'ruch dwukierunkowy':v==='reversible'||v==='alternating'?'kierunek zmienny':null;
 function conditional(value,name){
  const parts=split(value).map(p=>{const m=/^([^@]+?)\s*@\s*(.+)$/.exec(p.trim()),what=m&&name(m[1].trim()),when=m&&describe(m[2]);return what&&when?what+', '+when:null;});
  return parts.length&&!parts.includes(null)?'Warunek: '+parts.join('; '):'Warunek nierozpoznany: „'+clean(value)+'”';
 }

 // ---------- limity wymiarów i masy ----------
 // ODD: próg aplikacji, nie dowód błędu. Wartość powyżej progu zachowuje jednostkę i dostaje dopisek.
 const LIMITS=Object.freeze({
  maxheight:{code:'height',legal:'Ograniczenie wysokości',physical:'Fizyczny limit wysokości',of:'wysokości',below:'Wysokość ograniczona fizycznie, bez podanej wartości (below_default)',unit:'m',odd:10},
  maxwidth:{code:'width',legal:'Ograniczenie szerokości pojazdu',physical:'Fizyczny limit szerokości',of:'szerokości',below:'Szerokość ograniczona fizycznie, bez podanej wartości (below_default)',unit:'m',odd:10},
  maxweight:{code:'weight',legal:'Ograniczenie masy rzeczywistej',physical:null,of:'masy',below:'Ograniczenie masy rzeczywistej bez podanej wartości (below_default)',unit:'t',odd:100}});
 const UNVALUED=new Set(['default','none','no_sign','unsigned']); // oznaczenie bez liczby: nie ostrzega, ale nie znika
 const OTHER_VEHICLES=new Set(['hgv','hgv_articulated','articulated','goods','trailer','caravan','motorhome','bus','coach','tourist_bus','psv','minibus','taxi','emergency','agricultural','forestry','motorcycle']);
 const CHECK='wartość nietypowa, sprawdź oznaczenie';
 // Liczba z jednostką po polsku albo null, gdy zapisu nie rozumiemy lub nie przeliczamy. Brak jednostki = metry lub tony, zgodnie z OSM.
 function amount(value,limit){
  let m=/^(\d{1,9}(?:\.\d{1,6})?)(?: ?(m|t|kg))?$/.exec(value);
  if(m){
   const n=Number(m[1]),kg=m[2]==='kg',text=m[1].replace('.',',');
   if(!n||kg&&limit.unit!=='t'||m[2]&&!kg&&m[2]!==limit.unit)return null;
   const base=kg?n/1000:n;
   return {text:kg?text+' kg ('+String(Number(base.toFixed(9))).replace('.',',')+' t)':text+' '+limit.unit,odd:base>limit.odd};
  }
  m=limit.unit==='m'&&/^(\d{1,3})'(?:(\d{1,2})")?$/.exec(value);
  if(!m||Number(m[2]||0)>11)return null;
  const cm=Math.floor((Number(m[1])*12+Number(m[2]||0))*254/100); // zawsze w dół
  return cm?{text:value+' (ok. '+(cm/100).toFixed(2).replace('.',',')+' m)',odd:cm>limit.odd*100}:null;
 }
 // Klucz limitu rozłożony na części; unknown = dopisek, którego nie rozumiemy.
 function limitKey(key){
  const [name,...parts]=key.split(':');if(!Object.prototype.hasOwnProperty.call(LIMITS,name))return null;
  const k={name,physical:false,rank:3,side:null,lanes:false,conditional:false,other:null,signed:false,unknown:false},seen=new Set();
  const once=group=>{if(seen.has(group))k.unknown=true;seen.add(group);};
  for(const x of parts){
   if(x==='physical'&&LIMITS[name].physical){once('physical');k.physical=true;}
   else if(MODES.indexOf(x)>=0&&x!=='access'){once('vehicle');k.rank=MODES.indexOf(x);}
   else if(OTHER_VEHICLES.has(x)){once('vehicle');k.other=x;}
   else if(x==='forward'||x==='backward'){once('side');k.side=x;}
   else if(x==='lanes'||x==='conditional'||x==='signed'){once(x);k[x]=true;}
   else k.unknown=true;
  }
  return k;
 }
 const limitText=limit=>v=>{if(v==='none')return 'bez tego limitu';const a=amount(v,limit);return a&&'limit '+a.text+(a.odd?' ('+CHECK+')':'');};
 // side: pewny kierunek jazdy albo null. Przy null pokazujemy wszystkie wartości, z opisem kierunku względem rysunku drogi.
 function limits(tags,side,add,unvalued){
  const drawn=s=>s&&!side?' (dotyczy jazdy '+DRAWN[s]+')':'',quote=v=>'„'+clean(v)+'”',main=[];
  for(const key of Object.keys(tags)){
   const k=limitKey(key),value=k&&get(tags,key);if(value===undefined||!k)continue;
   const limit=LIMITS[k.name],what=k.physical?limit.physical:limit.legal;
   if(k.unknown){add('limit_other','Nierozpoznane oznaczenie limitu: '+clean(key+'='+value),[key]);continue;}
   if(k.signed||side&&k.side&&k.side!==side)continue; // informacja o znaku albo wyłącznie przeciwny kierunek
   if(!k.conditional&&(k.lanes?value.split('|').every(v=>!v.trim()||UNVALUED.has(v.trim())):UNVALUED.has(value))&&(k.lanes||k.other)){unvalued.push(key+'='+value);continue;}
   if(k.other){
    const a=!k.lanes&&!k.conditional&&amount(value,limit);
    add('limit_other',(k.physical?'Fizyczny limit ':'Limit ')+limit.of+' dla wybranych pojazdów ('+k.other+'): '+(a?a.text+(a.odd?' — '+CHECK:''):quote(value))+drawn(k.side),[key]);
   }else if(k.lanes)add(limit.code,what+' zależy od pasa'+(k.conditional?' i warunku':'')+': '+quote(value)+drawn(k.side),[key]);
   else main.push({...k,key,value,limit,what});
  }
  for(const what of new Set(main.map(k=>k.what))){
   const family=main.filter(k=>k.what===what),limit=family[0].limit;
   for(const slot of side?[side]:[null,'forward','backward']){
    const own=family.filter(k=>k.side===slot||side&&!k.side);if(!own.length)continue;
    // Oznaczenie szczegółowe wygrywa z ogólnym, a kierunkowe z bezkierunkowym tego samego rodzaju.
    const base=own.filter(k=>!k.conditional).sort((a,b)=>a.rank-b.rank||(a.side?0:1)-(b.side?0:1))[0],near=[];
    for(const k of own.filter(k=>k.conditional)){
     const text=conditional(k.value,limitText(limit));
     if(base&&k.rank>base.rank)add('condition_general',what+'. '+text+'. Dotyczy ogółu pojazdów, samochody mają osobne oznaczenie'+drawn(slot),[k.key,base.key]);
     else near.push({text,key:k.key});
    }
    const v=base&&base.value,a=base&&amount(v,limit),tail=near.map(x=>'. '+x.text).join(''),keys=near.map(x=>x.key);
    if(!base||UNVALUED.has(v)||v==='no_indications'){
     if(base&&UNVALUED.has(v))unvalued.push(base.key+'='+v);
     if(base&&v==='no_indications')add('limit_other','Nie wiadomo, czy obowiązuje '+what[0].toLowerCase()+what.slice(1)+' (no_indications)'+drawn(slot),[base.key]);
     if(near.length)add(limit.code,what+tail+drawn(slot),[...keys,...(base?[base.key]:[])]);
    }
    else if(v==='below_default')add(limit.code,limit.below+tail+drawn(slot),[base.key,...keys]);
    else if(a)add(limit.code,what+': '+a.text+(a.odd?' — '+CHECK:'')+tail+drawn(slot),[base.key,...keys]);
    else add('limit_value',what+', nieodczytana wartość: '+quote(v)+tail+drawn(slot),[base.key,...keys]);
   }
  }
 }

 // ---------- jeden przejechany fragment ----------
 // edge: {forward: true|false|null, traversability: 'forward'|'backward'|'both'|'none'|null}
 function assess(tags,edge={}){
  const reasons=[],info=[],unvalued=[];
  // keys: tagi, z których powstał powód. Ten sam powód z kilku tagów zachowuje wszystkie.
  const add=(code,text,keys=[])=>{let r=reasons.find(r=>r.code===code&&r.text===text);if(!r)reasons.push(r={code,priority:CAUSES[code][0],kind:CAUSES[code][1],text,keys:[]});for(const k of keys)if(k&&!r.keys.includes(k))r.keys.push(k);};
  const done=()=>{for(const r of reasons){Object.freeze(r.keys);Object.freeze(r);}return {reasons,info,unvalued};};
  if(!tags||typeof tags!=='object'||typeof tags.highway!=='string'||!tags.highway){add('missing','Brak danych OSM. Droga niesprawdzona');return done();}
  const forward=typeof edge.forward==='boolean'?edge.forward:null,open=['forward','backward','both','none'].includes(edge.traversability)?edge.traversability:null;
  const known=forward!==null&&open!==null,dir=known?(forward?'forward':'backward'):null,permitted=known&&(open==='both'||open===dir);
  const keys=Object.keys(tags),highway=tags.highway;

  // --- dostęp ---
  const base=d=>{for(let i=0;i<MODES.length;i++)for(const key of d?[MODES[i]+':'+d,MODES[i]]:[MODES[i]]){const v=get(tags,key);if(v!==undefined)return {rank:i,value:v,key};}return null;};
  const closed=b=>!!b&&Object.prototype.hasOwnProperty.call(FORBIDDEN,b.value);
  const directional=keys.filter(k=>MODES.some(m=>k===m+':forward'||k===m+':backward'));
  let access;
  if(!directional.length)access=[base(null)];
  else if(known){
   access=[base(dir)];
   // OSM zamyka przeciwny kierunek, a dane trasy widzą drogę dwukierunkową: źródła się nie zgadzają.
   if(permitted&&open==='both'&&!closed(access[0])&&closed(base(forward?'backward':'forward')))add('direction_conflict','Dane o kierunku jazdy są sprzeczne. Sprawdź trasę',directional);
  }
  else{
   access=[base('forward'),base('backward')];
   if(!(closed(access[0])&&closed(access[1])))add('direction_access','Ograniczenie zależy od kierunku jazdy, a kierunku nie ustalono ('+clean(directional.map(k=>k+'='+tags[k]).join(', '))+')',directional);
   if(closed(access[0])!==closed(access[1]))access=access.filter(b=>!closed(b));
  }
  const rank=Math.min(...access.map(b=>b?b.rank:MODES.length)),conditions=[],general=[];
  for(const key of keys){
   const i=MODES.findIndex(m=>key.startsWith(m+':'));if(i<0)continue;
   const parts=key.slice(MODES[i].length+1).split(':'),side=['forward','backward'].includes(parts[0])?parts.shift():null,rest=parts.join(':');
   if(!rest)continue; // kierunkowe, ocenione wyżej
   if(rest==='conditional'){
    if(side&&known&&side!==dir&&permitted)continue; // dotyczy wyłącznie przeciwnego kierunku
    (i<=rank?conditions:general).push({key,text:conditional(tags[key],valueText)+(side&&!permitted?' (dotyczy jazdy '+DRAWN[side]+')':'')});
   }else if(parts[0]==='lanes'){
    const lanes=tags[key].split('|').map(x=>x.trim());
    if(rest==='lanes'&&!(side&&known&&side!==dir)&&lanes.every(v=>Object.prototype.hasOwnProperty.call(FORBIDDEN,v)))add('lanes_closed','Wszystkie pasy oznaczone jako niedostępne',[key]);
    else add('lanes','Ograniczenia na poszczególnych pasach ruchu',[key]);
   }else add('access_other','Nierozpoznane oznaczenie dostępu: '+clean(key+'='+tags[key]),[key]);
  }
  const accessKeys=access.filter(Boolean).map(b=>b.key);
  let shut=false;
  for(const b of access){
   if(closed(b)){shut=true;add('forbidden',[FORBIDDEN[b.value],...conditions.map(c=>c.text)].join('. '),[b.key,...conditions.map(c=>c.key)]);}
   else if(b&&b.value==='destination')add('destination','Zakaz przejazdu na wylot. Dozwolony dojazd do celu',[b.key]);
   else if(b&&!ALLOWED.has(b.value))add('access_unknown','Nieznane oznaczenie dostępu: '+clean(b.value),[b.key]);
  }
  if(!shut)for(const c of conditions)add('condition',c.text,[c.key]);
  for(const c of general)add('condition_general',c.text+'. Dotyczy ogółu pojazdów, samochody mają osobne oznaczenie',[c.key,...accessKeys]);

  // --- rodzaj drogi ---
  const car=access.every(b=>b&&b.rank<3&&ALLOWED.has(b.value)); // wyraźna zgoda dla samochodów, nie samo access=yes
  if(PATHS.has(highway)||tags.footway==='sidewalk'){
   const keys=[PATHS.has(highway)?'highway':'footway',...accessKeys];
   if(car)add('path_conflict','Ścieżka oznaczona jako dostępna dla samochodów',keys);
   else add('path',(PATHS.has(highway)?PATH_NAME[highway]:'Chodnik')+', nie dla zwykłego ruchu samochodów',keys);
  }else if(!Object.prototype.hasOwnProperty.call(CLASS,highway))add('class_unknown',highway==='construction'?'Droga w budowie':highway==='road'?'Rodzaj drogi nieokreślony w OSM':'Nierozpoznany rodzaj drogi: '+clean(highway),['highway']);
  else if(highway==='track'&&!car)add('track','Brak potwierdzonego dostępu samochodem',['highway',...accessKeys]);
  if(get(tags,'barrier'))add('barrier','Przeszkoda na drodze: '+clean(tags.barrier),['barrier']);

  // --- sezon i stan techniczny ---
  const season=get(tags,'seasonal'),SEASON={yes:'Droga sezonowa',winter:'Droga sezonowa: zima',summer:'Droga sezonowa: lato',spring:'Droga sezonowa: wiosna',autumn:'Droga sezonowa: jesień'};
  if(season!==undefined&&season!=='no')add('seasonal',Object.prototype.hasOwnProperty.call(SEASON,season)?SEASON[season]:'Droga sezonowa: „'+clean(season)+'”',['seasonal']);
  if(get(tags,'winter_road')!==undefined&&tags.winter_road!=='no')add('seasonal','Droga zimowa. Poza zimą może nie istnieć',['winter_road']);
  if(get(tags,'ice_road')!==undefined&&tags.ice_road!=='no')add('seasonal','Droga po lodzie. Poza zimą nie istnieje',['ice_road']);
  if(tags.smoothness==='impassable')add('impassable','Oznaczona jako nieprzejezdna',['smoothness']);
  if(tags['4wd_only']==='yes')add('fourwd','Oznaczona jako wymagająca napędu 4×4',['4wd_only']);

  // --- brody i limity ---
  // Głębokość z OSM nie opisuje dzisiejszego stanu wody: tylko dane techniczne. ford=no to reguła aplikacji, nie gwarancja braku wody.
  const ford=get(tags,'ford'),FORD={yes:'Bród: przejazd przez wodę. Sprawdź warunki na miejscu',stepping_stones:'Bród oznaczony jako przejście po kamieniach. Sprawdź, czy przejazd jest możliwy',boat:'Przeprawa oznaczona jako łódź. Sprawdź, czy przejazd jest możliwy'};
  if(ford!==undefined&&ford!=='no')add('ford',Object.prototype.hasOwnProperty.call(FORD,ford)?FORD[ford]:'Nierozpoznane oznaczenie brodu: „'+clean(ford)+'”',['ford','depth','tidal'].filter(k=>get(tags,k)!==undefined));
  for(const k of keys)if(k.startsWith('ford:')&&get(tags,k)!==undefined)add('ford','Nierozpoznane oznaczenie brodu: „'+clean(k+'='+tags[k])+'”',[k]);
  limits(tags,permitted?dir:null,add,unvalued);

  // --- jednokierunkowość ---
  const at=ONEWAY.findIndex(k=>get(tags,k)!==undefined),oneway=at<0?undefined:tags[ONEWAY[at]];
  const implied=at<0&&(highway==='motorway'||tags.junction==='roundabout');
  const onewayKeys=at>=0?[ONEWAY[at]]:implied?[highway==='motorway'?'highway':'junction']:[];
  const UNKNOWN='Droga jednokierunkowa. Nie ustalono kierunku jazdy';let against=false;
  const follow=way=>{ // way: kierunek rysunku, w którym wolno jechać
   if(!known||open!==way)add('direction_unknown',UNKNOWN,onewayKeys);
   else if(dir===way)info.push('oneway_ok');
   else{against=true;add('against','Możliwa jazda pod prąd. Sprawdź trasę',onewayKeys);}
  };
  if(implied||oneway==='yes'||oneway==='1')follow('forward');
  else if(oneway==='-1')follow('backward');
  else if(oneway==='reversible'||oneway==='alternating')add('oneway_variable',oneway==='reversible'?'Kierunek ruchu bywa zmieniany':'Ruch wahadłowy',onewayKeys);
  else if(oneway==='no'){
   // Wyjątek dla samochodów na drodze jednokierunkowej wymaga potwierdzenia w danych trasy.
   const wider=ONEWAY.slice(at+1).some(k=>get(tags,k)!==undefined&&tags[k]!=='no');
   if(wider&&!permitted)add('direction_unknown','Wyjątek dla samochodów na drodze jednokierunkowej. Nie potwierdzono kierunku jazdy',ONEWAY.filter(k=>get(tags,k)!==undefined));
  }else if(oneway!==undefined)add('direction_unknown','Nieznane oznaczenie kierunku: '+clean(oneway),onewayKeys);
  ONEWAY.forEach((k,i)=>{const v=get(tags,k+':conditional');if(v!==undefined)add(at>=0&&at<i?'condition_general':'oneway_condition',conditional(v,onewayText(permitted?dir:null))+(at>=0&&at<i?'. Dotyczy ogółu pojazdów, samochody mają osobne oznaczenie':''),[k+':conditional',...(at>=0&&at<i?onewayKeys:[])]);});
  // Valhalla uważa przejazd w tym kierunku za niedozwolony, a powyższe tagi tego nie wyjaśniają.
  if(known&&!permitted&&!against)add('direction_conflict',open==='none'?'Dane trasy nie potwierdzają przejazdu samochodem':'Dane o kierunku jazdy są sprzeczne. Sprawdź trasę',[...onewayKeys,...directional,...accessKeys]);
  reasons.sort((a,b)=>a.priority-b.priority||ORDER.indexOf(a.code)-ORDER.indexOf(b.code));
  return done();
 }

 // ---------- nazwy ----------
 // roadRef: wspólny z tabliczkami na trasie zapis numeru (road-signs.js): „E 4” → E4, „226” → 226.
 function roadName(tags,roadRef=()=>null){
  if(!tags||typeof tags.highway!=='string')return 'Droga bez danych';
  const refs=[...new Set(String(get(tags,'ref')||'').split(';').map(x=>roadRef(x)).filter(Boolean))].slice(0,3);
  if(refs.length)return refs.map(r=>r[0]==='E'?r:'Droga '+r).join(' / ');
  if(get(tags,'name')&&clean(tags.name,60))return clean(tags.name,60);
  if(get(tags,'ref')&&clean(tags.ref,20))return 'Droga '+clean(tags.ref,20);
  const kind=Object.prototype.hasOwnProperty.call(CLASS,tags.highway)?CLASS[tags.highway]:Object.prototype.hasOwnProperty.call(PATH_NAME,tags.highway)?PATH_NAME[tags.highway]:'Droga';
  return kind+' bez nazwy';
 }
 // Tagi używane przez reguły, w pełnej treści i bez limitu liczby. Tylko do danych technicznych. Znaki sterujące są usuwane.
 const RULE_KEYS=new Set(['highway','junction','footway','barrier','smoothness','4wd_only','seasonal','winter_road','ice_road','ford']),RULE_FAMILIES=[...MODES,'oneway','ford',...Object.keys(LIMITS)];
 const line=(tags,k)=>clean(k+'='+tags[k],Infinity);
 function evidence(tags,skip=[]){
  if(!tags)return [];
  const ford=get(tags,'ford')!==undefined;
  return Object.keys(tags).filter(k=>!skip.includes(k)&&(RULE_KEYS.has(k)||ford&&(k==='depth'||k==='tidal')||RULE_FAMILIES.some(m=>k===m||k.startsWith(m+':')))).sort().map(k=>line(tags,k));
 }

 // ---------- cała trasa ----------
 const metres=(a,b)=>{const k=Math.PI/180,h=Math.sin((b.lat-a.lat)*k/2)**2+Math.cos(a.lat*k)*Math.cos(b.lat*k)*Math.sin((b.lon-a.lon)*k/2)**2;return 12742017.6*Math.asin(Math.sqrt(Math.max(0,Math.min(1,h))));};
 /* stages: [{stage, key, points, edges:[{id,from,to,forward,traversability}]}], elements: drogi z Overpass.
  * Liczniki są niezależne: drogi = różne numery OSM; miejsca = rozłączne ciągłe fragmenty trasy (suma zakresów w etapie); przyczyny = liczba dróg z danym powodem. */
 function report(stages,elements,roadRef){
  const byId=new Map(elements.filter(w=>w&&w.type==='way').map(w=>[w.id,w.tags])),cache=new Map(),groups=new Map(),all=new Set(),missing=new Set(),attention=new Set(),causes=new Map(),oneway=new Set(),unsure=new Set(),unvalued=new Map(),clear=[];
  for(const s of stages){
   const at=[0];for(let i=1;i<s.points.length;i++)at.push(at[i-1]+metres(s.points[i-1],s.points[i]));
   let last=new Map(),dirty=false;const own=new Set();
   for(const e of s.edges){
    const tags=byId.get(e.id),mark=e.id+'|'+e.forward+'|'+e.traversability;let r=cache.get(mark);
    if(!r)cache.set(mark,r={...assess(tags,e),road:roadName(tags,roadRef)});
    all.add(e.id);own.add(e.id);
    if(r.info.includes('oneway_ok'))oneway.add(e.id);
    for(const x of r.unvalued){if(!unvalued.has(x))unvalued.set(x,new Set());unvalued.get(x).add(e.id);}
    const now=new Map();
    for(const x of r.reasons){
     dirty=true;(x.code==='missing'?missing:attention).add(e.id);
     if(x.code==='direction_unknown'||x.code==='against')unsure.add(e.id);
     if(!causes.has(x.code))causes.set(x.code,new Set());causes.get(x.code).add(e.id);
     const key=JSON.stringify([s.stage,x.code,x.text,r.road]);
     if(!groups.has(key))groups.set(key,{code:x.code,priority:x.priority,kind:x.kind,text:x.text,road:r.road,stage:s.stage,places:[]});
     // Łączymy wyłącznie fragmenty stykające się na trasie, z tym samym powodem i tą samą drogą.
     let place=last.get(key);
     if(!place||place.to!==e.from){place={stage:s.stage,key:s.key,from:e.from,to:e.to,start:at[e.from],ways:[]};groups.get(key).places.push(place);}
     place.to=e.to;place.length=at[e.to]-at[place.from];
     if(!place.ways.some(w=>w.id===e.id&&w.forward===e.forward&&w.traversability===e.traversability))place.ways.push({id:e.id,forward:e.forward,traversability:e.traversability,basis:x.keys.map(k=>line(tags,k)),rest:evidence(tags,x.keys)});
     now.set(key,place);
    }
    last=now;
   }
   if(!dirty)clear.push({stage:s.stage,ways:own.size});
  }
  const list=[...groups.values()].sort((a,b)=>a.priority-b.priority||ORDER.indexOf(a.code)-ORDER.indexOf(b.code)||a.stage-b.stage||a.places[0].from-b.places[0].from);
  // Miejsce = ciągły fragment trasy: suma zakresów w obrębie etapu, niezależnie od liczby powodów. Zakresy stykające się tworzą jedno miejsce.
  // Liczniki priorytetów mogą obejmować ten sam fragment, więc ich suma nie jest liczbą miejsc ogółem.
  const spots=p=>{
   let n=0,stage=null,end=-1;
   for(const x of list.filter(g=>p.includes(g.priority)).flatMap(g=>g.places).sort((a,b)=>a.stage-b.stage||a.from-b.from)){
    if(x.stage!==stage||x.from>end){n++;stage=x.stage;end=x.to;}else end=Math.max(end,x.to);
   }
   return n;
  };
  return {total:all.size,checked:all.size-missing.size,missing:missing.size,attention:attention.size,places:spots([1,2,3]),byPriority:{1:spots([1]),2:spots([2]),3:spots([3]),4:spots([4])},
   causes:ORDER.filter(c=>causes.has(c)).map(c=>({code:c,label:CAUSES[c][2],roads:causes.get(c).size})),onewayOk:[...oneway].filter(id=>!unsure.has(id)).length,unvalued:[...unvalued].sort((a,b)=>a[0]<b[0]?-1:1).map(([tag,ids])=>({tag:clean(tag),roads:ids.size})),groups:list,clear};
 }
 const count=(n,one,few,many)=>n+' '+(n===1?one:n%10>1&&n%10<5&&(n%100<12||n%100>14)?few:many);
 const roads=n=>count(n,'droga','drogi','dróg'),spotsText=n=>count(n,'miejsce','miejsca','miejsc');
 // Krótkie podsumowanie. Przy niepełnym wyniku brak ostrzeżeń dotyczy tylko sprawdzonych dróg.
 function summary(r,full){
  if(!r.attention)return full?'Nie wykryto ograniczeń w sprawdzanych oznaczeniach dróg OSM.':'Na sprawdzonych drogach nie wykryto ograniczeń w sprawdzanych oznaczeniach OSM.';
  return 'Wymaga uwagi: '+roads(r.attention)+', '+spotsText(r.places)+'. '+[1,2,3].map(p=>PRIORITY[p]+': '+r.byPriority[p]).join('. ')+'.';
 }
 const distance=m=>Math.round(m)<1000?Math.max(1,Math.round(m))+'\u00a0m':(m/1000).toFixed(1).replace('.',',')+'\u00a0km'; // liczba i jednostka w jednym wierszu
 return Object.freeze({roads,places:spotsText,summary,distance,MODES,CAUSES,PRIORITY,COVERAGE,assess,conditional:v=>conditional(v,valueText),describe,roadName,evidence,clean,report});
});
