import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import test from "node:test";
const path=".github/workflows/reusable-roadmap-refresh.yml";
const wf=readFileSync(path,"utf8");
test("event refresh workflow has narrow identity and no caller-controlled endpoint",()=>{
  assert.match(wf,/workflow_call:/);
  assert.match(wf,/id-token: write/);
  assert.match(wf,/refs\/heads\/main/);
  assert.match(wf,/appfactory-roadmap-refresh/);
  assert.match(wf,/https:\/\/trigenys-studio-api\.lawrynnjennifer\.workers\.dev\/internal\/roadmaps\/refresh/);
  assert.match(wf,/409\|503\|000\)/);
  assert.doesNotMatch(wf,/secrets\.|uses:|inputs\.|--location|--verbose|set -x/);
  const script=wf.split("        run: |\n")[1].split("\n").map(line=>line.slice(10)).join("\n");
  execFileSync("bash",["-n"],{input:script});
});
