import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createBootstrapReader,decodeBootstrapArchive} from '../src/github/bootstrap-reader.mjs';
const hash=(x,a='sha256')=>createHash(a).update(x).digest('hex');
const response=(x,headers={})=>new Response(JSON.stringify(x),{status:200,headers});
test('read-only API, exact ref and verified file bytes',async()=>{
  const bytes=Buffer.from('{"version":1}');
  const sha=hash(Buffer.concat([Buffer.from('blob '+bytes.length+'\0'),bytes]),'sha1');
  let calls=0;
  const reader=createBootstrapReader({repository:'example/repo',token:'synthetic',fetchImpl:async(url,init)=>{
    calls++;assert.equal(url.origin,'https://api.github.com');assert.equal(init.method,'GET');assert.equal(init.redirect,'manual');
    assert.equal(init.headers.Authorization,'Bearer synthetic');
    assert.equal(url.searchParams.get('ref'),'a'.repeat(40));
    return response({type:'file',path:'.github/project-config.json',sha,size:bytes.length,encoding:'base64',content:bytes.toString('base64')});
  }});
  assert.deepEqual(await reader.file('.github/project-config.json','a'.repeat(40)),{blobSha:sha,digest:hash(bytes)});
  await assert.rejects(reader.file('../bad','a'.repeat(40)));
  await assert.rejects(reader.file('.github/project-config.json','main'));
  assert.equal(calls,1);
});
test('incomplete page and HTTP failure are refused',async()=>{
  for(const fake of [()=>response({total_count:1,workflow_runs:[]},{link:'<https://api.github.com/example>; rel="next"'}),()=>new Response('blocked',{status:403})]){
    const r=createBootstrapReader({repository:'example/repo',token:'synthetic',fetchImpl:async()=>fake()});
    await assert.rejects(r.runs(1,'main','2026-12-01T00:00:00Z'));
  }
});
test('artifact redirect never receives GitHub credential',async()=>{
  let calls=0;
  const r=createBootstrapReader({repository:'example/repo',token:'synthetic',fetchImpl:async(url,init)=>{
    calls++;
    if(calls===1)return new Response(null,{status:302,headers:{location:'https://synthetic.blob.core.windows.net/receipt'}});
    assert.equal(init.headers,undefined);assert.equal(init.redirect,'error');
    return new Response(new Uint8Array(65537));
  }});
  await assert.rejects(r.receiptArchive(1,'sha256:'+'a'.repeat(64)),/too large/);
  assert.equal(calls,2);
});
test('unapproved download host refused before second call',async()=>{
  let calls=0;
  const r=createBootstrapReader({repository:'example/repo',token:'synthetic',fetchImpl:async()=>{
    calls++;return new Response(null,{status:302,headers:{location:'https://example.invalid/receipt'}});
  }});
  await assert.rejects(r.receiptArchive(1,'sha256:'+'a'.repeat(64)),/unapproved/);
  assert.equal(calls,1);
});
async function archive(raw,extra=false){
  const dir=await mkdtemp(join(tmpdir(),'bootstrap-fixture-'));
  try{
    await writeFile(join(dir,'bootstrap-receipt.json'),raw);
    if(extra)await writeFile(join(dir,'extra.json'),'{}');
    execFileSync('zip',['-q','receipt.zip','bootstrap-receipt.json',...(extra?['extra.json']:[])],{cwd:dir,timeout:5000});
    return await readFile(join(dir,'receipt.zip'));
  }finally{await rm(dir,{recursive:true,force:true});}
}
test('real ZIP receipt: digest, single entry, canonical JSON',async()=>{
  const good=await archive('{"version":1}');
  assert.deepEqual(await decodeBootstrapArchive(good,'sha256:'+hash(good)),{receipt:{version:1},digest:hash(good),entries:['bootstrap-receipt.json']});
  await assert.rejects(decodeBootstrapArchive(good,'sha256:'+'0'.repeat(64)),/integrity/);
  for(const [raw,extra] of [['{"version":1,"version":2}',false],['{"version":1}',true],['{"version":'+('1'.repeat(20000))+'}',false]]){
    const bad=await archive(raw,extra);await assert.rejects(decodeBootstrapArchive(bad,'sha256:'+hash(bad)));
  }
});

test('dispatch history is not filtered by creation time',async()=>{
  const reader=createBootstrapReader({repository:'example/repo',token:'synthetic',fetchImpl:async(url)=>{
    assert.equal(url.searchParams.get('event'),'workflow_dispatch');
    assert.equal(url.searchParams.get('branch'),'main');
    assert.equal(url.searchParams.get('per_page'),'100');
    assert.equal(url.searchParams.has('created'),false);
    return response({total_count:0,workflow_runs:[]});
  }});
  await reader.runs(1,'main');
});
