import test from "node:test";
import assert from "node:assert/strict";

import {
  analyzeImpact,
  validateConfig,
} from "../src/impact/engine.mjs";

function baseConfig(overrides = {}) {
  return {
    version: 1,
    fallback: "all",
    ignorePaths: ["README.md", "docs/**"],
    surfaces: {
      "shared-contracts": {
        paths: ["packages/contracts/**"],
        gates: [],
      },
      landing: {
        paths: ["apps/landing/**", "scripts/landing/**"],
        gates: ["landing-ci", "pages"],
      },
      desktop: {
        paths: ["src/**", "src-tauri/**", "package.json"],
        gates: ["frontend", "rust", "security", "windows-installer"],
        dependsOn: ["shared-contracts"],
      },
      registry: {
        paths: ["services/registry-api/**"],
        gates: ["registry", "security"],
        dependsOn: ["shared-contracts"],
      },
      release: {
        paths: [
          ".release-please-manifest.json",
          "release-please-config.json",
          "scripts/release/**",
        ],
        gates: ["product-release"],
      },
    },
    ...overrides,
  };
}

test("landing-only changes select only landing gates", () => {
  const result = analyzeImpact(baseConfig(), [
    "apps/landing/favicon.svg",
    "scripts/landing/site-pages.mjs",
  ]);

  assert.deepEqual(result.directSurfaces, ["landing"]);
  assert.deepEqual(result.impactedSurfaces, ["landing"]);
  assert.deepEqual(result.gates, ["landing-ci", "pages"]);
  assert.equal(result.fallbackApplied, false);
});

test("shared dependency changes propagate to dependent surfaces", () => {
  const result = analyzeImpact(baseConfig(), [
    "packages/contracts/schema.json",
  ]);

  assert.deepEqual(result.directSurfaces, ["shared-contracts"]);
  assert.deepEqual(result.impactedSurfaces, [
    "shared-contracts",
    "desktop",
    "registry",
  ]);
  assert.deepEqual(result.gates, [
    "frontend",
    "rust",
    "security",
    "windows-installer",
    "registry",
  ]);
});

test("ignored documentation does not wake product gates", () => {
  const result = analyzeImpact(baseConfig(), [
    "README.md",
    "docs/architecture.md",
  ]);

  assert.deepEqual(result.impactedSurfaces, []);
  assert.deepEqual(result.gates, []);
  assert.deepEqual(result.ignoredFiles, [
    "README.md",
    "docs/architecture.md",
  ]);
  assert.equal(result.fallbackApplied, false);
});

test("unmatched files safely fan out when fallback is all", () => {
  const result = analyzeImpact(baseConfig(), [
    "unknown/new-platform-file.toml",
  ]);

  assert.deepEqual(result.impactedSurfaces, [
    "shared-contracts",
    "landing",
    "desktop",
    "registry",
    "release",
  ]);
  assert.equal(result.fallbackApplied, true);
  assert.deepEqual(result.unmatchedFiles, [
    "unknown/new-platform-file.toml",
  ]);
});

test("fallback none permits explicitly classified no-op changes", () => {
  const config = baseConfig({ fallback: "none" });
  const result = analyzeImpact(config, ["misc/non-product-note.txt"]);

  assert.deepEqual(result.impactedSurfaces, []);
  assert.deepEqual(result.gates, []);
  assert.equal(result.fallbackApplied, false);
});

test("Windows-style paths normalize before matching", () => {
  const result = analyzeImpact(baseConfig(), [
    String.raw`src-tauri\src\scanner\mod.rs`,
  ]);

  assert.deepEqual(result.impactedSurfaces, ["desktop"]);
  assert.ok(result.gates.includes("rust"));
});

test("configuration rejects unknown dependencies", () => {
  const config = baseConfig();
  config.surfaces.desktop.dependsOn = ["missing"];

  assert.throws(
    () => validateConfig(config),
    /depends on unknown surface "missing"/
  );
});

test("configuration rejects dependency cycles", () => {
  const config = baseConfig();
  config.surfaces["shared-contracts"].dependsOn = ["desktop"];

  assert.throws(
    () => validateConfig(config),
    /dependency cycle/
  );
});

 // FinOps shadow model only: no active consumer or required-check changes.
 // Exact reviewed documentation paths; every other path keeps all existing gates.
const consumerReadmeModels = [
  {name:"Commerce Factory", gates:["validate","visual-qa"]},
  {name:"Payment Orchestrator", gates:["validate","postgres-contract","worker-image","cloudflare-probe-build"]}
];
const historicalReadmeMigration = [".appfactory/readme-contract.json",".github/workflows/readme-quality.yml","README.md"];
function consumerReadmeModel(gates) {
  return {version:1,fallback:"all",ignorePaths:["README.md",".appfactory/readme-contract.json"],
    surfaces:{qualification:{paths:[".github/**","package.json","package-lock.json"],gates}}};
}
for (const {name,gates} of consumerReadmeModels) {
  test(`${name}: historical README migration with caller policy edit retains all gates`,()=>{
    const r=analyzeImpact(consumerReadmeModel(gates),historicalReadmeMigration);
    assert.deepEqual(r.gates,gates);
    assert.equal(r.fallbackApplied,false);
  });
  test(`${name}: subsequent exact README-only shadow case has no product gates`,()=>{
    const r=analyzeImpact(consumerReadmeModel(gates),["README.md",".appfactory/readme-contract.json"]);
    assert.deepEqual(r.gates,[]);
    assert.equal(r.fallbackApplied,false);
  });
  test(`${name}: mixed changes, incomplete inventory and unknown surfaces keep all gates`,()=>{
    for(const files of [[],...["src/index.ts","backend/package.json","Dockerfile.worker","wrangler.payment-probe.jsonc",
      ".github/workflows/ci.yml",".github/appfactory-impact.json","package-lock.json","future/new-file"].map(p=>["README.md",p])]) {
      assert.deepEqual(analyzeImpact(consumerReadmeModel(gates),files).gates,gates);
    }
  });
}
