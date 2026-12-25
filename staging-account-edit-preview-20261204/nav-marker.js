/* NORDIC TRAIL — NAV-02C: wygląd znacznika pozycji podczas nawigacji (strzałka albo samochód) i panel wyboru.
 *
 * Zasady:
 *  - wyłącznie wygląd: moduł nie otrzymuje pozycji, kierunku ani prędkości i niczego w nich nie zmienia;
 *  - samochód tylko na odcinku samochodowym; na pieszym strzałka, a zapamiętany wybór samochodu zostaje na dalszą jazdę;
 *  - rodzaj odcinka z dopasowanej trasy (nie z prędkości); zmiana po 3 kolejnych pomiarach, jak w nav-orientation.js;
 *  - zapis w przeglądarce: wyłącznie {"symbol":"arrow|car","color":"blue|red|white"}, tylko po „Gotowe”.
 *    Bez pamięci przeglądarki wybór działa do zamknięcia strony;
 *  - grafiki własne, stałe w kodzie (bez danych użytkownika). Przód symbolu u góry rysunku, oś obrotu = środek rysunku.
 */
(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.NordicNavMarker=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';

 const ARROW='arrow',CAR='car';
 const STORAGE_KEY='nt-account-edit-preview-20261204:nt-nav-marker-v1';
 const DEFAULTS=Object.freeze({symbol:ARROW,color:'blue'});
 const KIND_CONFIRM_FIXES=3;
 // body — nadwozie, roof — dach, edge — linie na nadwoziu.
 const COLORS=Object.freeze({
  blue:Object.freeze({label:'Jasno\u00ADniebieski',body:'#70D5FF',roof:'#A9E6FF',edge:'#2B88B3'}),
  red:Object.freeze({label:'Czerwony',body:'#E5383B',roof:'#F4696B',edge:'#8E1518'}),
  white:Object.freeze({label:'Biały',body:'#FFFFFF',roof:'#E4E9EC',edge:'#8A959C'})
 });
 const INK='#252934';
 const isMode=m=>m==='drive'||m==='walk';
 // Uszkodzony lub nieznany wpis = wartość domyślna danego pola.
 function clean(v){
  v=v&&typeof v==='object'?v:{};
  return Object.freeze({symbol:v.symbol===CAR?CAR:v.symbol===ARROW?ARROW:DEFAULTS.symbol,
   color:typeof v.color==='string'&&Object.prototype.hasOwnProperty.call(COLORS,v.color)?v.color:DEFAULTS.color});
 }

 // Strzałka: kształt bez zmian. Widoczna wysokość z otoczką = 23 jednostki = pełny rozmiar rysunku; oś obrotu (12,12) jak dotąd.
 const ARROW_SVG='<svg viewBox="0.5 0.5 23 23" aria-hidden="true" focusable="false">'+
  '<path d="M12 1.4 21.6 21 12 16.9 2.4 21Z" fill="#ffffff" stroke="#ffffff" stroke-width="3.4" stroke-linejoin="round"/>'+
  '<path d="M12 1.4 21.6 21 12 16.9 2.4 21Z" fill="#70D5FF" stroke="'+INK+'" stroke-width="1.5" stroke-linejoin="round"/>'+
  '<path d="M12 4 19.35 18.85 12 15.7Z" fill="#35A6D6"/></svg>';
 // Terenówka z góry, własny rysunek (bez znaków i cech marek). Widoczna długość z otoczką = 44 jednostki; oś obrotu (0,0) = pozycja GPS.
 const CAR_BODY='M-7 -20.4Q0 -21.7 7 -20.4Q9.6 -19.8 9.8 -17V13.6Q9.7 16.4 7 16.6H-7Q-9.7 16.4 -9.8 13.6V-17Q-9.6 -19.8 -7 -20.4Z';
 const CAR_WHEELS='M-11.4 -15.4h3v7.4h-3ZM8.4 -15.4h3v7.4h-3ZM-11.4 5h3v7.6h-3ZM8.4 5h3v7.6h-3Z';
 const CAR_MIRRORS='M-9.4 -6.6 -12.6 -5.6V-3.2H-9.4ZM9.4 -6.6 12.6 -5.6V-3.2H9.4Z';
 const CAR_SPARE='M-4.6 16.4h9.2v2.4a1.7 1.7 0 0 1 -1.7 1.7h-5.8a1.7 1.7 0 0 1 -1.7 -1.7Z';
 function carSvg(color){
  const c=COLORS[clean({color}).color];
  return '<svg viewBox="-22 -22 44 44" aria-hidden="true" focusable="false">'+
   '<path d="'+CAR_BODY+CAR_WHEELS+CAR_MIRRORS+CAR_SPARE+'" fill="#ffffff" stroke="#ffffff" stroke-width="3" stroke-linejoin="round"/>'+
   '<path d="'+CAR_WHEELS+CAR_SPARE+'" fill="'+INK+'" stroke="'+INK+'" stroke-width="1" stroke-linejoin="round"/>'+
   '<path d="'+CAR_MIRRORS+'" fill="'+c.body+'" stroke="'+INK+'" stroke-width="1.1" stroke-linejoin="round"/>'+
   '<path d="'+CAR_BODY+'" fill="'+c.body+'" stroke="'+INK+'" stroke-width="1.5" stroke-linejoin="round"/>'+
   // maska: dwa przetłoczenia; światła przednie
   '<path d="M-4.6 -18.6 -5.4 -9.4M4.6 -18.6 5.4 -9.4" fill="none" stroke="'+c.edge+'" stroke-width="1" stroke-linecap="round"/>'+
   '<path d="M-8.4 -18.5h2.7v2h-2.7ZM5.7 -18.5h2.7v2H5.7Z" fill="#FFF3B0" stroke="'+INK+'" stroke-width=".7"/>'+
   // szyba przednia, dach, szyby boczne i tylna
   '<path d="M-7.6 -8.2Q0 -10.2 7.6 -8.2L6.6 -3.2Q0 -4.4 -6.6 -3.2Z" fill="'+INK+'"/>'+
   '<path d="M-5 -7.4 -1.6 -8 -3 -4.6 -5.4 -4.3Z" fill="#8FB7C9"/>'+
   '<path d="M-8.3 -4.6 -7 -1.6V11.2L-8.3 12.8ZM8.3 -4.6 7 -1.6V11.2L8.3 12.8Z" fill="'+INK+'"/>'+
   '<rect x="-6.3" y="-2.6" width="12.6" height="14.6" rx="1.6" fill="'+c.roof+'" stroke="'+INK+'" stroke-width=".8"/>'+
   '<path d="M-4.2 .8H4.2M-4.2 4.7H4.2M-4.2 8.6H4.2" fill="none" stroke="'+c.edge+'" stroke-width="1.1" stroke-linecap="round"/>'+
   '<path d="M-6 13.4H6L6.6 15H-6.6Z" fill="'+INK+'"/></svg>';
 }
 function svg(choice){choice=clean(choice);return choice.symbol===CAR?carSvg(choice.color):ARROW_SVG;}
 // Co widać na mapie: wybór użytkownika ograniczony rodzajem odcinka.
 function shown(choice,kind){choice=clean(choice);return choice.symbol===CAR&&kind==='drive'?choice:clean({symbol:ARROW,color:choice.color});}
 const key=choice=>choice.symbol===CAR?CAR+'-'+choice.color:ARROW;

 // Rodzaj odcinka: tryb dopasowanego odcinka z 3 kolejnych aktualnych pomiarów. Brak trybu (poza trasą) i pomiar nieaktualny = bez zmian.
 function createKind(first){
  let kind=isMode(first)?first:'drive',next=null,count=0;
  return Object.freeze({
   fix(p){
    if(p&&!p.stale&&!p.aged&&isMode(p.mode)&&p.mode!==kind){
     count=p.mode===next?count+1:1;next=p.mode;
     if(count>=KIND_CONFIRM_FIXES){kind=next;next=null;count=0;}
    }else{next=null;count=0;}
    return kind;
   },
   get:()=>kind
  });
 }

 // Wybór w pamięci strony + zapis na urządzeniu, jeżeli jest dostępny.
 function createStore(storage,storageKey){
  storage=storage||(()=>localStorage);storageKey=storageKey||STORAGE_KEY;
  let current=clean(null);
  // refresh(): odczyt przy starcie nawigacji (zmiana w innej karcie). Brak wpisu lub pamięci = wybór z tej strony.
  function refresh(){try{const raw=storage().getItem(storageKey);if(raw)current=clean(JSON.parse(raw));}catch(_){}return current;}
  function save(v){current=clean(v);try{storage().setItem(storageKey,JSON.stringify(current));return true;}catch(_){return false;}}
  refresh();
  return Object.freeze({get:()=>current,refresh,save});
 }

 /* Panel „Znacznik pozycji” (DOM planera). Zmiany w panelu są robocze do „Gotowe”; × i Escape = bez zmian.
  * onDone(choice) — zatwierdzony wybór; onClose() — panel zamknięty (powrót fokusu do przycisku). */
 function createPicker(doc,host,hooks){
  hooks=hooks||{};
  const make=(tag,cls,attrs,text)=>{const n=doc.createElement(tag);if(cls)n.className=cls;for(const k in attrs||{})n.setAttribute(k,attrs[k]);if(text!==undefined)n.textContent=text;return n;};
  const sheet=make('form','nt-marker-sheet',{id:'nt-marker-sheet',role:'dialog','aria-labelledby':'nt-marker-title'});
  sheet.hidden=true;sheet.noValidate=true;
  const head=make('div','nt-marker-head'),title=make('h2','',{id:'nt-marker-title'},'Znacznik pozycji');
  const x=make('button','nt-marker-x',{type:'button','aria-label':'Zamknij bez zmian'},'×');
  head.append(title,x);
  const radios={symbol:{},color:{}};
  const group=(name,legend,items,cls)=>{
   const set=make('fieldset','nt-marker-group '+cls),row=make('div','nt-marker-row');
   set.appendChild(make('legend','',{},legend));
   for(const it of items){
    const label=make('label','nt-marker-option'),input=make('input','',{type:'radio',name:'nt-marker-'+name,value:it.value}),art=make('span','nt-marker-art',{'aria-hidden':'true'});
    art.innerHTML=it.svg; // stały rysunek z tego pliku
    label.append(input,art,make('span','nt-marker-name',{},it.label));row.appendChild(label);
    radios[name][it.value]={input,art,label};
   }
   set.appendChild(row);return set;
  };
  const symbols=group('symbol','Symbol',[{value:ARROW,label:'Strzałka',svg:ARROW_SVG},{value:CAR,label:'Samochód',svg:carSvg(DEFAULTS.color)}],'nt-marker-symbols');
  const colors=group('color','Kolor samochodu',Object.keys(COLORS).map(value=>({value,label:COLORS[value].label,svg:carSvg(value)})),'nt-marker-colors');
  const note=make('p','nt-marker-note',{},'Na odcinkach pieszych zawsze widać strzałkę.');
  const done=make('button','nt-marker-done',{type:'submit'},'Gotowe');
  sheet.append(head,symbols,colors,note,done);host.appendChild(sheet);
  let draft=clean(null);
  function sync(){
   for(const name of ['symbol','color'])for(const v in radios[name]){const on=v===draft[name];radios[name][v].input.checked=on;radios[name][v].label.classList.toggle('is-on',on);}
   radios.symbol[CAR].art.innerHTML=carSvg(draft.color);
   colors.hidden=note.hidden=draft.symbol!==CAR;
  }
  sheet.addEventListener('change',()=>{
   const pick=name=>Object.keys(radios[name]).find(v=>radios[name][v].input.checked);
   draft=clean({symbol:pick('symbol'),color:pick('color')});sync();
  });
  function open(choice){draft=clean(choice);sync();sheet.hidden=false;sheet.scrollTop=0;radios.symbol[draft.symbol].input.focus({preventScroll:true});}
  function close(){if(sheet.hidden)return false;sheet.hidden=true;if(typeof hooks.onClose==='function')hooks.onClose();return true;}
  sheet.addEventListener('submit',e=>{e.preventDefault();if(sheet.hidden)return;const v=draft;if(typeof hooks.onDone==='function')hooks.onDone(v);close();});
  x.addEventListener('click',close);
  sheet.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}});
  return Object.freeze({sheet,open,close,isOpen:()=>!sheet.hidden});
 }

 return Object.freeze({ARROW,CAR,STORAGE_KEY,DEFAULTS,COLORS,KIND_CONFIRM_FIXES,clean,svg,shown,key,createKind,createStore,createPicker});
});
