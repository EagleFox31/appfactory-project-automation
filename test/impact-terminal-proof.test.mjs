import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { verifyTerminalOutcomes } from "../src/impact/terminal-proof.mjs";

const ok = result => ({result});
const input = (policy, selected, overrides = {}) => {
  const jobs = [...new Set([...Object.values(policy.gateJobs).flat(), ...policy.alwaysJobs])];
  const required = new Set([...policy.alwaysJobs, ...selected.flatMap(g => policy.gateJobs[g] ?? [])]);
  return {
    [policy.impactJob]: {result:"success", outputs:{gates:JSON.stringify(selected)}},
    ...Object.fromEntries(jobs.map(j => [j, ok(required.has(j) ? "success" : "skipped")])),
    ...overrides
  };
};
const families = [
  ["desktop / Rust", {impactJob:"impact", gateJobs:{frontend:["frontend"],rust:["rust"],bench:["bench"]},alwaysJobs:[]},["rust","bench"]],
  ["mobile aliases", {impactJob:"impact",gateJobs:{"android-ci":["verify"],"visual-regression":["visual"]},alwaysJobs:["policy"]},["android-ci"]],
  ["web and mobile", {impactJob:"impact",gateJobs:{web:["web"],"visual-qa":["visual"],"mobile-android":["android"],"mobile-ios":["ios"],contracts:["contracts"],api:["api"]},alwaysJobs:[]},["web","visual-qa"]],
  ["full-stack shared gates", {impactJob:"impact",gateJobs:{backend:["backend","security"],sast:["security"],frontend:["frontend"],e2e:["e2e"]},alwaysJobs:["tracked-files"]},["backend","sast","e2e"]],
  ["infrastructure", {impactJob:"impact",gateJobs:{verify:["verify"],"container-build":["container"],migrations:["migrate"],"terraform-checks":["iac"]},alwaysJobs:["policy"]},["migrations","terraform-checks"]]
];
for (const [family, policy, selected] of families) {
  test("terminal family: " + family + " preserves selected and always-required jobs", () => {
    const required = [...new Set([...policy.alwaysJobs,...selected.flatMap(g=>policy.gateJobs[g])])];
    assert.equal(verifyTerminalOutcomes(input(policy,selected),policy).valid,true);
    assert.deepEqual(new Set(verifyTerminalOutcomes(input(policy,selected),policy).required),new Set(required));
    assert.equal(verifyTerminalOutcomes(input(policy,[]),policy).valid,true);
    assert.equal(verifyTerminalOutcomes(input(policy,Object.keys(policy.gateJobs)),policy).valid,true);
    for(const job of required) {
      for(const result of ["skipped","failure","cancelled","unknown",undefined]) {
        assert.equal(verifyTerminalOutcomes(input(policy,selected,{[job]:ok(result)}),policy).valid,false);
      }
    }
    const extra = Object.values(policy.gateJobs).flat().find(j=>!required.includes(j));
    if(extra) {
      assert.equal(verifyTerminalOutcomes(input(policy,selected,{[extra]:ok("success")}),policy).valid,true);
      assert.equal(verifyTerminalOutcomes(input(policy,selected,{[extra]:ok("failure")}),policy).valid,false);
    }
  });
}
const policy = families[0][1];
test("terminal rejects malformed gate output, unknown gates and failed impact", () => {
  for(const gates of [undefined,[],null,"not json","{}","null",'["rust","rust"]','["missing"]','["__proto__"]','[1]']) {
    assert.equal(verifyTerminalOutcomes(input(policy,[],{impact:{result:"success",outputs:{gates}}}),policy).valid,false);
  }
  for(const result of ["failure","skipped","cancelled"]) assert.equal(verifyTerminalOutcomes(input(policy,[],{impact:ok(result)}),policy).valid,false);
});
test("terminal rejects incomplete inventory and invalid policy", () => {
  const needs=input(policy,["rust"]);
  const missing={...needs};delete missing.rust;
  assert.equal(verifyTerminalOutcomes(missing,policy).valid,false);
  assert.equal(verifyTerminalOutcomes({...needs,extra:ok("success")},policy).valid,false);
  for(const p of [{...policy,alwaysJobs:["impact"]},{...policy,alwaysJobs:["rust","rust"]},{...policy,gateJobs:{}},{...policy,gateJobs:{rust:[]}},{...policy,gateJobs:{rust:["impact"]}}]) assert.equal(verifyTerminalOutcomes(needs,p).valid,false);
});
test("terminal CLI exits nonzero for selected skipped or malformed input",()=>{
  const run = (needs,p) => spawnSync(process.execPath,["scripts/impact/verify-terminal.mjs"],{env:{...process.env,NEEDS:JSON.stringify(needs),TERMINAL_POLICY:JSON.stringify(p)},encoding:"utf8"});
  assert.equal(run(input(policy,["rust"]),policy).status,0);
  assert.equal(run(input(policy,["rust"],{rust:ok("skipped")}),policy).status,1);
  assert.equal(run(null,policy).status,1);
});
