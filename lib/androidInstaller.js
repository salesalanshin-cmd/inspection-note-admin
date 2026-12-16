import { createHash } from 'node:crypto';

// The company bucket has a per-object size cap. Verify each part before streaming one signed APK.
const parts=[
  {
    "size": 41943040,
    "hash": "7e2ddedcb08fbdd3baa62c4e52a2d8c72a99037359eee55f5f4521e11d378c61"
  },
  {
    "size": 41943040,
    "hash": "c62551051acbcdaee965e96a07a8fc4e5fbca84c2bc358e9073f164a15d1d91e"
  },
  {
    "size": 34843576,
    "hash": "7497f1c1478ce52acd35b72c486f70fcc9e363185d8fff7576bbb9468f6d027e"
  }
];
const length=parts.reduce((sum,part)=>sum+part.size,0);
const filename='inspection-note-1.0.1-23.apk';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const inviteDigest='f87887c9a7d32d35c0437b6fff35f50210ece4d7d8309b0a4b1abdc64e45a3f2';

export function installerResponse(request,key,company,storage){
  const headers=new Headers({
    'Cache-Control':'private, no-store',
    'X-Robots-Tag':'noindex, nofollow, noarchive',
    'X-Content-Type-Options':'nosniff',
    'Referrer-Policy':'no-referrer'
  });
  // The share key is never used to construct an object path. Only its hash is in source control.
  if(company!=='dkmetal'||typeof key!=='string'||!/^[\w-]{43}\.apk$/.test(key)||
    digest(key.slice(0,-4))!==inviteDigest)return new Response(null,{status:404,headers});
  let start=0,end=length-1;
  const range=request.headers.get('range');
  if(range){
    const match=/^bytes=(\d*)-(\d*)$/.exec(range);
    if(match?.[1]){
      start=Number(match[1]);
      if(match[2])end=Math.min(end,Number(match[2]));
    }else if(match?.[2])start=Math.max(0,length-Number(match[2]));
    else start=length;
    if(start>end){
      headers.set('Content-Range','bytes */'+length);
      return new Response(null,{status:416,headers});
    }
    headers.set('Content-Range','bytes '+start+'-'+end+'/'+length);
  }
  headers.set('Content-Type','application/vnd.android.package-archive');
  headers.set('Content-Disposition','attachment; filename="'+filename+'"');
  headers.set('Content-Length',String(end-start+1));
  headers.set('Accept-Ranges','bytes');
  let i=0,offset=0;
  const stream=request.method==='HEAD'?null:new ReadableStream({
    async pull(controller){
      while(i<parts.length){
        const index=i++,part=parts[index],position=offset;
        offset+=part.size;
        if(position>end)break;
        if(offset<=start)continue;
        const {data,error}=await storage().from('inspection-installers')
          .download('dkmetal/'+filename+'.part'+index,{}, {signal:AbortSignal.timeout(30000)});
        if(error||data?.size!==part.size)throw Error('INSTALLER_UNAVAILABLE');
        const bytes=new Uint8Array(await data.arrayBuffer());
        if(digest(bytes)!==part.hash)throw Error('INSTALLER_INTEGRITY');
        for(let p=Math.max(0,start-position);p<part.size&&position+p<=end;p+=65536){
          controller.enqueue(bytes.subarray(p,Math.min(end-position+1,p+65536)));
        }
        if(offset>end)controller.close();
        return;
      }
      controller.close();
    }
  });
  return new Response(stream,{status:range?206:200,headers});
}
