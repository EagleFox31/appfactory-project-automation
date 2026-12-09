import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

const workflow = readFileSync(".github/workflows/reusable-compact-research-qualification.yml", "utf8");
const scripts = [...workflow.matchAll(/node --input-type=module <<'JS'\n([\s\S]*?)\n          JS/g)].map(m => m[1].replace(/^ {10}/gm, ""));
assert.equal(scripts.length, 2);

test("compact research workflow is disabled by default and pins the tested runtimes", () => {
  assert.match(workflow, /enable_research_omission:\n        type: boolean\n        default: false/);
  assert.match(workflow, /permissions:\n  contents: read/);
  assert.match(workflow, /fetch-depth: 0/);
  assert.match(workflow, /--verify-checkout true/);
  assert.match(workflow, /710c86ba90c1fbf3d63a5abd11c5d573a2ec6ce7/);
  assert.match(workflow, /2b4e14000a42c0c17071e79535cda8b7bacbecdb/);
  assert.ok(!workflow.includes("pull_request_target"));
});

test("compact eligibility executes the actual workflow script against a real Git checkout", () => {
  const dir = mkdtempSync(join(tmpdir(), "compact-impact-"));
  try {
    const git = (...args) => execFileSync("git", args, {cwd:dir, encoding:"utf8", stdio:["ignore","pipe","pipe"]}).trim();
    git("init");
    git("config","user.email","fixture@example.invalid");
    git("config","user.name","Fixture");
    writeFileSync(join(dir,"README.md"), "# Baseline\n");
    git("add","README.md"); git("commit","-m","fixture");
    const checkout = git("rev-parse","HEAD");
    const tree = git("rev-parse","HEAD^{tree}");
    const base = "1".repeat(40), source = "2".repeat(40);
    const repository = "example/repo", target = "research/finops-fixture";
    const event = {pull_request:{base:{ref:target,sha:base,repo:{full_name:repository}},head:{sha:source,repo:{full_name:repository}}}};
    const analysis = {changedFiles:["README.md"],gates:[],fallbackApplied:false,checkoutProof:{kind:"pr-merge",checkout,tree,base,sourceHead:source},range:{mode:"diff",base,head:checkout}};
    const eventPath = join(dir,"event.json"), output = join(dir,"output");
    const env = {...process.env,GITHUB_EVENT_PATH:eventPath,GITHUB_OUTPUT:output,GITHUB_EVENT_NAME:"pull_request",GITHUB_BASE_REF:target,GITHUB_REPOSITORY:repository,GITHUB_SHA:checkout,ENABLED:"true",RESEARCH_BASE:target};
    const run = (changes = {}, mutate = () => {}, alterEvent = () => {}) => {
      const a = structuredClone(analysis), e = structuredClone(event);
      mutate(a); alterEvent(e);
      writeFileSync(eventPath, JSON.stringify(e)); writeFileSync(output,"");
      execFileSync(process.execPath, ["--input-type=module","-e",scripts[0]], {cwd:dir, env:{...env,ANALYSIS:JSON.stringify(a),...changes}});
      return readFileSync(output,"utf8").trim();
    };
    assert.equal(run(),"eligible=true");
    for (const changes of [{ENABLED:"false"},{ENABLED:""},{RESEARCH_BASE:"main",GITHUB_BASE_REF:"main"},{GITHUB_EVENT_NAME:"push"},{GITHUB_BASE_REF:"research/finops-other"},{GITHUB_SHA:"3".repeat(40)},{ANALYSIS:"invalid"}]) {
      assert.equal(run(changes),"eligible=false",JSON.stringify(changes));
    }
    for (const mutate of [a=>a.changedFiles.push("src/main.ts"),a=>a.changedFiles=[],a=>a.gates=["validate"],a=>a.fallbackApplied=true,a=>a.checkoutProof=null,a=>a.checkoutProof.tree="3".repeat(40),a=>a.checkoutProof.sourceHead="4".repeat(40),a=>a.checkoutProof.base="5".repeat(40),a=>a.range.head="6".repeat(40),a=>a.range.mode="all"]) {
      assert.equal(run({},mutate),"eligible=false");
    }
    assert.equal(run({},()=>{},e=>e.pull_request.head.repo.full_name="other/repo"),"eligible=false");
    assert.equal(run({},()=>{},e=>e.pull_request.base.repo.full_name="other/repo"),"eligible=false");
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test("compact authorization requires successful analysis, candidate and audit outcomes", () => {
  const dir = mkdtempSync(join(tmpdir(),"compact-authorize-"));
  try {
    const out = join(dir,"output");
    const good = {ELIGIBLE:"true",IMPACT:"success",CANDIDATE:"success",AUDIT:"success"};
    const run = changes => {
      writeFileSync(out,"");
      execFileSync(process.execPath,["--input-type=module","-e",scripts[1]],{cwd:dir,env:{...process.env,...good,...changes,GITHUB_OUTPUT:out}});
      return readFileSync(out,"utf8").trim();
    };
    assert.equal(run({}),"skip_product=true");
    for(const changes of [{ELIGIBLE:"false"},{ELIGIBLE:""},{IMPACT:"failure"},{CANDIDATE:"failure"},{AUDIT:"failure"},{AUDIT:"skipped"},{AUDIT:"cancelled"},{AUDIT:""}]) assert.equal(run(changes),"skip_product=false");
  } finally {rmSync(dir,{recursive:true,force:true});}
});
