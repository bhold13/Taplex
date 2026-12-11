/** Run on the protected host with a separate enrollment IAM role. Never prints keys. */
import {randomBytes,createHash} from 'node:crypto';
import {createBundle} from './aws-store.mjs';
const [unitId,uidHex,reference,versionText]=process.argv.slice(2),keyVersion=Number(versionText);
if(!/^[-a-zA-Z0-9]{1,80}$/.test(unitId||'')||!/^[a-f0-9]{14}$/i.test(uidHex||'')||!Number.isInteger(keyVersion)||keyVersion<1||keyVersion>255)throw Error('Use: node enroll.mjs UNIT_UUID UID_HEX kms:TAG_REFERENCE VERSION');
if(uidHex.toUpperCase()==='0475105ABD2390')throw Error('Existing development sticker is protected; enroll a separate factory test sticker.');
try{await createBundle(reference,keyVersion,{schema:1,unitId,uidHash:createHash('sha256').update(Buffer.from(uidHex,'hex')).digest('hex'),keyVersion,source:'factory',keys:Array.from({length:5},()=>randomBytes(16).toString('hex'))});console.log('Key bundle stored. Back up/recovery-check the secret before enabling commissioning.');}catch{console.error('Enrollment failed. No key material displayed. Inspect AWS access and whether this immutable name already exists.');process.exitCode=1;}
