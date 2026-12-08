import {createHash} from 'node:crypto';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const exec=promisify(execFile);
const digest=(bytes,algorithm='sha256')=>createHash(algorithm).update(bytes).digest('hex');
const isSha=value=>typeof value==='string' && /^[a-f0-9]{40}$/.test(value);
const positive=value=>Number.isSafeInteger(value)&&value>0;
const safePath=value=>typeof value==='string' && value.length<=256 && value.split('/').every(p=>/^[a-zA-Z0-9_.-]+$/.test(p)&&p!=='.'&&p!=='..');
const sha256=value=>typeof value==='string'&&/^sha256:[a-f0-9]{64}$/.test(value);
const archiveHost=hostname=>hostname.endsWith('.blob.core.windows.net')||hostname.endsWith('.actions.githubusercontent.com')||hostname==='actions.githubusercontent.com';

async function readBounded(response,limit){
  const length=response.headers.get('content-length');
  if(length!==null&&(!/^\d+$/.test(length)||Number(length)>limit))throw Error('response too large');
  if(!response.body)throw Error('missing response body');
  const reader=response.body.getReader();
  const chunks=[];let total=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      total+=value.byteLength;
      if(total>limit)throw Error('response too large');
      chunks.push(Buffer.from(value));
    }
  }finally{await reader.cancel().catch(()=>{});}
  return Buffer.concat(chunks,total);
}

export async function decodeBootstrapArchive(bytes,expectedDigest){
  if(!Buffer.isBuffer(bytes)||bytes.length===0||bytes.length>65536||!sha256(expectedDigest)||'sha256:'+digest(bytes)!==expectedDigest)throw Error('archive integrity mismatch');
  const directory=await mkdtemp(join(tmpdir(),'appfactory-bootstrap-proof-'));
  try{
    const archive=join(directory,'receipt.zip');
    await writeFile(archive,bytes,{flag:'wx',mode:0o600});
    // Reuse the runner's existing unzip tool; never extract to the filesystem.
    // Accept a single literal member only. Bound output and subprocess time.
    const options={encoding:'buffer',maxBuffer:16384,timeout:5000,env:{PATH:process.env.PATH||'/usr/bin:/bin',LC_ALL:'C'}};
    const listing=await exec('unzip',['-Z1',archive],options);
    if(!listing.stdout.equals(Buffer.from('bootstrap-receipt.json\n'))||listing.stderr.length)throw Error('unexpected archive entries');
    const data=await exec('unzip',['-p',archive,'bootstrap-receipt.json'],options);
    if(data.stderr.length||!data.stdout.length||data.stdout.length>16384)throw Error('invalid receipt archive');
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(data.stdout);
    const receipt=JSON.parse(raw);
    // Producer must write JSON.stringify(receipt), optionally followed by LF.
    // This rejects duplicate keys, alternate escapes and noncanonical JSON.
    if(!receipt||typeof receipt!=='object'||Array.isArray(receipt)||![JSON.stringify(receipt),JSON.stringify(receipt)+'\n'].includes(raw))throw Error('noncanonical receipt JSON');
    return {receipt,digest:digest(bytes),entries:['bootstrap-receipt.json']};
  }finally{await rm(directory,{recursive:true,force:true});}
}

export function createBootstrapReader({repository,token,fetchImpl=globalThis.fetch}={}){
  if(typeof repository!=='string'||!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repository)||!safePath(repository)||typeof token!=='string'||!token.trim()||typeof fetchImpl!=='function')throw Error('invalid GitHub reader configuration');
  const base='https://api.github.com/repos/'+repository.split('/').map(encodeURIComponent).join('/');
  const headers={Authorization:'Bearer '+token.trim(),Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'AppFactory-Bootstrap-Receipt'};
  async function request(path,query={},archive=false){
    const url=new URL(base+path);
    for(const [key,value] of Object.entries(query))url.searchParams.set(key,String(value));
    const res=await fetchImpl(url,{method:'GET',headers,redirect:'manual',signal:AbortSignal.timeout(10000)});
    if(archive){
      if(res.status!==302)throw Error('artifact redirect unavailable');
      const target=new URL(res.headers.get('location')||'');
      if(target.protocol!=='https:'||target.username||target.password||target.port||!archiveHost(target.hostname))throw Error('unapproved artifact host');
      // Never send GitHub credentials or follow a second redirect.
      const download=await fetchImpl(target,{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000)});
      if(!download.ok)throw Error('artifact download unavailable');
      return readBounded(download,65536);
    }
    if(!res.ok||res.status!==200)throw Error('GitHub metadata unavailable');
    // A next page means the collector does not have a complete snapshot.
    if(/rel\s*=\s*"?next"?/i.test(res.headers.get('link')||''))throw Error('pagination requires fallback');
    const data=await readBounded(res,4*1024*1024);
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data));
  }
  const checkId=id=>{if(!positive(id))throw Error('invalid numeric identity');return id;};
  return Object.freeze({
    repository:()=>request(''),
    branch:name=>{if(typeof name!=='string'||!name||name.length>200)throw Error('invalid branch');return request('/branches/'+encodeURIComponent(name));},
    file:async(path,revision)=>{
      if(!safePath(path)||!isSha(revision))throw Error('invalid immutable file scope');
      const f=await request('/contents/'+path.split('/').map(encodeURIComponent).join('/'),{ref:revision});
      if(f?.type!=='file'||f.path!==path||f.encoding!=='base64'||!isSha(f.sha)||typeof f.content!=='string'||!Number.isSafeInteger(f.size)||f.size<0||f.size>65536)throw Error('file metadata unavailable');
      const encoded=f.content.replace(/\r?\n/g,'');
      if(!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded))throw Error('invalid base64');
      const bytes=Buffer.from(encoded,'base64');
      if(bytes.length!==f.size||bytes.toString('base64')!==encoded||digest(Buffer.concat([Buffer.from('blob '+bytes.length+'\0'),bytes]),'sha1')!==f.sha)throw Error('file blob mismatch');
      return {blobSha:f.sha,digest:digest(bytes)};
    },
    workflow:path=>{if(!/^\.github\/workflows\/[a-zA-Z0-9_.-]+\.ya?ml$/.test(path??''))throw Error('invalid workflow');return request('/actions/workflows/'+encodeURIComponent(path.split('/').at(-1)));},
    runs:(id,branch,since)=>request('/actions/workflows/'+checkId(id)+'/runs',{branch,event:'workflow_dispatch',created:'>='+since,per_page:100}),
    run:id=>request('/actions/runs/'+checkId(id)),
    jobs:(id,attempt)=>request('/actions/runs/'+checkId(id)+'/attempts/'+checkId(attempt)+'/jobs',{per_page:100}),
    artifacts:id=>request('/actions/runs/'+checkId(id)+'/artifacts',{per_page:100}),
    receiptArchive:async(id,expected)=>{if(!sha256(expected))throw Error('invalid artifact digest');return decodeBootstrapArchive(await request('/actions/artifacts/'+checkId(id)+'/zip',{},true),expected);}
  });
}
