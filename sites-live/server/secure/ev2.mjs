/** NXP NT4H2421Gx §§9.1,10.6; AN12196 tables 14,25,26. Server only. */
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {cmac,truncateMac,equal,unhex} from './sdm.mjs';
export const cat=(...x)=>Buffer.concat(x.map(v=>Buffer.from(v)));
export const le=(n,size)=>{if(!Number.isInteger(n)||n<0||n>=2**(size*8))throw Error('RANGE');const b=Buffer.alloc(size);b.writeUIntLE(n,0,size);return b;};
export function aes(key,data,iv=Buffer.alloc(16),decrypt=false){const c=(decrypt?createDecipheriv:createCipheriv)('aes-128-cbc',key,iv);c.setAutoPadding(false);return cat(c.update(data),c.final());}
export function block(key,data){if(data.length!==16)throw Error('BLOCK_LENGTH');return aes(key,data);}
export const mac=(key,data)=>cmac(b=>block(key,b),data).then(Buffer.from);
export const rot=b=>cat(b.subarray(1),b.subarray(0,1));
export function pad(data){return cat(data,Buffer.from([0x80]),Buffer.alloc((15-data.length%16)%16));}
export function unpad(data){let i=data.length-1;while(i>=0&&data[i]===0)i--;if(i<0||data[i]!==0x80)throw Error('PADDING');return data.subarray(0,i);}
export function apdu(ins,data=Buffer.alloc(0)){if(data.length>255)throw Error('APDU_LENGTH');return cat([0x90,ins,0,0],data.length?cat([data.length],data):[],[0]);}
export function response(hex,status='9100'){const raw=unhex(hex,hex.length/2);if(raw.length<2||raw.subarray(-2).toString('hex').toUpperCase()!==status)throw Error('CHIP_RESPONSE');return raw.subarray(0,-2);}
export async function sessionKeys(key,a,b){const context=cat(a.subarray(0,2),a.subarray(2,8).map((v,i)=>v^b[i]),b.subarray(6),a.subarray(8));return {enc:await mac(key,cat(Buffer.from('A55A00010080','hex'),context)),mac:await mac(key,cat(Buffer.from('5AA500010080','hex'),context))};}
export async function* authenticate(key,keyNo=0,rnd=randomBytes){
 const b=aes(key,response(yield {apdu:apdu(0x71,[keyNo,0]),label:`authenticate-${keyNo}-challenge`},'91AF'),undefined,true);
 if(b.length!==16)throw Error('CHALLENGE_LENGTH');const a=rnd(16);
 const raw=response(yield {apdu:apdu(0xAF,aes(key,cat(a,rot(b)))),label:`authenticate-${keyNo}-proof`});
 if(raw.length!==32)throw Error('AUTH_LENGTH');const clear=aes(key,raw,undefined,true);
 if(!equal(clear.subarray(4,20),rot(a))||!equal(clear.subarray(26,32),Buffer.alloc(6)))throw Error('AUTHENTICATION_FAILED');
 return {...await sessionKeys(key,a,b),ti:clear.subarray(0,4),counter:0};
}
export async function secureCommand(s,ins,header=Buffer.alloc(0),data=Buffer.alloc(0),mode='full'){
 if(s.counter>=0xffff)throw Error('SESSION_EXHAUSTED');
 const iv=block(s.enc,cat(Buffer.from('A55A','hex'),s.ti,le(s.counter,2),Buffer.alloc(8)));
 const encoded=mode==='full'&&data.length?aes(s.enc,pad(data),iv):Buffer.from(data);
 const tag=truncateMac(await mac(s.mac,cat([ins],le(s.counter,2),s.ti,header,encoded)));
 return apdu(ins,cat(header,encoded,tag));
}
export async function secureResponse(s,hex,mode='full'){
 const raw=response(hex);s.counter++;if(raw.length<8)throw Error('RESPONSE_MAC_REQUIRED');
 const data=raw.subarray(0,-8),tag=raw.subarray(-8),expected=truncateMac(await mac(s.mac,cat([0],le(s.counter,2),s.ti,data)));
 if(!equal(tag,expected))throw Error('RESPONSE_MAC_INVALID');
 if(mode!=='full'||!data.length)return data;
 const iv=block(s.enc,cat(Buffer.from('5AA5','hex'),s.ti,le(s.counter,2),Buffer.alloc(8)));
 return unpad(aes(s.enc,data,iv,true));
}
export function crc32(bytes){let crc=0xffffffff;for(const b of bytes){crc^=b;for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return le((crc^0xffffffff)>>>0,4);}
export function keyData(number,newKey,oldKey,version){return number===0?cat(newKey,[version]):cat(newKey.map((v,i)=>v^oldKey[i]),[version],crc32(newKey));}
