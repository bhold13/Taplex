import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAdapter} from '../server/secure/provisioning-adapter.mjs';
import {openJournal} from '../server/secure/provider/journal.mjs';
import {createProviderServer} from '../server/secure/provider-service.mjs';
import {secureNdef} from '../server/secure/ndef.mjs';
import {aes,cat,block,le,mac,rot,pad,unpad,sessionKeys,secureCommand,authenticate,keyData,crc32} from '../server/secure/ev2.mjs';
import {truncateMac,equal} from '../server/secure/sdm.mjs';
const H=v=>createHash('sha256').update(v).digest('hex'),B=v=>Buffer.from(v,'hex'),hx=v=>Buffer.from(v).toString('hex').toUpperCase();
const uid=B('04112233445566');
const plan={jobId:'job-test-001',unitId:'existing-unit-001',keyReference:'kms:test-tag-001',keyVersion:1,uidHash:H(uid),...secureNdef('https://taplex.co/t/'+'a'.repeat(32))};
function fixture(){return {schema:1,unitId:plan.unitId,uidHash:plan.uidHash,keyVersion:1,source:'factory',keys:Array.from({length:5},()=>randomBytes(16).toString('hex'))};}
class Chip {
 constructor(){this.keys=Array.from({length:5},()=>Buffer.alloc(16));this.versions=[0,0,0,0,0];this.settings=B('0000E0EE000100');this.file=Buffer.alloc(256);this.counter=0;this.enables=0;this.writes=0;this.authenticated=[];}
 async send(hex){const a=B(hex),ins=a[1],d=a.length>5?a.subarray(5,-1):Buffer.alloc(0),ok=data=>hx(cat(data,B('9100')));
  if(a[0]===0){if(ins===0xA4){this.s=null;return '9000';}if(ins===0xB0){const f=Buffer.from(this.file.subarray(0,a[4]));if(this.settings[1]&0x40){this.counter++;const p=plan.piccOffset,m=plan.macOffset,ctr=le(this.counter,3),clear=cat([0xC7],uid,ctr,Buffer.alloc(5));f.write(hx(aes(this.keys[2],clear)),p);const session=await mac(this.keys[1],cat(B('3CC300010080'),uid,ctr));f.write(hx(truncateMac(await mac(session,Buffer.alloc(0)))),m);}return hx(cat(f,B('9000')));}throw Error('UNEXPECTED_ISO');}
  if(ins===0x60){this.part=1;return '0404083000110591AF';}
  if(ins===0xAF&&this.part){if(this.part++===1)return '0404020101110591AF';this.part=0;return ok(cat(uid,Buffer.alloc(7)));}
  if(ins===0x64&&!this.s)return ok([this.versions[d[0]]]);
  if(ins===0x71){this.authKey=d[0];this.rndB=randomBytes(16);this.s=null;return hx(cat(aes(this.keys[this.authKey],this.rndB),B('91AF')));}
  if(ins===0xAF){const clear=aes(this.keys[this.authKey],d,undefined,true);assert.ok(equal(clear.subarray(16),rot(this.rndB)));const rndA=clear.subarray(0,16),ti=randomBytes(4);this.s={...await sessionKeys(this.keys[this.authKey],rndA,this.rndB),ti,counter:0};this.authenticated.push(this.authKey);return ok(aes(this.keys[this.authKey],cat(ti,rot(rndA),Buffer.alloc(12))));}
  const s=this.s;assert.ok(s,'active EV2 authentication required');
  // NDEF CommMode.Plain write uses file permissions; secure management remains MAC/Full.
  if(ins===0x8D){assert.equal(this.settings[1],0);assert.equal(this.authKey,0);assert.equal(d[0],2);const off=d.readUIntLE(1,3),len=d.readUIntLE(4,3);assert.equal(d.length,7+len);d.subarray(7).copy(this.file,off);this.writes++;s.counter++;return '9100';}
  const headerLength=[0xF5,0x5F,0xC4].includes(ins)?1:0,header=d.subarray(0,headerLength),cipher=d.subarray(headerLength,-8);
  assert.ok(equal(d.subarray(-8),truncateMac(await mac(s.mac,cat([ins],le(s.counter,2),s.ti,header,cipher)))),'command MAC');
  let plain=cipher;if(cipher.length&&ins!==0xF5){const iv=block(s.enc,cat(B('A55A'),s.ti,le(s.counter,2),Buffer.alloc(8)));plain=unpad(aes(s.enc,cipher,iv,true));}
  s.counter++;let result=Buffer.alloc(0),full=false;
  if(ins===0x51){result=uid;full=true;}
  else if(ins===0xF5)result=this.settings;
  else if(ins===0x5F){assert.equal(this.authKey,0);if(plain[0]&0x40){this.counter=0;this.enables++;}this.settings=cat([0],plain.subarray(0,3),le(256,3),plain.subarray(3));this.writes++;}
  else if(ins===0xC4){assert.equal(this.authKey,0);const n=header[0];let key=plain.subarray(0,16);if(n){key=key.map((v,i)=>v^this.keys[n][i]);assert.ok(equal(crc32(key),plain.subarray(17,21)));}this.keys[n]=Buffer.from(key);this.versions[n]=plain[16];this.writes++;if(n===0){this.s=null;return '9100';}}
  else throw Error('UNEXPECTED_NATIVE');
  const encoded=full?aes(s.enc,pad(result),block(s.enc,cat(B('5AA5'),s.ti,le(s.counter,2),Buffer.alloc(8)))):result;
  return ok(cat(encoded,truncateMac(await mac(s.mac,cat([0],le(s.counter,2),s.ti,encoded)))));
 }
}
function environment(b=fixture(),options={}){const dir=mkdtempSync(join(tmpdir(),'taplex-provider-')),journal=openJournal(join(dir,'journal.sqlite'));const adapter=createAdapter({store:{load:async()=>b},journal,authorizePlan:async()=>plan,enabled:true,...options});return {adapter,journal,b,close(){journal.close();rmSync(dir,{recursive:true,force:true});}};}
async function run(adapter,chip,options={}){let step=await adapter.beginProvisioning({plan,uidHash:plan.uidHash,jobToken:'test-authorized-token',...options});for(let i=0;i<150&&!step.done;i++){const responseHex=await chip.send(step.apdu);step=await adapter.advanceProvisioning({sessionId:step.sessionId,step:step.step,responseHex});}assert.ok(step.done);return step;}
test('NXP AN12196 table 14 EV2 authentication and session key vectors',async()=>{
 const g=authenticate(Buffer.alloc(16),0,()=>B('13C5DB8A5930439FC3DEF9A4C675360F'));
 assert.equal(hx((await g.next()).value.apdu),'9071000002000000');
 assert.equal(hx((await g.next('A04C124213C186F22399D33AC2A3021591AF')).value.apdu),'90AF00002035C3E05A752E0144BAC0DE51C1F22C56B34408A23D8AEA266CAB947EA8E0118D00');
 const s=(await g.next('3FA64DB5446D1F34CD6EA311167F5E4985B89690C04A05F17FA7AB2F081206639100')).value;
 assert.equal(hx(s.enc),'1309C877509E5A215007FF0ED19CA564');assert.equal(hx(s.mac),'4C6626F5E72EA694202139295C7A7FC7');assert.equal(hx(s.ti),'9D00C4DF');
 assert.equal(hx(crc32(Buffer.from('123456789'))),'2639F4CB');
});
test('NXP AN12196 table 26 ChangeKey(0) encrypted APDU matches exactly',async()=>{
 const s={enc:B('4CF3CB41A22583A61E89B158D252FC53'),mac:B('5529860B2FC5FB6154B7F28361D30BF9'),ti:B('7614281A'),counter:3};
 const command=await secureCommand(s,0xC4,B('00'),keyData(0,B('5004BF991F408672B1EF00F08F9E8647'),Buffer.alloc(16),1));
 assert.equal(hx(command),'90C400002900C0EB4DEEFEDDF0B513A03A95A75491818580503190D4D05053FF75668A01D6FDA6610234BDED643200');
});
test('all four provider methods commission and attest exact existing-unit plan without returning keys',async()=>{const e=environment(),chip=new Chip();try{const done=await run(e.adapter,chip);assert.deepEqual(chip.versions,[1,1,1,1,1]);assert.ok(await e.adapter.verifyProvisioningReceipt(done.receipt,plan));assert.equal(await e.adapter.verifyProvisioningReceipt('forged',plan),false);assert.equal(await e.adapter.verifyProvisioningReceipt(done.receipt,{...plan,jobId:'other'}),false);assert.doesNotMatch(JSON.stringify(done),new RegExp(e.b.keys.join('|')));const url=new URL(done.tapUrl),ops=await e.adapter.getSdmOperations(plan.keyReference,1);const {verifySdm}=await import('../server/secure/sdm.mjs');assert.equal((await verifySdm({piccData:url.searchParams.get('e'),cmac:url.searchParams.get('c')},ops)).authResult,'VERIFIED');}finally{e.close();}});
test('interrupted write recovery re-reads actual chip state, authenticates all keys and never guesses or resets keys',async()=>{
 for(const loseResponse of [false,true])for(const stop of ['change-key-1','change-key-2','change-key-3','change-key-4','change-key-0','disable-sdm-for-write','write-ndef-0','enable-sdm']){
  const e=environment(),chip=new Chip();try{let step=await e.adapter.beginProvisioning({plan,uidHash:plan.uidHash,jobToken:'test'});for(let i=0;i<100;i++){if(step.label===stop){if(loseResponse)await chip.send(step.apdu);break;}step=await e.adapter.advanceProvisioning({sessionId:step.sessionId,step:step.step,responseHex:await chip.send(step.apdu)});}assert.equal(step.label,stop);const restarted=createAdapter({store:{load:async()=>e.b},journal:e.journal,authorizePlan:async()=>plan,enabled:true});const done=await run(restarted,chip,{recover:true});assert.ok(await restarted.verifyProvisioningReceipt(done.receipt,plan));assert.deepEqual(chip.versions,[1,1,1,1,1]);assert.equal(chip.enables,1,"recovery must not reset the SDM counter by re-enabling");}finally{e.close();}
 }
});
test('disabled provisioning, arbitrary plans, wrong UID and missing keys fail before writes',async()=>{const e=environment(),chip=new Chip();try{const disabled=createAdapter({store:{load:async()=>e.b},journal:e.journal,authorizePlan:async()=>plan});await assert.rejects(disabled.beginProvisioning({plan,uidHash:plan.uidHash}));await assert.rejects(e.adapter.beginProvisioning({plan:{...plan,ndefHex:'00'},uidHash:plan.uidHash}));await assert.rejects(e.adapter.beginProvisioning({plan,uidHash:'0'.repeat(64)}));assert.equal(chip.writes,0);}finally{e.close();}});
test('provider HTTP service isolates website and desktop bearer scopes and sanitizes errors',async()=>{const siteToken='s'.repeat(43),provisionerToken='p'.repeat(43);const server=createProviderServer({beginProvisioning(){throw Error('PRIVATE_AES_MATERIAL');}},{siteToken,provisionerToken});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;try{for(const [path,token,status] of [['/provision/start',siteToken,403],['/verify',provisionerToken,403],['/provision/start',provisionerToken,503]]){const r=await fetch(base+path,{method:'POST',headers:{Authorization:'Bearer '+token},body:'{}'});assert.equal(r.status,status);assert.doesNotMatch(await r.text(),/PRIVATE_AES_MATERIAL/);}}finally{await new Promise(r=>server.close(r));}});
test('receipt expiration, binding and durable restart are enforced',async()=>{
 let time=1000;const e=environment(fixture(),{now:()=>time});try{const done=await run(e.adapter,new Chip());const reopened=createAdapter({store:{load:async()=>e.b},journal:e.journal,authorizePlan:async()=>plan,now:()=>time});assert.equal(await reopened.verifyProvisioningReceipt(done.receipt,plan),true);time+=16*60000;assert.equal(await reopened.verifyProvisioningReceipt(done.receipt,plan),false);assert.equal(await e.adapter.verifyProvisioningReceipt(done.receipt,{...plan,unitId:'wrong'}),false);}finally{e.close();}
});
test('duplicate relay messages are idempotent; out-of-order and tampered responses fail closed',async()=>{
 const e=environment();try{const chip=new Chip(),step=await e.adapter.beginProvisioning({plan,uidHash:plan.uidHash,jobToken:'test'});const input={sessionId:step.sessionId,step:step.step,responseHex:await chip.send(step.apdu)};const next=await e.adapter.advanceProvisioning(input);assert.deepEqual(await e.adapter.advanceProvisioning(input),next);await assert.rejects(e.adapter.advanceProvisioning({...input,step:99}));await assert.rejects(e.adapter.advanceProvisioning({sessionId:step.sessionId,step:next.step,responseHex:'00009100'}));assert.equal(chip.writes,0);}finally{e.close();}
});
test('site-authorized plan and authenticated chip UID binding reject wrong sessions',async()=>{
 const e=environment(fixture(),{authorizePlan:async()=>({...plan,unitId:'other-unit'})});try{await assert.rejects(e.adapter.beginProvisioning({plan,uidHash:plan.uidHash,jobToken:'test'}));}finally{e.close();}
 const f=environment(),chip=new Chip();try{let step=await f.adapter.beginProvisioning({plan,uidHash:plan.uidHash,jobToken:'test'});for(let n=0;n<20;n++){let r=await chip.send(step.apdu);if(step.label==='uid')r='00000000000000000000000000009100';try{step=await f.adapter.advanceProvisioning({sessionId:step.sessionId,step:step.step,responseHex:r});}catch{assert.equal(chip.writes,0);return;}}assert.fail('wrong UID was accepted');}finally{f.close();}
});
