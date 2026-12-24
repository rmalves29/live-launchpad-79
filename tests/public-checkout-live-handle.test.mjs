import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';

// Run the actual handler against a read-only in-memory Data API double.
// No network, customer writes, payment or message endpoints exist in this double.
const path=new URL('../supabase/functions/public-checkout-orders/index.ts',import.meta.url);
const source=stripTypeScriptTypes(readFileSync(path,'utf8').replace(/^import .*;\r?\n/gm,''));
const fields='id, tenant_id, customer_phone, customer_name, event_type, event_date, total_amount, is_paid, is_cancelled, order_status, payment_method, payment_link, cart_id, coupon_code, coupon_discount, gift_name, created_at, melhor_envio_tracking_code, tracking_posted';
function fixture(customers=[]){
 const order=(id,phone,tenant='a')=>({id,tenant_id:tenant,customer_phone:phone,customer_name:'@ana',event_type:'INSTAGRAM_LIVE',cart_id:id,total_amount:25,is_paid:false,is_cancelled:false,tracking_posted:false,melhor_envio_tracking_code:'private-tracking'});
 return {tenants:[{id:'a',slug:'store-a',is_active:true},{id:'b',slug:'store-b',is_active:true}],customers,
 orders:[order(1,'@ana'),order(2,'11999990001'),order(3,'@ana','b'),order(4,'@ana_extra'),order(5,'@tiktok:ana'),order(6,'@ana.extra')],
 cart_items:[{id:1,cart_id:1,tenant_id:'a',product_id:1,qty:2,unit_price:12.5,product_code:'C1',product_name:'Anel'}],
 products:[{id:1,tenant_id:'a',code:'C1',name:'Anel'}]};
}
function pattern(text){let out='';for(let i=0;i<text.length;i++){const c=text[i];if(c==='\\'&&i+1<text.length){out+=text[++i].replace(/[.*+?^${}()|[\]\\]/g,'\\$&');}else if(c==='%')out+='.*';else if(c==='_')out+='.';else out+=c.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');}return new RegExp('^'+out+'$','i');}
async function call(body,data=fixture()){
 let handler;const queries=[];
 class Query{
  constructor(table){this.table=table;this.filters=[];this.columns=null;this.max=Infinity;}
  select(cols){this.columns=cols;return this;}
  eq(k,v){this.filters.push(r=>r[k]===v);return this;}
  ilike(k,v){this.filters.push(r=>pattern(v).test(r[k]||''));return this;}
  in(k,v){this.filters.push(r=>v.includes(r[k]));return this;}
  limit(n){this.max=n;return this;}
  or(value){queries.push({table:this.table,filter:value});const tests=value.split(',').map(part=>{const m=part.match(/^([^.]+)\.(eq|like|ilike)\.(.*)$/);assert.ok(m);return r=>m[2]==='eq'?r[m[1]]===m[3]:pattern(m[3]).test(r[m[1]]||'');});this.filters.push(r=>tests.some(t=>t(r)));return this;}
  result(single=false){let rows=(data[this.table]||[]).filter(r=>this.filters.every(f=>f(r))).slice(0,this.max);if(this.columns&&this.columns!=='*'){const names=this.columns.split(',').map(s=>s.trim());rows=rows.map(r=>Object.fromEntries(names.filter(k=>k in r).map(k=>[k,r[k]])));}return {data:single?(rows[0]||null):rows,error:null};}
  maybeSingle(){return Promise.resolve(this.result(true));}
  then(resolve,reject){return Promise.resolve(this.result()).then(resolve,reject);}
 }
 const db={from:table=>new Query(table)};
 vm.runInNewContext(source,{Request,Response,console:{error(){}},createClient:()=>db,enforceRateLimit:async()=>null,Deno:{env:{get:()=> 'test'},serve:fn=>{handler=fn;}}});
 const response=await handler(new Request('https://test.invalid',{method:'POST',body:JSON.stringify({tenant_slug:'store-a',...body}),headers:{'Content-Type':'application/json'}}));
 return {body:await response.json(),queries};
}
test('unregistered live buyer finds exact @ order with its items',async()=>{
 const {body,queries}=await call({lookup_type:'instagram',handle:'ana'});
 assert.equal(body.success,true);assert.equal(body.handle_found,true);assert.deepEqual(body.orders.map(o=>o.id),[1]);assert.equal(body.orders[0].items[0].qty,2);
 assert.equal(body.orders[0].customer_phone.includes('ana'),false);
 assert.equal(body.orders[0].melhor_envio_tracking_code,null);
 assert.ok(queries.every(q=>!q.filter.endsWith('like.%')));
});
test('registered buyer sees phone orders and previous @ reservations',async()=>{
 const {body}=await call({lookup_type:'instagram',handle:'ANA'},fixture([{tenant_id:'a',instagram:'ana',phone:'5511999990001'}]));
 assert.deepEqual(body.orders.map(o=>o.id),[1,2]);assert.ok(body.orders.every(o=>!o.customer_phone.includes('11999990001')));
});
test('unknown @ never broadens the lookup to all customers',async()=>{
 const {body,queries}=await call({lookup_type:'instagram',handle:'nobody'});assert.equal(body.handle_found,false);assert.deepEqual(body.orders,[]);assert.equal(queries[0].filter,'customer_phone.ilike.@nobody');
});
test('underscore and dot match literal handles, not another customer',async()=>{
 assert.deepEqual((await call({lookup_type:'instagram',handle:'ana_extra'})).body.orders.map(o=>o.id),[4]);
 assert.deepEqual((await call({lookup_type:'instagram',handle:'ana.extra'})).body.orders.map(o=>o.id),[6]);
});
test('tenant isolation and social-platform isolation hold',async()=>{
 assert.deepEqual((await call({lookup_type:'instagram',handle:'ana',tenant_slug:'store-b'})).body.orders.map(o=>o.id),[3]);
 assert.deepEqual((await call({lookup_type:'tiktok',handle:'ana'})).body.orders.map(o=>o.id),[5]);
});
test('phone lookup preserves its contract',async()=>{
 assert.deepEqual((await call({customer_phone:'5511999990001'})).body.orders.map(o=>o.id),[2]);
});
test('ambiguous registered handles require phone, with no guessed order',async()=>{
 const {body}=await call({lookup_type:'instagram',handle:'ana'},fixture([{tenant_id:'a',instagram:'ana',phone:'11999990001'},{tenant_id:'a',instagram:'ana',phone:'11999990002'}]));
 assert.equal(body.success,false);assert.deepEqual(body.orders,[]);
});
test('invalid inputs do not become Data API filter expressions',async()=>{
 for(const handle of ['ana,customer_phone.like.%','ana%','ana)']){const {body,queries}=await call({lookup_type:'instagram',handle});assert.equal(body.success,false);assert.equal(queries.length,0);}
});
