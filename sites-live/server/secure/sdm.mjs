/** NXP AN12196 rev 2 §§3.3, 3.4.2, 3.4.4; NIST SP800-38B CMAC.
 * Server/provisioning only. Production supplies AES operations backed by KMS/HSM.
 * Supported profile: encrypted 7-byte UID + 24-bit counter, empty CMAC input.
 */
export const hex = bytes => Buffer.from(bytes).toString('hex').toUpperCase();
export function unhex(value, length) {
  if (typeof value !== 'string' || !new RegExp(`^[0-9a-fA-F]{${length * 2}}$`).test(value)) throw new Error('INVALID_FORMAT');
  return Buffer.from(value, 'hex');
}
const xor = (a,b) => Uint8Array.from(a, (v,i)=>v^b[i]);
function subkey(block) {
  const out=new Uint8Array(16); let carry=0;
  for(let i=15;i>=0;i--){out[i]=((block[i]<<1)&255)|carry;carry=block[i]>>>7;}
  if(carry) out[15]^=0x87;
  return out;
}
export async function cmac(encryptBlock, message) {
  const k1=subkey(await encryptBlock(new Uint8Array(16))), k2=subkey(k1);
  const count=Math.max(1,Math.ceil(message.length/16)); let state=new Uint8Array(16);
  for(let i=0;i<count-1;i++) state=await encryptBlock(xor(state,message.slice(i*16,i*16+16)));
  const last=new Uint8Array(16), tail=message.slice((count-1)*16);last.set(tail);
  if(message.length && message.length%16===0) return encryptBlock(xor(state,xor(last,k1)));
  last[tail.length]=0x80;return encryptBlock(xor(state,xor(last,k2)));
}
export const truncateMac = full => Uint8Array.from({length:8},(_,i)=>full[i*2+1]);
export function equal(a,b) { if(a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];return diff===0; }
export function sessionVector(uid,counter) {
  if(uid.length!==7||counter.length!==3) throw new Error('INVALID_PICC_DATA');
  return Buffer.concat([Buffer.from('3CC300010080','hex'),Buffer.from(uid),Buffer.from(counter)]);
}
export async function verifySdm({piccData,cmac: supplied}, aes) {
  let encrypted, mac;
  try {encrypted=unhex(piccData,16);mac=unhex(supplied,8);}catch{return {authResult:'INVALID_PICC_DATA'};}
  let clear;
  try {clear=await aes.decryptMeta(encrypted);}catch{return {authResult:'INVALID_PICC_DATA'};}
  if(clear.length!==16||clear[0]!==0xC7) return {authResult:'INVALID_PICC_DATA'};
  const uid=clear.slice(1,8),ctr=clear.slice(8,11);
  const session=await cmac(aes.encryptRead,sessionVector(uid,ctr));
  const expected=truncateMac(await cmac(block=>aes.encryptSession(session,block),new Uint8Array()));
  if(!equal(expected,mac)) return {authResult:'INVALID_CMAC'};
  return {authResult:'VERIFIED',uid,counter:ctr[0]|ctr[1]<<8|ctr[2]<<16};
}
