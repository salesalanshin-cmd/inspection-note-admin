import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

const prefix='incoming-v1.';
const key=(secret,direction)=>createHmac('sha256',secret).update('dkmetal/incoming/v1/'+direction).digest();

export function sealQuery(request,secret,nonce) {
  const iv=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key(secret,'request'),iv);
  cipher.setAAD(Buffer.from(nonce));
  const content=Buffer.concat([cipher.update(JSON.stringify(request),'utf8'),cipher.final()]);
  return prefix+Buffer.concat([iv,cipher.getAuthTag(),content]).toString('base64');
}

export function openResult(payload,secret,nonce) {
  if(!payload.startsWith(prefix))throw Error('수입검사 응답을 확인할 수 없습니다.');
  const packet=Buffer.from(payload.slice(prefix.length),'base64');
  const reader=createDecipheriv('aes-256-gcm',key(secret,'response'),packet.subarray(0,12));
  reader.setAAD(Buffer.from(nonce));
  reader.setAuthTag(packet.subarray(12,28));
  return JSON.parse(Buffer.concat([reader.update(packet.subarray(28)),reader.final()]).toString('utf8'));
}
