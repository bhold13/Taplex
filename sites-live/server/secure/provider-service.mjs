/** Separate protected Node 24 deployment. Not a public TapLex Worker route. */
import {createServer} from 'node:http';
import {createHash,timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {verifySdm} from './sdm.mjs';
const digest=v=>createHash('sha256').update(v||'').digest();
export function createProviderServer(adapter,{siteToken,provisionerToken}){
 if(!siteToken||!provisionerToken||siteToken.length<43||provisionerToken.length<43||siteToken===provisionerToken)throw Error('Distinct 32-byte bearer credentials required');
 const site=digest('Bearer '+siteToken),desktop=digest('Bearer '+provisionerToken);
 const server=createServer(async(req,res)=>{
  const reply=(status,body)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(body));};
  const path=new URL(req.url,'http://localhost').pathname,credential=digest(req.headers.authorization);
  const siteRoute=['/verify','/provision/attest'].includes(path),desktopRoute=['/provision/start','/provision/next'].includes(path);
  if(req.method!=='POST'||!(siteRoute?timingSafeEqual(credential,site):desktopRoute?timingSafeEqual(credential,desktop):false))return reply(403,{error:'Unavailable'});
  try{
   let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>16384)return reply(413,{error:'Unavailable'});chunks.push(chunk);}
   const data=JSON.parse(Buffer.concat(chunks).toString());
   if(path==='/verify'){
    if(data.profile!=='ENCRYPTED_PICC_EMPTY_MAC'||! /^(kms|hsm|sam):[A-Za-z0-9_:/.-]{1,150}$/.test(data.keyReference)||!Number.isInteger(data.keyVersion)||data.keyVersion<1||data.keyVersion>255)return reply(400,{error:'Unavailable'});
    const result=await verifySdm(data,await adapter.getSdmOperations(data.keyReference,data.keyVersion));
    return reply(200,result.authResult==='VERIFIED'?{authResult:'VERIFIED',counter:result.counter,uidHash:createHash('sha256').update(result.uid).digest('hex')}:{authResult:result.authResult});
   }
   if(path==='/provision/start')return reply(200,await adapter.beginProvisioning(data));
   if(path==='/provision/next')return reply(200,await adapter.advanceProvisioning(data));
   if(path==='/provision/attest')return reply(200,{verified:await adapter.verifyProvisioningReceipt(data.receipt,data.plan)});
  }catch{return reply(503,{error:'Security service unavailable. Stop and use the recovery procedure.'});}
 });
 server.requestTimeout=15000;server.headersTimeout=10000;server.maxConnections=100;return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const readToken=name=>{const path=process.env[name];if(!path)throw Error('Configure protected credential files');return readFileSync(path,'utf8').trim();};
 const adapter=(await import(process.env.TAPLEX_HSM_ADAPTER?pathToFileURL(process.env.TAPLEX_HSM_ADAPTER).href:'./provider/aws-adapter.mjs')).default;
 createProviderServer(adapter,{siteToken:readToken('TAPLEX_SECURE_PROVIDER_TOKEN_FILE'),provisionerToken:readToken('TAPLEX_PROVISIONER_TOKEN_FILE')}).listen(Number(process.env.PORT||8788),'127.0.0.1');
}
