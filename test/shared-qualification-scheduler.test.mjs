import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=n=>fs.readFileSync(new URL('../.github/workflows/'+n,import.meta.url),'utf8');
test('shared qualification fixture uses the reviewed ownership and nested host predicates',()=>{
 const f=read('reusable-shared-qualification-fixture.yml'), h=read('reusable-shared-host-fixture.yml'), c=read('finops-shared-scheduler.yml');
 assert.ok(f.includes("inputs.dt01 && (!inputs.st06 || inputs.reduced_linux)"));
 assert.ok(f.includes("inputs.reduced_linux && '[\"ubuntu-latest\"]' || '[\"ubuntu-latest\",\"windows-latest\"]'"));
 assert.ok(f.includes("inputs.st06 && '[\"windows-latest\"]' || '[\"ubuntu-latest\",\"windows-latest\"]'"));
 assert.ok(f.includes('needs: [security-evidence, qualification, sql-tests]'));
 assert.ok(f.includes('host_drift_in_qualification: $\{\{ !inputs.reduced_linux }}'.replaceAll('\\','')));
 assert.ok(h.includes('inputs.host_drift_in_qualification != true'));
 assert.equal((c.match(/uses: \.\/\.github\/workflows\/reusable-shared-qualification-fixture\.yml/g)||[]).length,6);
 for(const s of [f,h,c]){
   assert.match(s,/permissions: \{\}/);
   assert.doesNotMatch(s,/secrets:|id-token: write|contents: write|issues: write|pull_request_target|https:\/\//);
   for(const runner of s.match(/^    runs-on:.*$/gm)||[])assert.equal(runner.trim(),'runs-on: ubuntu-latest');
 }
});
