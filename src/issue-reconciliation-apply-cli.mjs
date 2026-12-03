import fs from 'node:fs';
import {createGitHubRestClient} from './github/rest-client.mjs';
import {reconcileApprovedIssue} from './issue-reconciliation-apply.mjs';

const repository=process.env.GITHUB_REPOSITORY;
const token=process.env.GITHUB_TOKEN;
const approvalPr=Number(process.env.RECONCILIATION_APPROVAL_PR);
const mode=process.env.RECONCILIATION_MODE;
if(!repository||!token||!['plan','apply'].includes(mode)||!Number.isSafeInteger(approvalPr)||approvalPr<1)throw Error('Invalid reconciliation invocation.');
// This file must come from the trusted default-branch checkout, not the PR.
const policy=JSON.parse(fs.readFileSync('.github/issue-reconciliation-policy.json','utf8'));
const client=createGitHubRestClient({token,fetchImpl:(url,options)=>fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(10000)})});
const result=await reconcileApprovedIssue({client,repository,approvalPr,policy,apply:mode==='apply'});
console.log(JSON.stringify(result));
if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,'## Issue reconciliation apply\n\n```json\n'+JSON.stringify(result,null,2)+'\n```\n');
if(process.env.GITHUB_OUTPUT&&Number.isSafeInteger(result.issue)&&['closed','checklist-updated','no-change'].includes(result.decision))fs.appendFileSync(process.env.GITHUB_OUTPUT,'issue_number='+result.issue+'\n');
if(['blocked','write-unconfirmed'].includes(result.decision))process.exitCode=1;
