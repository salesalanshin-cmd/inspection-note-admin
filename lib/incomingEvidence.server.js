import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';

const guid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const prefix='supabase://';
const lifetime=2*60*60*1000;
const maxBytes=20*1024*1024;
function key() {
  if(!process.env.SESSION_SECRET) throw Error('session unavailable');
  return createHmac('sha256',process.env.SESSION_SECRET).update('dkmetal/incoming-evidence/v1').digest();
}

// Only the signed MES response can introduce a location. No generic storage reads.
function descriptor(row,p) {
  if(!guid.test(row.id)||!guid.test(p.id)||!Number.isInteger(p.slot)||p.slot<1||p.slot>7||
     !/^[0-9a-f]{64}$/.test(p.sha256)) throw Error('invalid photo metadata');
  const source={doc:row.id,id:p.id,slot:p.slot,hash:p.sha256};
  if (p.locator!=null) {
    if(!p.locator.startsWith(prefix))throw Error('invalid photo store');
    const [bucket,folder,...rest]=p.locator.slice(prefix.length).split('/');
    const tail=row.id.toLowerCase()+'/'+p.slot+'/'+p.id.toLowerCase()+'.jpg';
    if(!/^[a-zA-Z0-9_-]{1,100}$/.test(bucket)||!/^[a-zA-Z0-9_-]{1,100}$/.test(folder)||
       rest.join('/')!==tail)throw Error('invalid photo location');
    source.bucket=bucket;
    source.path=folder+'/'+tail;
  }
  return source;
}

// Short-lived, opaque references keep private storage paths off the client.
// A valid admin session and the correct company are still checked for every request.
function seal(source,secret,now) {
  const iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',secret,iv);
  const body=cipher.update(JSON.stringify({...source,expiry:now+lifetime}),'utf8');
  return Buffer.concat([iv,body,cipher.final(),cipher.getAuthTag()]).toString('base64url');
}
export function openRef(ref,now=Date.now()) {
  if(typeof ref!=='string'||!/^[a-zA-Z0-9_-]{64,1024}$/.test(ref))return null;
  try {
    const data=Buffer.from(ref,'base64url');
    const reader=createDecipheriv('aes-256-gcm',key(),data.subarray(0,12));
    reader.setAuthTag(data.subarray(-16));
    const value=JSON.parse(Buffer.concat([reader.update(data.subarray(12,-16)),reader.final()]).toString('utf8'));
    return value.expiry>now ? value : null;
  } catch {return null;}
}

export function publicRegister(result,now=Date.now()) {
  if(!Array.isArray(result?.rows)||!Number.isInteger(result.total)||result.total<result.rows.length)throw Error('invalid list');
  const secret=key();
  return {total:result.total,offset:result.offset,rows:result.rows.map(row=>{
    const {id,kind,date,receiptId,lot,supplierLot,itemCode,itemName,supplier,worker,quantity,unit,status,judgment}=row;
    const photos=row.photos.map(p=>{
      const {id,slot,worker,at,evidenceKind}=p;
      let ref=null;
      try { ref=seal(descriptor(row,p),secret,now); } catch { /* one damaged row must not hide other receipts */ }
      return {id,slot,worker,at,evidenceKind,ref};
    });
    return {id,kind,date,receiptId,lot,supplierLot,itemCode,itemName,supplier,worker,quantity,unit,status,judgment,photos};
  })};
}

export async function readOriginal(source,client,mes) {
  let bytes;
  if(source.bucket) {
    const {data,error}=await client().storage.from(source.bucket).download(source.path);
    if(error||!data||data.size>maxBytes)throw Error('photo unavailable');
    bytes=Buffer.from(await data.arrayBuffer());
  } else {
    const legacy=await mes({action:'incomingLegacy',requestId:source.doc,resultId:source.id,offset:source.slot});
    bytes=Buffer.from(legacy.image,'base64');
  }
  if(bytes.length>maxBytes||bytes[0]!==255||bytes[1]!==216||
     createHash('sha256').update(bytes).digest('hex')!==source.hash)throw Error('photo mismatch');
  return bytes;
}

export function photoStream(bytes) {
  let at=0;
  return new ReadableStream({
    pull(controller) {
      if(at>=bytes.length){controller.close();return;}
      const end=Math.min(bytes.length,at+64*1024);
      controller.enqueue(new Uint8Array(bytes.buffer,bytes.byteOffset+at,end-at));
      at=end;
    },
  });
}
