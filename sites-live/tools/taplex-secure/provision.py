#!/usr/bin/env python3
"""PC/SC relay. pip install pyscard. No AES keys, APDUs or SDM URLs are printed.
HSM provider creates ISO7816/EV2 APDUs and attests verified configuration.
"""
import argparse, getpass, hashlib, json, os, sys, urllib.request
from urllib.parse import urlparse

def http(url, token, data=None):
    if urlparse(url).scheme != 'https': raise RuntimeError('HTTPS required')
    req=urllib.request.Request(url, data=None if data is None else json.dumps(data).encode(), headers={'Authorization':'Bearer '+token,'Content-Type':'application/json'})
    # No HTTP proxy logs or redirecting credentials to a different service.
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self,*args,**kwargs): return None
    with urllib.request.build_opener(NoRedirect).open(req,timeout=15) as r:
        return json.loads(r.read(16385))

def exchange(card, command):
    if not isinstance(command,list) or not command or any(not isinstance(v,int) or v<0 or v>255 for v in command) or len(command)>261: raise RuntimeError('APDU too large')
    data,sw1,sw2=card.transmit(command)
    return bytes(data)+bytes([sw1,sw2])

def identify(card):
    response=exchange(card,list(bytes.fromhex('00A4040C07D276000085010100')))
    if response[-2:]!=bytes.fromhex('9000'):raise RuntimeError('NDEF application unavailable')
    parts=[]
    for command in ('9060000000','90AF000000','90AF000000'):
        response=exchange(card,list(bytes.fromhex(command)));parts.append(response[:-2])
        if response[-2:] not in (bytes.fromhex('91AF'),bytes.fromhex('9100')):raise RuntimeError('GetVersion failed')
    hardware,software,serial=parts
    if len(hardware)!=7 or hardware[0:2]!=bytes.fromhex('0404') or hardware[3]!=0x30 or hardware[5:]!=bytes.fromhex('1105') or len(software)!=7 or len(serial)<7:raise RuntimeError('Expected NTAG 424 DNA capability not found')
    return hashlib.sha256(serial[:7]).hexdigest()

def main():
    from smartcard.System import readers
    parser=argparse.ArgumentParser();parser.add_argument('--identify',action='store_true');parser.add_argument('--job-id');parser.add_argument('--recover',action='store_true');parser.add_argument('--site',default='https://taplex.co');parser.add_argument('--reader',type=int,default=0);args=parser.parse_args()
    available=readers()
    if not available or args.reader<0 or args.reader>=len(available):raise RuntimeError('Compatible PC/SC ISO14443-4 reader unavailable')
    card=available[args.reader].createConnection();card.connect();uid_hash=identify(card)
    if args.identify:print('Physical UID SHA-256: '+uid_hash);return
    if not args.job_id:raise RuntimeError('Job ID required')
    job_token=getpass.getpass('One-time TapLex job token: ')
    job_url=args.site.rstrip('/')+'/api/nfc/provisioning?jobId='+args.job_id
    plan=http(job_url,job_token)
    if plan['uidHash']!=uid_hash:raise RuntimeError('Wrong physical tag. No changes made')
    provider=os.environ.get('TAPLEX_SECURE_PROVIDER_URL','').rstrip('/')
    provider_token=os.environ.get('TAPLEX_PROVISIONER_TOKEN','') or getpass.getpass('Desktop provisioner token (hidden): ')
    if not provider or not provider_token:raise RuntimeError('Protected provisioning provider not configured')
    try:
        step=http(provider+'/provision/start',provider_token,{'plan':plan,'uidHash':uid_hash,'jobToken':job_token,'recover':args.recover})
        for _ in range(200):
            if step.get('done'):
                if not step.get('receipt') or not step.get('tapUrl'):raise RuntimeError('Missing read-back attestation')
                done=http(job_url,job_token,{'receipt':step['receipt'],'tapUrl':step['tapUrl']})
                print(done['message']);return
            command=step.get('apdu','')
            if not isinstance(command,str) or len(command)>522:raise RuntimeError('Invalid provider command')
            response=exchange(card,list(bytes.fromhex(command)))
            step=http(provider+'/provision/next',provider_token,{'sessionId':step['sessionId'],'step':step['step'],'responseHex':response.hex().upper()})
        raise RuntimeError('Provisioning did not finish')
    except Exception:
        # Never mark an uncertain write as rolled back, or automatically retry an APDU.
        raise RuntimeError('STOP. Keep this sticker separate. No command was retried. Follow the recovery guide; reuse the same unit, key reference and version with --recover') from None
    finally:card.disconnect()

if __name__=='__main__':
    try:main()
    except Exception as error:print('Provisioning unavailable: '+str(error),file=sys.stderr);sys.exit(1)
