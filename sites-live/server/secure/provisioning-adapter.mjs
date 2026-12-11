/** Restricted factory-to-production commissioning; never a separate tag registry. */
import {createHash,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {secureNdef} from './ndef.mjs';
import {verifySdm,equal} from './sdm.mjs';
import {aes,block,cat,le,apdu,response,authenticate,secureCommand,secureResponse,keyData} from './ev2.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex');
const canonical=p=>JSON.stringify(Object.fromEntries(Object.keys(p).sort().map(k=>[k,p[k]])));
export function validatePlan(p){
 if(!p||!/^[-a-zA-Z0-9]{1,80}$/.test(p.jobId)||!/^[-a-zA-Z0-9]{1,80}$/.test(p.unitId)||!/^kms:[A-Za-z0-9_-]{1,80}$/.test(p.keyReference)||!Number.isInteger(p.keyVersion)||p.keyVersion<1||p.keyVersion>255||!/^[a-f0-9]{64}$/.test(p.uidHash))throw Error('PLAN_INVALID');
 const permanent=p.url?.split('?')[0],expected=secureNdef(permanent);
 for(const [k,v] of Object.entries(expected))if(p[k]!==v)throw Error('PLAN_MISMATCH');
 return {jobId:p.jobId,unitId:p.unitId,keyReference:p.keyReference,keyVersion:p.keyVersion,uidHash:p.uidHash,...expected};
}
export function createAdapter({store,journal,authorizePlan,enabled=false,now=()=>Date.now(),rnd=randomBytes}){
 const sessions=new Map();
 async function bundle(reference,version){const b=await store.load(reference,version);if(!b||b.keyVersion!==version||!Array.isArray(b.keys)||b.keys.length!==5||b.keys.some(k=>!/^[a-f0-9]{32}$/i.test(k)||/^0{32}$/.test(k))||new Set(b.keys.map(k=>k.toLowerCase())).size!==5||b.source!=='factory')throw Error('KEY_BUNDLE_INVALID');return {...b,keys:b.keys.map(k=>Buffer.from(k,'hex'))};}
 async function getSdmOperations(reference,version){const b=await bundle(reference,version);return {decryptMeta:encrypted=>aes(b.keys[2],encrypted,undefined,true),encryptRead:blockData=>block(b.keys[1],blockData),encryptSession:(key,blockData)=>block(key,blockData)};}
 async function* commands(plan,b){
  response(yield {apdu:Buffer.from('00A4040C07D276000085010100','hex'),label:'select'},'9000');
  const hw=response(yield {apdu:apdu(0x60),label:'hardware'},'91AF');
  if(hw.length!==7||hw[0]!==4||hw[1]!==4||hw[3]!==0x30||hw[5]!==0x11||hw[6]!==5)throw Error('UNSUPPORTED_CHIP');
  const sw=response(yield {apdu:apdu(0xAF),label:'software'},'91AF');if(sw.length!==7||sw[0]!==4||sw[1]!==4)throw Error('UNSUPPORTED_CHIP');
  const serial=response(yield {apdu:apdu(0xAF),label:'uid'});if(serial.length!==14||hash(serial.subarray(0,7))!==plan.uidHash)throw Error('UID_MISMATCH');
  // Versions select candidates only; subsequent EV2 authenticates the actual key bytes.
  const versions=[];for(let n=0;n<5;n++){const v=response(yield {apdu:apdu(0x64,[n]),label:`key-version-${n}`});if(v.length!==1||![0,plan.keyVersion].includes(v[0]))throw Error('UNKNOWN_KEY_STATE');versions.push(v[0]);}
  const old=Buffer.alloc(16),master=versions[0]===plan.keyVersion?b.keys[0]:old;
  let s=yield* authenticate(master,0,rnd);
  const uid=await secureResponse(s,yield {apdu:await secureCommand(s,0x51),label:'authenticated-uid'});
  if(uid.length!==7||hash(uid)!==plan.uidHash)throw Error('UID_MISMATCH');
  const settings=await secureResponse(s,yield {apdu:await secureCommand(s,0xF5,Buffer.from([2]),Buffer.alloc(0),'mac'),label:'inspect-settings'},'mac');
  if(settings.length<7||settings[0]!==0||settings.readUIntLE(4,3)!==256||![0,0x40].includes(settings[1])||(settings[2]&15)!==0||![0xEE,0xE0].includes(settings[3]))throw Error('UNSUPPORTED_FILE_SETTINGS');
  const configured=cat(Buffer.from('4000E0C1F121','hex'),le(plan.piccOffset,3),le(plan.macInputOffset,3),le(plan.macOffset,3));
  const expected=cat([0],configured.subarray(0,3),le(256,3),configured.subarray(3));
  const alreadyEnabled=Boolean(settings[1]&0x40);
  if(alreadyEnabled&&(!journal.sdmRecoveryAllowed(plan.unitId)||!equal(settings,expected)))throw Error('PREEXISTING_SDM_NOT_FACTORY');
  // Secure messaging protects key changes; key 0 changes last, keeping a recovery path.
  for(const n of [1,2,3,4])if(versions[n]!==plan.keyVersion){const command=await secureCommand(s,0xC4,Buffer.from([n]),keyData(n,b.keys[n],old,plan.keyVersion));await secureResponse(s,yield {apdu:command,label:`change-key-${n}`,write:true});}
  if(versions[0]!==plan.keyVersion){response(yield {apdu:await secureCommand(s,0xC4,Buffer.from([0]),keyData(0,b.keys[0],old,plan.keyVersion)),label:'change-key-0',write:true});}
  // Fresh authentication for every target key proves versions were not merely spoofed.
  for(const n of [1,2,3,4,0]){response(yield {apdu:Buffer.from('00A4040C07D276000085010100','hex'),label:'reselect'},'9000');s=yield* authenticate(b.keys[n],n,rnd);}
  // Write single frames, with public read + key-0 write. Do not enable LRP.
  if(!alreadyEnabled){
   const plainSettings=Buffer.from('0000E0','hex');
   await secureResponse(s,yield {apdu:await secureCommand(s,0x5F,Buffer.from([2]),plainSettings),label:'disable-sdm-for-write',write:true});
   const file=Buffer.from(plan.ndefHex,'hex');
   for(let offset=0;offset<file.length;offset+=160){const chunk=file.subarray(offset,offset+160);response(yield {apdu:apdu(0x8D,cat([2],le(offset,3),le(chunk.length,3),chunk)),label:`write-ndef-${offset}`,write:true});s.counter++;}
   // First SDM enable initializes its hardware counter. Recovery never re-enables SDM.
   await secureResponse(s,yield {apdu:await secureCommand(s,0x5F,Buffer.from([2]),configured),label:'enable-sdm',write:true});
  }
  const file=Buffer.from(plan.ndefHex,'hex');
  const actual=await secureResponse(s,yield {apdu:await secureCommand(s,0xF5,Buffer.from([2]),Buffer.alloc(0),'mac'),label:'verify-settings'},'mac');
  if(!equal(actual,expected))throw Error('READBACK_SETTINGS_MISMATCH');
  // A public read after reselect exercises the same SDM mirrors as a consumer phone.
  response(yield {apdu:Buffer.from('00A4040C07D276000085010100','hex'),label:'public-reselect'},'9000');
  response(yield {apdu:Buffer.from('00A4000C02E104','hex'),label:'select-ndef'},'9000');
  const read=response(yield {apdu:cat([0,0xB0,0,0,file.length]),label:'read-ndef'},'9000');
  if(read.length!==file.length)throw Error('READBACK_LENGTH');const normalized=Buffer.from(read);normalized.fill(0x30,plan.piccOffset,plan.piccOffset+32);normalized.fill(0x30,plan.macOffset,plan.macOffset+16);if(!equal(normalized,file))throw Error('READBACK_NDEF_MISMATCH');
  const e=read.subarray(plan.piccOffset,plan.piccOffset+32).toString(),c=read.subarray(plan.macOffset,plan.macOffset+16).toString();
  const verified=await verifySdm({piccData:e,cmac:c},await getSdmOperations(plan.keyReference,plan.keyVersion));if(verified.authResult!=='VERIFIED'||hash(verified.uid)!==plan.uidHash)throw Error('END_TO_END_FAILED');
  return {tapUrl:plan.url.replace(/e=0{32}/,`e=${e}`).replace(/c=0{16}/,`c=${c}`)};
 }
 async function advance(s,responseHex){
  const out=await s.generator.next(responseHex);s.step++;
  if(out.done){const receipt=randomBytes(32).toString('base64url');journal.finish(s.plan.unitId,s.id,{receiptHash:hash(receipt),planHash:hash(canonical(s.plan)),expiresAt:now()+15*60000,tapUrl:out.value.tapUrl});sessions.delete(s.id);return {sessionId:s.id,step:s.step,done:true,receipt,tapUrl:out.value.tapUrl};}
  const {apdu:command,label,write=false}=out.value;
  journal.intent(s.plan.unitId,s.id,{label,write,step:s.step}); // commit before releasing any APDU
  return {sessionId:s.id,step:s.step,apdu:command.toString('hex').toUpperCase(),label};
 }
 async function beginProvisioning(data){
  if(!enabled)throw Error('PROVISIONING_DISABLED');
  for(const [id,s] of sessions)if(s.expiresAt<now()){await s.generator.return();sessions.delete(id);journal.fail(s.plan.unitId,id);}
  if(sessions.size>=128)throw Error('PROVIDER_CAPACITY');const plan=validatePlan(data.plan);
  if(data.uidHash!==plan.uidHash)throw Error('UID_MISMATCH');
  const trusted=validatePlan(await authorizePlan(plan.jobId,data.jobToken));if(canonical(trusted)!==canonical(plan))throw Error('JOB_NOT_AUTHORIZED');
  const b=await bundle(plan.keyReference,plan.keyVersion);if(b.uidHash!==plan.uidHash||b.unitId!==plan.unitId)throw Error('BUNDLE_BINDING');
  // A recovered job must retain this exact unit/UID/key version/resolver binding.
  const binding=hash(canonical({...plan,jobId:''})),id=randomUUID();journal.begin(plan.unitId,id,binding,Boolean(data.recover));
  for(const [sid,active] of sessions)if(active.plan.unitId===plan.unitId){await active.generator.return();sessions.delete(sid);}
  const s={id,plan,generator:commands(plan,b),step:-1,expiresAt:now()+15*60000,busy:false};sessions.set(id,s);
  try{return await advance(s);}catch{sessions.delete(id);throw Error('PROVISIONING_STOPPED');}
 }
 async function advanceProvisioning(data){
  const s=sessions.get(data.sessionId);if(!s||s.expiresAt<now()||!journal.current(s.plan.unitId,s.id))throw Error('RECOVERY_REQUIRED');
  if(s.busy)throw Error('SESSION_BUSY');
  if(typeof data.responseHex!=='string'||!/^(?:[a-fA-F0-9]{2}){2,258}$/.test(data.responseHex))throw Error('RESPONSE_INVALID');
  const fingerprint=hash(data.responseHex.toUpperCase());if(data.step===s.lastStep&&fingerprint===s.lastResponse)return s.cached;
  if(data.step!==s.step)throw Error('STEP_MISMATCH');s.busy=true;
  try{const result=await advance(s,data.responseHex);s.lastStep=data.step;s.lastResponse=fingerprint;s.cached=result;return result;}catch{sessions.delete(s.id);await s.generator.return();journal.fail(s.plan.unitId,s.id);throw Error('PROVISIONING_STOPPED');}finally{s.busy=false;}
 }
 async function verifyProvisioningReceipt(receipt,rawPlan){
  try{const p=validatePlan(rawPlan),r=journal.receipt(p.unitId);if(typeof receipt!=='string'||receipt.length>100||!r||r.expiresAt<now()||r.planHash!==hash(canonical(p)))return false;const a=Buffer.from(hash(receipt),'hex'),b=Buffer.from(r.receiptHash,'hex');return a.length===b.length&&timingSafeEqual(a,b);}catch{return false;}
 }
 return {getSdmOperations,beginProvisioning,advanceProvisioning,verifyProvisioningReceipt};
}
