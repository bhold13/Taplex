import assert from "node:assert/strict";
import test from "node:test";
import {build} from "esbuild";
import {Miniflare} from "miniflare";

test("Cloudflare workerd verifies the exact counter-3 fixture with the real development AES adapter",async()=>{
 const bundled=await build({write:false,bundle:true,format:"esm",platform:"neutral",external:["node:crypto"],stdin:{resolveDir:process.cwd(),contents:`
 import {diagnoseDevelopmentSdm,developmentKeyProvider} from './server/secure/development.ts';
 export default {async fetch(){
 const input={piccData:'5216729E47B63F3C1833A995E816523F',cmac:'E550DE6576073873'};
 const diagnostic=await diagnoseDevelopmentSdm(input.piccData,input.cmac,'0475105ABD2390');
 const resolver=await developmentKeyProvider().verifySdm('development:test',0,input);
 return Response.json({diagnostic,resolver});
 }};`},plugins:[{name:"isolated-development-fixture",setup(b){
 b.onResolve({filter:/^@\/lib\/runtime$/},()=>({path:"fixture-runtime",namespace:"test"}));
 b.onLoad({filter:/.*/,namespace:"test"},()=>({contents:`export const runtimeEnv={NTAG424_DEV_META_KEY:'0'.repeat(32),NTAG424_DEV_FILE_KEY:'0'.repeat(32)};`,loader:"js"}));
 }}]});
 const mf=new Miniflare({modules:true,script:bundled.outputFiles[0].text,compatibilityDate:"2026-05-15",compatibilityFlags:["nodejs_compat"]});
 try{
  const response=await mf.dispatchFetch("https://fixture.test/");assert.equal(response.status,200);
  const {diagnostic,resolver}=await response.json();
  assert.equal(diagnostic.authResult,"VERIFIED");assert.equal(diagnostic.uidHex,"0475105ABD2390");assert.equal(diagnostic.counter,3);
  assert.equal(diagnostic.expectedMac,"E550DE6576073873");assert.equal(diagnostic.macValid,true);
  assert.equal(resolver.authResult,"VERIFIED");assert.equal(resolver.counter,3);
 }finally{await mf.dispose();}
});
