import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
const bundle = await build({write:false,bundle:true,format:'esm',platform:'node',stdin:{resolveDir:process.cwd(),contents:`export {deliverBookingNotice,bookingNoticeText} from './lib/booking-email.ts'; export {runRuntimeRequest} from './lib/runtime.ts';`}});
const api = await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const notice = {id:'booking-123',owner_email:'owner@example.com',service_title:'Haircut',requested_date:'2026-12-01',requested_time:'10:30',customer_name:'Client',customer_email:'client@example.com',customer_phone:'',notes:'Fade'};
function db(sent=false) { const state={marked:0}; return {state,prepare(sql){return {bind(){return this;},async first(){return sent?null:notice;},async run(){assert.match(sql,/SET status='sent'/);state.marked++;}};}}; }
test('booking alert uses account owner, includes request details and stable idempotency key',async()=>{
 const database=db(); const original=globalThis.fetch; let request;
 globalThis.fetch=async(url,init)=>{request={url,...init};return new Response('{}');};
 try {assert.equal(await api.runRuntimeRequest({DB:database,RESEND_API_KEY:'fake-test-key'},{waitUntil(){}},()=>api.deliverBookingNotice(notice.id)),true);const body=JSON.parse(request.body);assert.deepEqual(body.to,['owner@example.com']);assert.match(body.text,/Haircut/);assert.match(body.text,/not a confirmed appointment/);assert.match(body.text,/2026-12-01/);assert.equal(request.headers['Idempotency-Key'],'taplex-booking-booking-123');assert.equal(database.state.marked,1);}finally{globalThis.fetch=original;}
});
test('transient provider failure retries without changing idempotency key',async()=>{
 const database=db(); const original=globalThis.fetch; const keys=[];
 globalThis.fetch=async(url,init)=>{keys.push(init.headers['Idempotency-Key']);return new Response('{}',{status:keys.length===1?503:200});};
 try{assert.equal(await api.runRuntimeRequest({DB:database,RESEND_API_KEY:'test'},{waitUntil(){}},()=>api.deliverBookingNotice(notice.id)),true);assert.equal(keys.length,2);assert.equal(new Set(keys).size,1);assert.equal(database.state.marked,1);}finally{globalThis.fetch=original;}
});
test('permanent provider failure preserves pending notice without reporting success',async()=>{
 const database=db();const original=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;return new Response('{}',{status:403});};
 try{assert.equal(await api.runRuntimeRequest({DB:database,RESEND_API_KEY:'test'},{waitUntil(){}},()=>api.deliverBookingNotice(notice.id)),false);assert.equal(database.state.marked,0);assert.equal(calls,1);}finally{globalThis.fetch=original;}
});
test('missing configuration preserves pending notice and sent notices never resend',async()=>{
 const database=db();assert.equal(await api.runRuntimeRequest({DB:database},{waitUntil(){}},()=>api.deliverBookingNotice(notice.id)),false);assert.equal(database.state.marked,0);
 assert.equal(await api.runRuntimeRequest({DB:db(true)},{waitUntil(){}},()=>api.deliverBookingNotice(notice.id)),true);
});
