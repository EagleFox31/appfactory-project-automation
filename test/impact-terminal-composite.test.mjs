import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const action = readFileSync("actions/impact-terminal/action.yml","utf8");
test("composite terminal preserves the caller job and requires no checkout or additional permissions",()=>{
  assert.match(action,/using: composite/);
  assert.match(action,/shell: bash/);
  assert.ok(action.includes("NEEDS: $"+ "{{ inputs.needs_json }}"));
  assert.ok(action.includes("TERMINAL_POLICY: $"+ "{{ inputs.policy_json }}"));
  assert.ok(!action.includes("actions/checkout"));
  assert.ok(!action.includes("permissions:"));
  assert.ok(!action.includes("runs-on:"));
});
test("actual composite shell reconciles direct and always-required gates",()=>{
  const shell=action.split("      run: |\n")[1].trimEnd().replace(/^        /gm,"");
  const policy={impactJob:"impact",gateJobs:{python:["python"],frontend:["frontend"]},alwaysJobs:["iac","production-deploy","seo"]};
  const needs={impact:{result:"success",outputs:{gates:'["python"]'}},python:{result:"success"},frontend:{result:"skipped"},iac:{result:"success"},"production-deploy":{result:"success"},seo:{result:"success"}};
  const run=n=>spawnSync("bash",["-c",shell],{encoding:"utf8",env:{...process.env,GITHUB_ACTION_PATH:resolve("actions/impact-terminal"),NEEDS:JSON.stringify(n),TERMINAL_POLICY:JSON.stringify(policy)}});
  assert.equal(run(needs).status,0);
  for(const job of ["python","iac","production-deploy","seo"]) assert.equal(run({...needs,[job]:{result:"skipped"}}).status,1);
});
