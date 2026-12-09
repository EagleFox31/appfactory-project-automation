import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=name=>fs.readFileSync(new URL('../.github/workflows/'+name,import.meta.url),'utf8');
const source=read('reusable-project-automation-fast-path.yml');
const fixture=read('reusable-project-routing-fixture.yml');
const caller=read('finops-scheduler-qualification.yml');
const names=['report','validate','fast-token','bootstrap-token','sync-token','fast-github-app-user','bootstrap-github-app-user','sync-github-app-user'];
function job(text,name){
  const start=text.indexOf('  '+name+':\n');assert.ok(start>=0);
  const tail=text.slice(start+name.length+4),end=tail.search(/^  [a-z0-9-]+:\n/m);
  return end<0?tail:tail.slice(0,end);
}
test('scheduler fixture preserves exact production routing conditions and dependencies',()=>{
  for(const name of names){
    const original=job(source,name),copy=job(fixture,name);
    const guard=original.match(/^    if: (.*)$/m)[1].replaceAll('github.event_name','inputs.event_name').replaceAll('github.event.action','inputs.event_action');
    assert.equal(copy.match(/^    if: (.*)$/m)[1],guard,name);
    const dependencies=b=>b.match(/^    needs:.*(?:\n      - [a-z-]+)*/m)?.[0]??'';
    assert.equal(dependencies(copy),dependencies(original),name);
    if(name.startsWith('fast-'))assert.match(copy,/result: \$\{\{ steps\.fast\.outputs\.fast-path-result \}\}/);
  }
});
test('qualification workflows are synthetic and unprivileged',()=>{
  assert.match(caller,/permissions: \{\}/);
  assert.match(fixture,/permissions: \{\}/);
  assert.doesNotMatch(caller+fixture,/pull_request_target|secrets: inherit|id-token: write|contents: write|actions: write|secrets\.|https:\/\//);
  assert.equal((caller.match(/uses: \.\/\.github\/workflows\/reusable-project-routing-fixture\.yml/g)||[]).length,6);
  assert.match(fixture,/ROUTING_PASS/);
});
