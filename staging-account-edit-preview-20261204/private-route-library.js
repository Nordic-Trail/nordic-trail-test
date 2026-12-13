/* NORDIC TRAIL — private account route library, no browser storage or auth tokens. */
(function(root){
'use strict';
function createRouteLibrary(getContext){
 'use strict';
 function fail(code){const e=new Error(code);e.code=code;throw e;}
 function snapshot(expected){
  const c=getContext();
  if(!c||!c.db||!c.userId||c.userId!==expected)fail('ACCOUNT_CHANGED');
  return c;
 }
 function same(c,expected){const next=snapshot(expected);if(next.db!==c.db)fail('ACCOUNT_CHANGED');}
 async function verified(expected){
  const c=snapshot(expected),a=await c.db.auth.getUser();
  same(c,expected);
  if(a.error)throw a.error;
  if(a.data?.user?.id!==expected)fail('ACCOUNT_CHANGED');
  return c;
 }
 function canonical(v){
  if(v===null||typeof v!=='object')return JSON.stringify(v);
  if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
  return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
 }
 function validate(item){
  if(!item||typeof item.id!=='string'||!item.id||item.id.length>100||
     typeof item.name!=='string'||!item.name.trim()||item.name.length>100||
     item.data?.version!==2||!Array.isArray(item.data?.trip?.waypoints)||
     !item.data?.routes||typeof item.data.routes!=='object'||Array.isArray(item.data.routes)||
     !Array.isArray(item.manualGaps))fail('INVALID_ROUTE');
  return JSON.parse(JSON.stringify(item));
 }
 async function list(expected){
  const c=await verified(expected),out=[];
  for(let offset=0;offset<1000;offset+=100){
   same(c,expected);
   const res=await c.db.from('saved_routes').select('route_id,item').eq('user_id',expected).order('route_id',{ascending:true}).range(offset,offset+99);
   same(c,expected);
   if(res.error)throw res.error;
   if(!Array.isArray(res.data))fail('INVALID_RESPONSE');
   for(const row of res.data){
    const item=validate(row.item);
    if(item.id!==row.route_id)fail('INVALID_RESPONSE');
    out.push(item);
   }
   if(res.data.length<100)return out;
  }
  fail('LIBRARY_LIMIT');
 }
 async function save(expected,source){
  const item=validate(source),c=await verified(expected);
  same(c,expected);
  const result=await c.db.from('saved_routes').insert({user_id:expected,route_id:item.id,item});
  same(c,expected);
  if(!result.error)return {status:'saved',id:item.id};
  if(result.error.code!=='23505')throw result.error;
  const existing=await c.db.from('saved_routes').select('item').eq('user_id',expected).eq('route_id',item.id).maybeSingle();
  same(c,expected);
  if(existing.error)throw existing.error;
  if(!existing.data||canonical(existing.data.item)!==canonical(item))fail('ROUTE_ID_CONFLICT');
  return {status:'already_saved',id:item.id};
 }
 function validRevision(value){
  return typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
 }
 function versioned(row,id){
  const item=validate(row.item);
  if(row.route_id!==id||item.id!==id||!validRevision(row.revision))fail('INVALID_RESPONSE');
  return {item,revision:row.revision};
 }
 async function getVersioned(expected,id){
  if(typeof id!=='string'||!id||id.length>100)fail('INVALID_ROUTE');
  const c=await verified(expected);
  const result=await c.db.from('saved_routes').select('route_id,item,revision').eq('user_id',expected).eq('route_id',id).maybeSingle();
  same(c,expected);
  if(result.error)throw result.error;
  if(!result.data)fail('ROUTE_NOT_FOUND');
  return versioned(result.data,id);
 }
 async function get(expected,id){
  return (await getVersioned(expected,id)).item;
 }
 async function update(expected,source,revision){
  if(!validRevision(revision))fail('INVALID_REVISION');
  const item=validate(source),c=await verified(expected);
  same(c,expected);
  const result=await c.db.from('saved_routes').update({item}).eq('user_id',expected).eq('route_id',item.id).eq('revision',revision).select('route_id,item,revision').maybeSingle();
  same(c,expected);
  if(result.error)throw result.error;
  if(!result.data)fail('ROUTE_VERSION_CONFLICT');
  const saved=versioned(result.data,item.id);
  if(saved.revision===revision||canonical(saved.item)!==canonical(item))fail('INVALID_RESPONSE');
  return saved;
 }
 async function remove(expected,id,revision){
  if(typeof id!=='string'||!id||id.length>100)fail('INVALID_ROUTE');
  if(!validRevision(revision))fail('INVALID_REVISION');
  const c=await verified(expected);
  same(c,expected);
  const result=await c.db.from('saved_routes').delete().eq('user_id',expected).eq('route_id',id).eq('revision',revision).select('route_id');
  same(c,expected);
  if(result.error)throw result.error;
  if(!Array.isArray(result.data))fail('INVALID_RESPONSE');
  if(!result.data.length)fail('ROUTE_VERSION_CONFLICT');
  if(result.data.length!==1||result.data[0].route_id!==id)fail('INVALID_RESPONSE');
  return {status:'deleted',id};
 }
 return Object.freeze({list,save,get,getVersioned,update,remove});
}
if(typeof module==='object'&&module.exports)module.exports=createRouteLibrary;
else root.NTCreateRouteLibrary=createRouteLibrary;
})(typeof globalThis!=='undefined'?globalThis:this);
