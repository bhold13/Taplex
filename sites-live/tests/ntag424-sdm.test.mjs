import test from 'node:test';
import assert from 'node:assert/strict';
import {createCipheriv,createDecipheriv,createHash} from 'node:crypto';
import {cmac,verifySdm,hex,sessionVector,truncateMac} from '../server/secure/sdm.mjs';
import {secureNdef} from '../server/secure/ndef.mjs';
// Published example keys, not production keys: NXP AN12196 rev2 tables 1, 2, 4.
function block(key,input){const c=createCipheriv('aes-128-ecb',key,null);c.setAutoPadding(false);return Buffer.concat([c.update(input),c.final()]);}
export function fixtureAes(meta=Buffer.alloc(16),read=Buffer.alloc(16)) {return {encryptRead:b=>block(read,b),encryptSession:(key,b)=>block(key,b),decryptMeta:encrypted=>{const c=createDecipheriv('aes-128-cbc',meta,Buffer.alloc(16));c.setAutoPadding(false);return Buffer.concat([c.update(encrypted),c.final()]);}};}
export const nxp={piccData:'EF963FF7828658A599F3041510671E88',cmac:'94EED9EE65337086'};
test('NXP AN12196 table 1 session MAC derivation',async()=>{
 const key=Buffer.from('5ACE7E50AB65D5D51FD5BF5A16B8205B','hex');
 assert.equal(hex(await cmac(b=>block(key,b),sessionVector(Buffer.from('04C767F2066180','hex'),Buffer.from('010000','hex')))),'3A3E8110E05311F7A3FCF0D969BF2B48');
});
test('NXP encrypted PICC and truncated empty CMAC tables 2 and 4',async()=>{
 const result=await verifySdm(nxp,fixtureAes());assert.equal(result.authResult,'VERIFIED');assert.equal(hex(result.uid),'04DE5F1EACC040');assert.equal(result.counter,61);
 assert.equal(hex(await cmac(b=>block(Buffer.alloc(16),b),sessionVector(result.uid,Buffer.from('3D0000','hex')))),'3FB5F6E3A807A03D5E3570ACE393776F');
});
test('invalid CMAC and malformed PICC never verify',async()=>{
 assert.equal((await verifySdm({...nxp,cmac:'0000000000000000'},fixtureAes())).authResult,'INVALID_CMAC');
 for(const value of ['',nxp.piccData+'00','x'.repeat(32)])assert.equal((await verifySdm({...nxp,piccData:value},fixtureAes())).authResult,'INVALID_PICC_DATA');
 const aes={...fixtureAes(),decryptMeta:()=>Buffer.alloc(16)};assert.equal((await verifySdm(nxp,aes)).authResult,'INVALID_PICC_DATA');
});
test('NIST SP800-38B AES CMAC empty and full-block vectors',async()=>{
 const key=Buffer.from('2b7e151628aed2a6abf7158809cf4f3c','hex');
 assert.equal(hex(await cmac(b=>block(key,b),Buffer.alloc(0))),'BB1D6929E95937287FA37D129B756746');
 assert.equal(hex(await cmac(b=>block(key,b),Buffer.from('6bc1bee22e409f96e93d7e117393172a','hex'))),'070A16B46B4D4144F79BDD9DD04A287C');
});
test('NDEF offsets are calculated from exact file bytes and retain permanent identity',()=>{
 const plan=secureNdef('https://taplex.co/t/'+'a'.repeat(32)),file=Buffer.from(plan.ndefHex,'hex');
 assert.equal(file.readUInt16BE(0),file.length-2);assert.equal(file[6],4);
 assert.equal(file.subarray(plan.piccOffset,plan.piccOffset+32).toString(),'0'.repeat(32));
 assert.equal(file.subarray(plan.macOffset,plan.macOffset+16).toString(),'0'.repeat(16));assert.equal(plan.macInputOffset,plan.macOffset);
 assert.ok(plan.piccOffset+32<=plan.macOffset);assert.ok(file.length<=256);
 assert.throws(()=>secureNdef('http://taplex.co/t/'+'a'.repeat(32)));
});
