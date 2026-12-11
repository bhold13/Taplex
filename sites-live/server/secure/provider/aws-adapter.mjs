import {createAdapter} from '../provisioning-adapter.mjs';
import {awsStore} from './aws-store.mjs';
import {openJournal} from './journal.mjs';
if(!process.env.TAPLEX_PROVIDER_JOURNAL)throw Error('Configure protected journal path');
const journal=openJournal(process.env.TAPLEX_PROVIDER_JOURNAL);
export default createAdapter({store:awsStore,journal,enabled:process.env.TAPLEX_ENABLE_PROVISIONING==='reviewed-backup-and-recovery',async authorizePlan(jobId,token){
 if(typeof token!=='string'||token.length<32||token.length>200)throw Error('JOB_NOT_AUTHORIZED');
 const response=await fetch('https://taplex.co/api/nfc/provisioning?jobId='+encodeURIComponent(jobId),{headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(5000)});
 if(!response.ok)throw Error('JOB_NOT_AUTHORIZED');return response.json();
}});
