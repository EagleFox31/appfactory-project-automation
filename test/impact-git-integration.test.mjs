import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, renameSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const cli = fileURLToPath(new URL("../scripts/impact/analyze.mjs", import.meta.url));
function fixture(t, fallback = "all") {
  const cwd = mkdtempSync(join(tmpdir(), "appfactory-impact-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env };
  for (const key of ["GITHUB_OUTPUT", "GITHUB_EVENT_PATH", "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GITHUB_SHA", "GITHUB_REPOSITORY"]) delete env[key];
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  const write = (path, data) => {
    const target = join(cwd, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data);
  };
  const commit = () => { git("add", "-A"); git("commit", "-qm", "fixture"); return git("rev-parse", "HEAD"); };
  git("init", "-q");
  git("config", "user.name", "Impact fixture");
  git("config", "user.email", "fixture@example.invalid");
  git("config", "commit.gpgsign", "false");
  write("README.md", "doc\n");
  write("src/module.js", "export const x = 1;\n");
  write("config.json", JSON.stringify({ version: 1, fallback, ignorePaths: ["README.md", "docs/**"],
    surfaces: { runtime: { paths: ["src/**"], gates: ["runtime"] },
      platform: { paths: ["platform/**"], gates: ["platform"] } } }));
  const base = commit();
  const analyze = (args, event) => {
    const localEnv = { ...env };
    if (event) {
      const file = join(cwd, "event.json");
      writeFileSync(file, JSON.stringify(event));
      localEnv.GITHUB_EVENT_PATH = file;
      localEnv.GITHUB_SHA = git("rev-parse", "HEAD");
      localEnv.GITHUB_REPOSITORY = "fixture/consumer";
    }
    const output = join(cwd, "outputs.txt");
    writeFileSync(output, "");
    localEnv.GITHUB_OUTPUT = output;
    const value = JSON.parse(execFileSync(process.execPath, [cli, "--config", "config.json", ...args],
      { cwd, env: localEnv, encoding: "utf8" }));
    assert.ok(readFileSync(output, "utf8").includes("gates=" + JSON.stringify(value.gates) + "\n"));
    return value;
  };
  return { cwd, git, write, commit, base, analyze };
}
test("real Git: documentation paths including Unicode retain exact inventory", t => {
  const f = fixture(t);
  f.write("README.md", "updated\n");
  f.write("docs/évaluation avec espaces.md", "note\n");
  const head = f.commit();
  const r = f.analyze(["--base", f.base, "--head", head]);
  assert.deepEqual(new Set(r.changedFiles), new Set(["README.md", "docs/évaluation avec espaces.md"]));
  assert.deepEqual(r.gates, []);
  assert.equal(r.range.mode, "diff");
});
test("real Git: rename inventory retains both source and destination paths", t => {
  const f = fixture(t);
  mkdirSync(join(f.cwd, "docs"));
  renameSync(join(f.cwd, "src/module.js"), join(f.cwd, "docs/module.js"));
  const head = f.commit();
  const r = f.analyze(["--base", f.base, "--head", head]);
  assert.deepEqual(new Set(r.changedFiles), new Set(["src/module.js", "docs/module.js"]));
  assert.deepEqual(r.gates, ["runtime"]);
});
test("real Git: deleted and added runtime surfaces remain visible", t => {
  const f = fixture(t);
  rmSync(join(f.cwd, "src/module.js"));
  f.write("platform/new.txt", "runtime\n");
  const head = f.commit();
  const r = f.analyze([], { before: f.base, after: head });
  assert.deepEqual(new Set(r.changedFiles), new Set(["src/module.js", "platform/new.txt"]));
  assert.deepEqual(r.gates, ["runtime", "platform"]);
});
test("real Git: missing commit and non-commit objects force all even with fallback none", t => {
  const f = fixture(t, "none");
  const blob = f.git("rev-parse", "HEAD:README.md");
  for (const base of ["f".repeat(40), blob]) {
    const r = f.analyze(["--base", base, "--head", f.base]);
    assert.deepEqual(r.gates, ["runtime", "platform"]);
    assert.equal(r.range.mode, "all");
    assert.equal(r.range.reason, "unverified-diff-commit");
  }
});
test("real Git: nonimmutable and incomplete explicit ranges force full qualification", t => {
  const f = fixture(t, "none");
  const event = { before: f.base, after: f.base };
  for (const [args, reason] of [[["--base","HEAD","--head",f.base],"unverified-diff-range"],
    [["--base",f.base],"incomplete-explicit-range"]]) {
    const r = f.analyze(args, event);
    assert.deepEqual(r.gates, ["runtime", "platform"]);
    assert.equal(r.range.reason, reason);
  }
});
test("real Git: unusual path identities use conservative fallback", { skip: process.platform === "win32" }, t => {
  const f = fixture(t, "none");
  f.write("docs/note\narchive.md", "note\n");
  const head = f.commit();
  const r = f.analyze(["--base", f.base, "--head", head]);
  assert.deepEqual(r.gates, ["runtime", "platform"]);
  assert.equal(r.range.reason, "diff-path-normalization-uncertain");
});
test("real Git: manual full validation ignores selective mode inputs", t => {
  const f = fixture(t, "none");
  const r = f.analyze(["--mode", "all"]);
  assert.deepEqual(r.gates, ["runtime", "platform"]);
  assert.equal(r.range.reason, "explicit-full-run");
});

function prEvent(base, head) {
  return {pull_request:{number:1,base:{sha:base,repo:{full_name:"fixture/consumer"}},
    head:{sha:head,repo:{full_name:"fixture/consumer"}}}};
}
const strict = ["--verify-checkout","true"];
test("verified tree: actual PR merge checkout is the diff target", t => {
  const f=fixture(t);
  f.git("checkout","-qb","feature");
  f.write("README.md","feature\n");
  const source=f.commit();
  f.git("checkout","--detach",f.base);
  f.write("platform/base-change.txt","base update\n");
  const base=f.commit();
  f.git("merge","--no-ff","--no-edit",source);
  const checkout=f.git("rev-parse","HEAD");
  const result=f.analyze(strict,prEvent(base,source));
  assert.deepEqual(result.changedFiles,["README.md"]);
  assert.deepEqual(result.gates,[]);
  assert.equal(result.range.head,checkout);
  assert.deepEqual(result.checkoutProof,{checkout,tree:f.git("rev-parse","HEAD^{tree}"),base,sourceHead:source,kind:"pr-merge"});
});
test("verified tree: head-only checkout and foreign PR force full validation", t=>{
  const f=fixture(t,"none");
  f.write("README.md","feature\n");
  const head=f.commit();
  const r=f.analyze(strict,prEvent(f.base,head));
  assert.deepEqual(r.gates,["runtime","platform"]);
  assert.equal(r.checkoutProof,null);
  assert.equal(r.range.reason,"checkout-pr-merge-unverified");
  f.git("checkout","--detach",f.base);
  f.git("merge","--no-ff","--no-edit",head);
  const event=prEvent(f.base,head);
  event.pull_request.head.repo.full_name="fixture/fork";
  assert.equal(f.analyze(strict,event).range.reason,"checkout-pr-merge-unverified");
});
test("verified tree: exact push succeeds, mismatch and forced push fall back",t=>{
  const f=fixture(t,"none");
  f.write("README.md","updated\n");
  const head=f.commit();
  const r=f.analyze(strict,{before:f.base,after:head});
  assert.deepEqual(r.gates,[]);
  assert.equal(r.checkoutProof.kind,"push");
  assert.equal(r.checkoutProof.checkout,head);
  for(const event of [{before:f.base,after:f.base},{before:f.base,after:head,forced:true}]) {
    const other=f.analyze(strict,event);
    assert.deepEqual(other.gates,["runtime","platform"]);
    assert.equal(other.checkoutProof,null);
  }
});
test("verified tree: missing event cannot authorize selective execution",t=>{
  const f=fixture(t,"none");
  f.write("README.md","updated\n");
  const head=f.commit();
  const r=f.analyze([...strict,"--base",f.base,"--head",head]);
  assert.deepEqual(r.gates,["runtime","platform"]);
  assert.equal(r.range.reason,"checkout-event-unavailable");
  assert.equal(r.checkoutProof,null);
});
