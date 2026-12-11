import {DatabaseSync} from 'node:sqlite';
import {chmodSync} from 'node:fs';
/** Local provider recovery journal. Contains no AES keys, EV2 sessions, APDUs or responses. */
export function openJournal(path){
 const db=new DatabaseSync(path);chmodSync(path,0o600);db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS commissioning (unit TEXT PRIMARY KEY, session TEXT NOT NULL, binding TEXT NOT NULL, state TEXT NOT NULL, evidence TEXT NOT NULL)');
 const get=unit=>db.prepare('SELECT * FROM commissioning WHERE unit=?').get(unit);
 return {
  begin(unit,session,binding,recover){db.exec('BEGIN IMMEDIATE');try{const old=get(unit);if(old&&old.binding!==binding)throw Error('RECOVERY_BINDING_MISMATCH');if(old&&!recover)throw Error('EXPLICIT_RECOVERY_REQUIRED');db.prepare('INSERT INTO commissioning VALUES(?,?,?,?,?) ON CONFLICT(unit) DO UPDATE SET session=excluded.session,state=excluded.state,evidence=excluded.evidence').run(unit,session,binding,'STARTED',JSON.stringify({sdmStarted:Boolean(old&&JSON.parse(old.evidence).sdmStarted)}));db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}},
  sdmRecoveryAllowed:unit=>Boolean(JSON.parse(get(unit)?.evidence||'{}').sdmStarted),
  current:(unit,session)=>get(unit)?.session===session,
  intent(unit,session,evidence){const r=db.prepare("UPDATE commissioning SET state='INTENT',evidence=? WHERE unit=? AND session=?").run(JSON.stringify({...JSON.parse(get(unit)?.evidence||'{}'),...evidence,sdmStarted:Boolean(JSON.parse(get(unit)?.evidence||'{}').sdmStarted||evidence.label==='enable-sdm')}),unit,session);if(!r.changes)throw Error('SESSION_REPLACED');},
  finish(unit,session,evidence){if(!db.prepare("UPDATE commissioning SET state='VERIFIED',evidence=? WHERE unit=? AND session=?").run(JSON.stringify({...evidence,sdmStarted:true}),unit,session).changes)throw Error('SESSION_REPLACED');},
  fail(unit,session){db.prepare("UPDATE commissioning SET state='RECOVERY_REQUIRED' WHERE unit=? AND session=?").run(unit,session);},
  receipt(unit){const r=get(unit);return r?.state==='VERIFIED'?JSON.parse(r.evidence):null;},
  close:()=>db.close()
 };
}
