import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
const workflow=fs.readFileSync(new URL('../.github/workflows/reusable-project-automation.yml',import.meta.url),'utf8');
function job(name){
  const start=workflow.indexOf('  '+name+':\n');
  assert.ok(start>=0);
  const tail=workflow.slice(start+name.length+4);
  const next=tail.search(/^  [a-z0-9-]+:\n/m);
  return next<0?tail:tail.slice(0,next);
}
test('compact validation opt-in and explicit skipped-dependency guard',()=>{
  assert.match(workflow,/compact_validation:[\s\S]*?type: boolean\n        default: false/);
  const validation=job('validate');
  assert.match(validation,/!inputs\.compact_validation/);
  for(const name of ['bootstrap-token','bootstrap-github-app-user','sync-token','sync-github-app-user']){
    const j=job(name);
    assert.match(j,/!inputs\.report_only/);
    assert.match(j,/needs\.validate\.result == 'success' \|\| \(inputs\.compact_validation && needs\.validate\.result == 'skipped'\)/);
    assert.ok(j.indexOf('Validate Project authentication inline')<j.indexOf('Checkout trusted default branch'));
    assert.match(j,/if: \$\{\{ inputs\.compact_validation \}\}/);
    assert.match(j,/HAS_PROJECT_TOKEN: \$\{\{ secrets\.project_token != '' \}\}/);
  }
  assert.doesNotMatch(job('report'),/HAS_PROJECT_TOKEN|Validate Project authentication inline/);
});
test('all four inline shell gates are identical and reject mixed/missing credentials',()=>{
  const snippets=['bootstrap-token','bootstrap-github-app-user','sync-token','sync-github-app-user'].map(name=>{
    const j=job(name);const match=j.match(/        run: \|\n((?:          [^\n]*\n)+)/);
    assert.ok(match);return match[1].replace(/^          /gm,'');
  });
  assert.equal(new Set(snippets).size,1);
  const cases=[
    ['token','true','',0],
    ['token','false','',1],
    ['token','true','https://synthetic.invalid',1],
    ['broker-user','false','https://synthetic.invalid',0],
    ['github-app-user','false','https://synthetic.invalid',0],
    ['broker-user','true','https://synthetic.invalid',1],
    ['github-app-user','false','',1],
    ['unknown','false','',1],
    ['token','invalid','',1],
    ['broker-user','invalid','https://synthetic.invalid',1]
  ];
  for(const [AUTHENTICATION,HAS_PROJECT_TOKEN,BROKER_URL,expected] of cases){
    const result=spawnSync('bash',['-c',snippets[0]],{env:{...process.env,AUTHENTICATION,HAS_PROJECT_TOKEN,BROKER_URL},encoding:'utf8',timeout:5000});
    assert.equal(result.status,expected,AUTHENTICATION+' '+HAS_PROJECT_TOKEN);
  }
});
test('serialized bootstrap and item-scoped sync remain independent of opt-in',()=>{
  for(const name of ['bootstrap-token','bootstrap-github-app-user'])assert.match(job(name),/group: project-bootstrap-/);
  for(const [name,dependency] of [['sync-token','bootstrap-token'],['sync-github-app-user','bootstrap-github-app-user']]){
    assert.ok(job(name).includes("needs."+dependency+".result == 'cancelled'"));
    assert.ok(job(name).includes("needs."+dependency+".result == 'success'"));
  }
  assert.match(workflow,/group: project-automation-/);
});
