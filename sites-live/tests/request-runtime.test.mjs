import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const bundle = await build({write:false,bundle:true,format:'esm',platform:'node',stdin:{resolveDir:process.cwd(),contents:`
export { runRuntimeRequest, runtimeEnv, runInBackground } from './lib/runtime.ts';
export { ensureDatabaseSchema } from './lib/database.ts';
`}});
const runtime = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const ctx = {waitUntil(){}};

test('a stalled schema request cannot block a subsequent NFC request', async () => {
  let calls = 0;
  const db = {prepare(){return {bind(){return this;},first(){
    calls++;
    return calls === 1 ? new Promise(() => {}) : Promise.resolve({id:'applied'});
  }}}};
  runtime.runRuntimeRequest({DB:db},ctx,() => { void runtime.ensureDatabaseSchema(); });
  await Promise.race([
    runtime.runRuntimeRequest({DB:db},ctx,() => runtime.ensureDatabaseSchema()),
    new Promise((_,reject) => {const t=setTimeout(()=>reject(new Error('later request blocked')),200);t.unref();}),
  ]);
  assert.equal(calls,2);
});

test('parallel calls in one request share its version check and skip setup writes', async () => {
  let reads=0;
  const db={prepare(sql){assert.match(sql,/SELECT id FROM app_migrations/);return {bind(){return this;},async first(){reads++;return {id:'applied'};}};}};
  await runtime.runRuntimeRequest({DB:db},ctx,async()=>{
    await Promise.all([runtime.ensureDatabaseSchema(),runtime.ensureDatabaseSchema()]);
  });
  assert.equal(reads,1);
});

test('concurrent requests retain their own bindings and background lifetime', async()=>{
  let release;const gate=new Promise(r=>{release=r;});const tasks=[];
  const a=runtime.runRuntimeRequest({ADMIN_EMAIL:'a'}, {waitUntil(p){tasks.push(p);}}, async()=>{
    await gate;assert.equal(runtime.runtimeEnv.ADMIN_EMAIL,'a');
    runtime.runInBackground(Promise.resolve('logged'));
  });
  await runtime.runRuntimeRequest({ADMIN_EMAIL:'b'},ctx,async()=>{
    assert.equal(runtime.runtimeEnv.ADMIN_EMAIL,'b');release();await Promise.resolve();
    assert.equal(runtime.runtimeEnv.ADMIN_EMAIL,'b');
  });
  await a;await Promise.all(tasks);assert.equal(tasks.length,1);
});
