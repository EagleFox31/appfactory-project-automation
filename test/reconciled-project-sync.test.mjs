import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const runtime=fs.readFileSync(new URL('../src/index.mjs',import.meta.url),'utf8');
test('explicit issue synchronization on workflow_run is scoped to the supplied issue',()=>{
 assert.match(runtime,/const explicitIssueSync = Boolean\(manualIssueNumber\) && \['workflow_dispatch','workflow_run'\]\.includes\(eventName\)/);
 assert.match(runtime,/if \(explicitIssueSync\) \{\s*return \[await loadIssue\(manualIssueNumber\)\]/);
 assert.match(runtime,/if \(explicitIssueSync\) \{\s*await handleManualIssue\(project, \{ reconcileSchema: false \}\)/);
 assert.match(runtime,/if \(explicitIssueSync\) \{\s*await handleManualIssue\(project\)/);
 assert.match(runtime,/issue\.state === 'CLOSED'\s*\? config\.statusTransitions\.issueClosed/);
});
