import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {validateConfig} from '../src/lib.mjs';
const config=validateConfig(JSON.parse(fs.readFileSync(new URL('../examples/project-compact-pilot.json',import.meta.url),'utf8')));
const caller=fs.readFileSync(new URL('../examples/project-compact-pilot.yml',import.meta.url),'utf8');
test('compact validation pilot example cannot bootstrap a new Project or import the backlog',()=>{
 for(const key of ['bootstrap','linkRepository','importOpenIssues','createBoardView'])assert.equal(config.project[key],false);
 assert.equal(config.project.owner,'EagleFox31');
 assert.equal(config.project.title,'AppFactory Compact Validation Pilot (disposable)');
 assert.notEqual(config.project.title,'AppFactory Project Automation');
});
test('inactive pilot uses manual event, distinct config, exact runtime and default-off treatment',()=>{
 assert.match(caller,/workflow_dispatch:/);
 assert.doesNotMatch(caller,/^  (issues|pull_request|pull_request_target|push|schedule):/m);
 assert.ok(caller.includes("github.repository == 'EagleFox31/appfactory-project-automation'"));
 assert.ok(caller.includes("github.ref == 'refs/heads/main'"));
 assert.match(caller,/confirm_isolated_pilot/);
 assert.match(caller,/compact_validation:[\s\S]*?default: false/);
 assert.ok(caller.includes('config_path: .github/project-compact-pilot.json'));
 assert.ok(caller.includes('@9ea4eca5ebba5138ce1024982ead1baf616e82cb'));
 assert.ok(caller.includes('appfactory_ref: 9ea4eca5ebba5138ce1024982ead1baf616e82cb'));
 assert.doesNotMatch(caller,/secrets:|project_token:|actions: write/);
});
