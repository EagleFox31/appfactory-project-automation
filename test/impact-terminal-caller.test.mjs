import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { verifyTerminalOutcomes } from "../src/impact/terminal-proof.mjs";

const candidates = JSON.parse(readFileSync("examples/impact-terminal-consumers.json","utf8"));
const workflow = readFileSync(".github/workflows/reusable-impact-terminal.yml","utf8");
test("reusable terminal checks trusted immutable runtime and consumes structured inputs",()=>{
  assert.match(workflow,/workflow_call:/);
  assert.match(workflow,/permissions:\n  contents: read/);
  assert.match(workflow,/persist-credentials: false/);
  assert.match(workflow,/ref: 73d95844bbbf0cbea10abc3ea614f5886c5eb00f/);
  assert.match(workflow,/git -C \.appfactory-terminal rev-parse HEAD/);
  assert.ok(workflow.includes("NEEDS: $"+ "{{ inputs.needs_json }}"));
  assert.ok(workflow.includes("TERMINAL_POLICY: $"+ "{{ inputs.policy_json }}"));
  assert.match(workflow,/node \.appfactory-terminal\/scripts\/impact\/verify-terminal\.mjs/);
  assert.ok(!workflow.includes("pull_request_target"));
});
test("inactive candidate mappings reconcile every subset of each observed gate inventory",()=>{
  assert.equal(candidates.consumers.length,3);
  for(const c of candidates.consumers){
    const p=c.policy,gates=Object.keys(p.gateJobs);
    assert.equal(c.activation,"none");
    assert.match(c.workflowBlob,/^[a-f0-9]{40}$/);
    assert.match(c.configBlob,/^[a-f0-9]{40}$/);
    assert.deepEqual(new Set(c.directNeeds),new Set([p.impactJob,...Object.values(p.gateJobs).flat(),...p.alwaysJobs]));
    for(let i=0;i<2**gates.length;i++){
      const selected=gates.filter((_,k)=>i&(1<<k));
      const required=new Set(selected.flatMap(g=>p.gateJobs[g]));
      const needs={impact:{result:"success",outputs:{gates:JSON.stringify(selected)}},...Object.fromEntries(c.directNeeds.filter(j=>j!=="impact").map(j=>[j,{result:required.has(j)?"success":"skipped"}]))};
      assert.equal(verifyTerminalOutcomes(needs,p).valid,true,c.repository);
      for(const j of required){
        const bad={...needs,[j]:{result:"skipped"}};
        assert.equal(verifyTerminalOutcomes(bad,p).valid,false,c.repository+" "+j);
      }
    }
  }
});
