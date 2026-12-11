/** Type 4 NDEF file: NLEN + short URI record; offsets calculated in file bytes. */
export function secureNdef(resolverUrl) {
  const url=new URL(resolverUrl);
  if(url.protocol!=='https:'||url.hostname!=='taplex.co'||!/^\/t\/[A-Za-z0-9_-]{32}$/.test(url.pathname)||url.search||url.hash)throw new Error('Invalid permanent resolver');
  const uri=`${url.host}${url.pathname}?e=${'0'.repeat(32)}&c=${'0'.repeat(16)}`;
  const payload=Buffer.concat([Buffer.from([4]),Buffer.from(uri,'ascii')]);
  const record=Buffer.concat([Buffer.from([0xD1,1,payload.length,0x55]),payload]);
  const file=Buffer.concat([Buffer.from([record.length>>>8,record.length&255]),record]);
  if(file.length>256||payload.length>255)throw new Error('NDEF file too large');
  const piccOffset=file.indexOf(Buffer.from('?e='))+3, macOffset=file.indexOf(Buffer.from('&c='))+3;
  return {url:`https://${uri}`,ndefHex:file.toString('hex').toUpperCase(),piccOffset,macOffset,macInputOffset:macOffset,
    profile:'ENCRYPTED_PICC_EMPTY_MAC',fileNumber:2,sdmOptions:'C1',sdmAccessRights:'F121',metaKeyNumber:2,readKeyNumber:1};
}
