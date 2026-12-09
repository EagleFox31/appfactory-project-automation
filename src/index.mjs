import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createBootstrapReader} from './github/bootstrap-reader.mjs';
import {collectBootstrapProof} from './project-bootstrap-provider.mjs';
import {runEditedFastPath, editedFallbackEnabled, assertUniqueFallbackProject} from './project-fast-sync.mjs';
import {resolveObservationProject} from './project-bootstrap-observation-runtime.mjs';
import { fileURLToPath } from 'node:url';
import {createBootstrapGraphqlReader} from './project-bootstrap-graphql.mjs';
import {assertPilotScope,pilotIdentity,runBootstrapReceiptPilot,emitPilotReceipt} from './project-bootstrap-pilot.mjs';
import { collectIssueEvidence, formatIssueEvidence } from './issue-reconciliation.mjs';
import { readActionInput } from './action-inputs.mjs';
import { resolveProjectToken } from './project-auth.mjs';
import { addProjectItemWithReconciliation } from './github/project-item-reconciliation.mjs';
import {
  executeRepositoryGovernance,
  formatRepositoryGovernanceExecution,
  normalizeGovernanceMode
} from './governance/execution.mjs';
import {
  bootstrapFieldDefinitions,
  isBootstrapEnabled,
  issueMetadata,
  issueStatusForAction,
  mergeSingleSelectOptions,
  normalize,
  parseIssueNumber,
  linkedIssueTargetStatus,
  validateConfig
} from './lib.mjs';

const configuredProjectToken = readActionInput('token') || process.env.PROJECT_TOKEN;
const projectAuthentication = readActionInput('project-authentication') || 'token';
const projectTokenBrokerUrl = readActionInput('project-token-broker-url');
const projectTokenBrokerAudience =
  readActionInput('project-token-broker-audience') || 'appfactory-project-automation';
const governanceToken = readActionInput('governance-token');
const governanceAdministrationVerified =
  readActionInput('governance-administration-verified').trim().toLowerCase() === 'true';
const governanceMode = normalizeGovernanceMode(readActionInput('governance-mode'));
const configPath = path.resolve(readActionInput('config-path') || '.github/project-config.json');
const executionMode = readActionInput('execution-mode') || 'auto';
const receiptPilot = readActionInput('bootstrap-receipt-pilot') || 'false';
const fastPathOnly = readActionInput('fast-path-only') || 'false';
const editedFallback = readActionInput('edited-fallback') || 'false';
const manualIssueNumber = parseIssueNumber(readActionInput('issue-number') || process.env.MANUAL_ISSUE_NUMBER);
const repositoryFullName = process.env.GITHUB_REPOSITORY;
const rawEventName = process.env.GITHUB_EVENT_NAME;
const eventName = rawEventName === 'pull_request_target' ? 'pull_request' : rawEventName;
const eventPath = process.env.GITHUB_EVENT_PATH;
// Only explicit issue-number input may opt workflow_run into single-issue sync.
const explicitIssueSync = Boolean(manualIssueNumber) && ['workflow_dispatch','workflow_run'].includes(eventName);

if (!repositoryFullName) throw new Error('GITHUB_REPOSITORY is not available.');
if (!fs.existsSync(configPath)) throw new Error(`Project config not found: ${configPath}`);
if (governanceMode === 'off' && !['auto', 'bootstrap', 'sync'].includes(executionMode)) {
  throw new Error(`Invalid execution-mode "${executionMode}". Expected auto, bootstrap, or sync.`);
}

const token = governanceMode === 'off'
  ? await resolveProjectToken({
      authentication: projectAuthentication,
      token: configuredProjectToken,
      brokerUrl: projectTokenBrokerUrl,
      brokerAudience: projectTokenBrokerAudience,
      repository: repositoryFullName
    })
  : configuredProjectToken;

const config = validateConfig(
  JSON.parse(fs.readFileSync(configPath, 'utf8')),
  { requireProject: governanceMode === 'off' }
);
const event = eventPath && fs.existsSync(eventPath)
  ? JSON.parse(fs.readFileSync(eventPath, 'utf8'))
  : {};
const [repositoryOwner, repositoryName] = repositoryFullName.split('/');
if (!['true','false'].includes(receiptPilot)) throw Error('Invalid bootstrap-receipt-pilot input');
if (receiptPilot === 'true') assertPilotScope({config,env:process.env,manualIssueNumber,executionMode,governanceMode});
if(!['true','false'].includes(fastPathOnly))throw Error('invalid fast-path-only input');
if(fastPathOnly==='true'&&(receiptPilot==='true'||governanceMode!=='off'||executionMode!=='sync'||manualIssueNumber))throw Error('fast path requires ordinary item-only mode');

const useEditedFallback = editedFallbackEnabled({input:editedFallback, config, eventName, event, executionMode, governanceMode, fastPathOnly, receiptPilot, manualIssueNumber});

async function graphql(query, variables = {}) {
  const response = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': 'AppFactory-Project-Automation'
    },
    body: JSON.stringify({ query, variables })
  });

  if (!response.ok) {
    throw new Error(`GitHub GraphQL HTTP ${response.status}: ${response.statusText}`);
  }

  const payload = await response.json();
  if (payload.errors?.length) {
    const messages = payload.errors.map((error) => error.message).join(' | ');
    throw new Error(`GitHub GraphQL error: ${messages}`);
  }

  return payload.data;
}

function projectDetailsSelection() {
  return `
    fields(first: 100) {
      nodes {
        __typename
        ... on ProjectV2Field { id name }
        ... on ProjectV2SingleSelectField {
          id
          name
          options { id name color description }
        }
        ... on ProjectV2IterationField { id name }
      }
    }
    views(first: 100) {
      nodes { id name layout }
    }
    repositories(first: 100) {
      nodes { id nameWithOwner }
    }
  `;
}

async function loadProjectContext() {
  const details = projectDetailsSelection();
  const query = `
    query ProjectContext($projectOwner: String!, $repoOwner: String!, $repoName: String!) {
      repositoryOwner(login: $projectOwner) {
        __typename
        id
        login
        ... on User {
          projectsV2(first: 100) {
            totalCount
            pageInfo { hasNextPage }
            nodes { id number title ${details} }
          }
        }
        ... on Organization {
          projectsV2(first: 100) {
            totalCount
            pageInfo { hasNextPage }
            nodes { id number title ${details} }
          }
        }
      }
      repository(owner: $repoOwner, name: $repoName) {
        id
        nameWithOwner
      }
    }
  `;

  const data = await graphql(query, {
    projectOwner: config.project.owner,
    repoOwner: repositoryOwner,
    repoName: repositoryName
  });
  const owner = data.repositoryOwner;
  if (!owner) throw new Error(`GitHub owner "${config.project.owner}" could not be resolved.`);
  if (!data.repository) throw new Error(`Repository "${repositoryFullName}" could not be resolved.`);

  return { owner, repository: data.repository };
}

async function fetchProject(projectId) {
  const details = projectDetailsSelection();
  const query = `
    query ProjectById($projectId: ID!) {
      node(id: $projectId) {
        ... on ProjectV2 {
          id
          number
          title
          ${details}
        }
      }
    }
  `;
  const data = await graphql(query, { projectId });
  if (!data.node?.id) throw new Error('Unable to reload the GitHub Project after mutation.');
  return data.node;
}

async function createProject(owner, repository) {
  const mutation = `
    mutation CreateProject($input: CreateProjectV2Input!) {
      createProjectV2(input: $input) {
        projectV2 { id number title }
      }
    }
  `;
  const input = {
    ownerId: owner.id,
    title: config.project.title
  };
  if (config.project.linkRepository !== false) input.repositoryId = repository.id;

  const data = await graphql(mutation, { input });
  const created = data.createProjectV2?.projectV2;
  if (!created?.id) throw new Error('GitHub did not return the newly created Project id.');

  console.log(`Created ${owner.__typename} Project #${created.number}: ${created.title}`);
  return fetchProject(created.id);
}

async function resolveProject({ allowCreate = true, waitForExisting = false, requireUnique = false } = {}) {
  const attempts = waitForExisting ? 20 : 1;
  let lastContext;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const context = await loadProjectContext();
    lastContext = context;
    const projects = context.owner.projectsV2?.nodes ?? [];
    if(requireUnique) {
      if(allowCreate) throw Error('Edited fallback cannot create a Project');
      const existing = assertUniqueFallbackProject(context.owner.projectsV2, config.project.title);
      return { project: existing, created: false, ...context };
    }
    const matches = projects
      .filter((candidate) => candidate.title === config.project.title)
      .sort((left, right) => left.number - right.number);
    const existing = matches[0];

    if (existing) {
      if (matches.length > 1) {
        console.warn(
          `Resolved ${matches.length} Projects named "${config.project.title}". ` +
          `Using canonical lowest-number Project #${existing.number}; clean up older duplicate bootstrap artifacts.`
        );
      }
      console.log(`Resolved ${context.owner.__typename} Project #${existing.number}: ${existing.title}`);
      return { project: existing, created: false, ...context };
    }

    if (allowCreate) break;
    if (attempt < attempts - 1) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  }

  const projects = lastContext?.owner?.projectsV2?.nodes ?? [];
  if (!allowCreate) {
    const visible = projects.map((candidate) => candidate.title).join(', ') || '(none visible)';
    throw new Error(
      `Project "${config.project.title}" did not become available after the serialized bootstrap phase. ` +
      `Visible projects: ${visible}`
    );
  }

  if (!isBootstrapEnabled(config)) {
    const visible = projects.map((candidate) => candidate.title).join(', ') || '(none visible)';
    throw new Error(
      `Project "${config.project.title}" was not found for ${config.project.owner} ` +
      `(${lastContext.owner.__typename}). Visible projects: ${visible}`
    );
  }

  return {
    project: await createProject(lastContext.owner, lastContext.repository),
    created: true,
    ...lastContext
  };
}

async function ensureRepositoryLinked(project, repository) {
  if (config.project.linkRepository === false) return;
  if (project.repositories?.nodes?.some((candidate) => candidate.id === repository.id)) return;

  const mutation = `
    mutation LinkProjectRepository($projectId: ID!, $repositoryId: ID!) {
      linkProjectV2ToRepository(input: { projectId: $projectId, repositoryId: $repositoryId }) {
        repository { id nameWithOwner }
      }
    }
  `;
  await graphql(mutation, { projectId: project.id, repositoryId: repository.id });
  project.repositories ??= { nodes: [] };
  project.repositories.nodes.push(repository);
  console.log(`Linked Project to ${repository.nameWithOwner}`);
}

function findSingleSelectField(project, configuredName) {
  return project.fields.nodes.find(
    (field) => field?.name === configuredName && Array.isArray(field.options)
  );
}

function findFieldByName(project, configuredName) {
  return project.fields.nodes.find((field) => field?.name === configuredName);
}

function freshProjectOptions(existing, desired) {
  return desired.map((entry) => {
    const match = existing.find((candidate) => normalize(candidate.name) === normalize(entry.name));
    return {
      ...(match?.id ? { id: match.id } : {}),
      name: entry.name,
      color: entry.color || match?.color || 'GRAY',
      description: entry.description || match?.description || ''
    };
  });
}

async function createSingleSelectField(project, definition) {
  const mutation = `
    mutation CreateSingleSelectField($input: CreateProjectV2FieldInput!) {
      createProjectV2Field(input: $input) {
        projectV2Field {
          __typename
          ... on ProjectV2SingleSelectField {
            id
            name
            options { id name color description }
          }
        }
      }
    }
  `;
  const data = await graphql(mutation, {
    input: {
      projectId: project.id,
      dataType: 'SINGLE_SELECT',
      name: definition.name,
      singleSelectOptions: definition.options
    }
  });
  const field = data.createProjectV2Field?.projectV2Field;
  if (!field?.id || !Array.isArray(field.options)) {
    throw new Error(`GitHub did not return the created single-select field "${definition.name}".`);
  }
  project.fields.nodes.push(field);
  console.log(`Created Project field: ${definition.name}`);
  return field;
}

async function updateSingleSelectOptions(project, field, desiredOptions, replaceExtras = false) {
  const options = replaceExtras
    ? freshProjectOptions(field.options, desiredOptions)
    : mergeSingleSelectOptions(field.options, desiredOptions);

  const existingNames = field.options.map((entry) => normalize(entry.name));
  const nextNames = options.map((entry) => normalize(entry.name));
  const needsUpdate = replaceExtras
    ? existingNames.join('|') !== nextNames.join('|')
    : nextNames.some((name) => !existingNames.includes(name));

  if (!needsUpdate) return field;

  const mutation = `
    mutation UpdateSingleSelectField($input: UpdateProjectV2FieldInput!) {
      updateProjectV2Field(input: $input) {
        projectV2Field {
          __typename
          ... on ProjectV2SingleSelectField {
            id
            name
            options { id name color description }
          }
        }
      }
    }
  `;
  const data = await graphql(mutation, {
    input: {
      fieldId: field.id,
      singleSelectOptions: options
    }
  });
  const updated = data.updateProjectV2Field?.projectV2Field;
  if (!updated?.id || !Array.isArray(updated.options)) {
    throw new Error(`GitHub did not return the updated single-select field "${field.name}".`);
  }

  const index = project.fields.nodes.findIndex((candidate) => candidate.id === field.id);
  if (index >= 0) project.fields.nodes[index] = updated;
  console.log(`Updated Project field options: ${field.name}`);
  return updated;
}

async function ensureProjectSchema(project, issues = [], { freshProject = false } = {}) {
  const definitions = bootstrapFieldDefinitions(config, issues);
  for (const definition of definitions) {
    const anyField = findFieldByName(project, definition.name);
    if (!anyField) {
      await createSingleSelectField(project, definition);
      continue;
    }

    const field = findSingleSelectField(project, definition.name);
    if (!field) {
      throw new Error(
        `Project field "${definition.name}" exists but is not a single-select field. ` +
        'Bootstrap will not replace it automatically.'
      );
    }

    await updateSingleSelectOptions(project, field, definition.options, freshProject);
  }
  return project;
}

async function ensureBoardView(project) {
  if (config.project.createBoardView === false) return;
  const name = config.bootstrap?.boardViewName || 'AppFactory Board';
  if (project.views?.nodes?.some((view) => normalize(view.name) === normalize(name))) return;

  const mutation = `
    mutation CreateBoardView($input: CreateProjectV2ViewInput!) {
      createProjectV2View(input: $input) {
        projectV2View { id name layout }
      }
    }
  `;
  const data = await graphql(mutation, {
    input: {
      projectId: project.id,
      name,
      layout: 'BOARD_LAYOUT'
    }
  });
  const view = data.createProjectV2View?.projectV2View;
  if (!view?.id) throw new Error('GitHub did not return the newly created board view.');
  project.views ??= { nodes: [] };
  project.views.nodes.push(view);
  console.log(`Created board view: ${view.name}`);
}

async function findProjectItem(projectId, contentId) {
  const query = `
    query FindProjectItem($projectId: ID!, $after: String) {
      node(id: $projectId) {
        ... on ProjectV2 {
          items(first: 100, after: $after) {
            nodes {
              id
              content {
                ... on Issue { id }
                ... on PullRequest { id }
              }
            }
            pageInfo { hasNextPage endCursor }
          }
        }
      }
    }
  `;

  let after = null;
  do {
    const data = await graphql(query, { projectId, after });
    const connection = data.node?.items;
    if (!connection) {
      throw new Error('Unable to read Project items. Check token project permissions.');
    }

    const match = connection.nodes.find((item) => item.content?.id === contentId);
    if (match) return match.id;
    if (!connection.pageInfo.hasNextPage) break;
    after = connection.pageInfo.endCursor;
  } while (after);

  return null;
}

async function loadProjectItemMap(projectId) {
  const query = `
    query ProjectItems($projectId: ID!, $after: String) {
      node(id: $projectId) {
        ... on ProjectV2 {
          items(first: 100, after: $after) {
            nodes {
              id
              content {
                ... on Issue { id }
                ... on PullRequest { id }
              }
            }
            pageInfo { hasNextPage endCursor }
          }
        }
      }
    }
  `;
  const result = new Map();
  let after = null;
  do {
    const data = await graphql(query, { projectId, after });
    const connection = data.node?.items;
    if (!connection) throw new Error('Unable to read Project items during bootstrap.');
    for (const item of connection.nodes) {
      if (item.content?.id) result.set(item.content.id, item.id);
    }
    if (!connection.pageInfo.hasNextPage) break;
    after = connection.pageInfo.endCursor;
  } while (after);
  return result;
}

async function ensureProjectItem(projectId, contentId, itemMap = null) {
  const mutation = `
    mutation AddProjectItem($projectId: ID!, $contentId: ID!) {
      addProjectV2ItemById(input: { projectId: $projectId, contentId: $contentId }) {
        item { id }
      }
    }
  `;

  const result = await addProjectItemWithReconciliation({
    findExisting: () => itemMap?.get(contentId) ?? findProjectItem(projectId, contentId),
    addItem: async () => {
      const data = await graphql(mutation, { projectId, contentId });
      return data.addProjectV2ItemById?.item?.id;
    }
  });
  // Cache the converged remote item, not an assumed successful mutation.
  itemMap?.set(contentId, result.itemId);
  return result;
}

async function setSingleSelect(project, itemId, configuredFieldName, optionName, {strict=false}={}) {
  if (!configuredFieldName || !optionName) return;

  const mutation = `
    mutation SetProjectField($projectId: ID!, $itemId: ID!, $fieldId: ID!, $optionId: String!) {
      updateProjectV2ItemFieldValue(
        input: {
          projectId: $projectId,
          itemId: $itemId,
          fieldId: $fieldId,
          value: { singleSelectOptionId: $optionId }
        }
      ) { projectV2Item { id } }
    }
  `;

  const resolveFieldOption = (snapshot) => {
    const field = findSingleSelectField(snapshot, configuredFieldName);
    if (!field) {
      console.warn(`Skipping missing/non-single-select Project field: ${configuredFieldName}`);
      return null;
    }

    const option = field.options.find(
      (candidate) => normalize(candidate.name) === normalize(optionName)
    );
    if (!option) {
      console.warn(
        `Skipping ${configuredFieldName}="${optionName}" because that option does not exist. ` +
        `Available: ${field.options.map((candidate) => candidate.name).join(', ')}`
      );
      return null;
    }
    return { field, option };
  };

  let resolved = resolveFieldOption(project);
  if (!resolved) {
    if(strict)throw Error('Required Project field or option unavailable; serialized reconciliation required.');
    return;
  }

  const writeValue = async ({ field, option }) => {
    const result=await graphql(mutation, {
      projectId: project.id,
      itemId,
      fieldId: field.id,
      optionId: option.id
    });
    if(strict&&result?.updateProjectV2ItemFieldValue?.projectV2Item?.id!==itemId)throw Error('Project field write not acknowledged');
  };

  try {
    await writeValue(resolved);
  } catch (error) {
    if (!/single select option id does not belong to the field/i.test(String(error?.message ?? error))) {
      throw error;
    }

    console.warn(
      `Detected stale Project option id for ${configuredFieldName}; refreshing Project schema and retrying once.`
    );
    const refreshed = await fetchProject(project.id);
    project.fields = refreshed.fields;
    project.views = refreshed.views;
    project.repositories = refreshed.repositories;

    resolved = resolveFieldOption(project);
    if (!resolved) {
      throw new Error(
        `Project schema changed while synchronizing ${configuredFieldName}="${optionName}". ` +
        'The serialized bootstrap phase must reconcile the option before item synchronization.'
      );
    }
    await writeValue(resolved);
  }

  console.log(`Set ${configuredFieldName} -> ${resolved.option.name}`);
}

async function applyIssueFields(project, issue, itemId, status, {strict=false}={}) {
  const metadata = issueMetadata(issue, config);
  await setSingleSelect(project, itemId, config.fields.status, status,{strict});
  await setSingleSelect(project, itemId, config.fields.priority, metadata.priority,{strict});
  await setSingleSelect(project, itemId, config.fields.workType, metadata.workType,{strict});
  await setSingleSelect(project, itemId, config.fields.phase, metadata.phase,{strict});
  await setSingleSelect(project, itemId, config.fields.size, metadata.size,{strict});
}

async function loadIssue(number) {
  const query = `
    query RepositoryIssue($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        issue(number: $number) { id number title body state }
      }
    }
  `;

  const data = await graphql(query, {
    owner: repositoryOwner,
    name: repositoryName,
    number
  });
  const issue = data.repository?.issue;
  if (!issue) throw new Error(`Issue #${number} was not found in ${repositoryFullName}.`);
  return issue;
}

async function loadOpenIssues() {
  const query = `
    query OpenIssues($owner: String!, $name: String!, $after: String) {
      repository(owner: $owner, name: $name) {
        issues(first: 100, after: $after, states: OPEN, orderBy: { field: CREATED_AT, direction: ASC }) {
          nodes { id number title body state }
          pageInfo { hasNextPage endCursor }
        }
      }
    }
  `;
  const issues = [];
  let after = null;
  do {
    const data = await graphql(query, {
      owner: repositoryOwner,
      name: repositoryName,
      after
    });
    const connection = data.repository?.issues;
    if (!connection) throw new Error(`Unable to enumerate open Issues for ${repositoryFullName}.`);
    issues.push(...connection.nodes);
    if (!connection.pageInfo.hasNextPage) break;
    after = connection.pageInfo.endCursor;
  } while (after);
  return issues;
}

async function closingIssuesForPullRequest(pullRequestId) {
  const query = `
    query PullRequestClosingIssues($id: ID!) {
      node(id: $id) {
        ... on PullRequest {
          closingIssuesReferences(first: 50) {
            nodes {
              id number title body state
              repository { nameWithOwner }
            }
          }
        }
      }
    }
  `;

  const data = await graphql(query, { id: pullRequestId });
  return (data.node?.closingIssuesReferences?.nodes ?? [])
    .filter((issue) => issue.repository?.nameWithOwner === repositoryFullName);
}

// Reuse the existing trusted Project credential and manual full reconciliation.
async function reportOpenIssueEvidence(issues) {
  const result = await collectIssueEvidence(graphql, repositoryFullName, issues);
  const report = formatIssueEvidence(result.findings, result);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
  console.log(report);
}

async function importOpenIssues(project, issues) {
  if (!issues.length) {
    console.log('No open Issues to import into the Project backlog.');
    return;
  }

  const itemMap = await loadProjectItemMap(project.id);
  let added = 0;
  for (const issue of issues) {
    const result = await ensureProjectItem(project.id, issue.id, itemMap);
    if (result.added) added += 1;
    await applyIssueFields(project, issue, result.itemId, config.statusTransitions.issueOpened);
  }
  console.log(`Backlog import complete: ${issues.length} open Issues synchronized (${added} newly added).`);
}

async function bootstrapProject(project, repository, { freshProject = false, capturedIssues = null } = {}) {
  const shouldImport = config.project.importOpenIssues !== false;
  const issues = shouldImport ? (capturedIssues ?? await loadOpenIssues()) : [];
  if (eventName === 'workflow_dispatch' && !manualIssueNumber) {
    try {
      await reportOpenIssueEvidence(shouldImport ? issues : await loadOpenIssues());
    } catch {
      // A read-only report must not interrupt canonical Project synchronization.
      const warning = 'Issue reconciliation unavailable; no closure or completeness inferred.';
      console.warn(warning);
      if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, warning + '\n');
    }
  }

  await ensureRepositoryLinked(project, repository);
  await ensureProjectSchema(project, issues, { freshProject });

  // Treat the board as the final bootstrap marker: if a run fails before the
  // backlog import completes, the next serialized bootstrap still sees the
  // Project as incomplete and safely retries the idempotent import.
  if (shouldImport) await importOpenIssues(project, issues);
  await ensureBoardView(project);

  console.log(`AppFactory bootstrap complete for Project #${project.number}: ${project.title}`);
  return project;
}

function projectBootstrapComplete(project, repository) {
  if (config.project.linkRepository !== false) {
    const linked = project.repositories?.nodes?.some((candidate) => candidate.id === repository.id);
    if (!linked) return false;
  }

  const definitions = bootstrapFieldDefinitions(config, []);
  for (const definition of definitions) {
    if (!findSingleSelectField(project, definition.name)) return false;
  }

  if (config.project.createBoardView !== false) {
    const boardName = config.bootstrap?.boardViewName || 'AppFactory Board';
    const hasBoard = project.views?.nodes?.some(
      (view) => normalize(view.name) === normalize(boardName)
    );
    if (!hasBoard) return false;
  }

  return true;
}

async function schemaIssuesForCurrentEvent() {
  if (eventName === 'issues') {
    if(useEditedFallback&&event.issue?.number){
      const live=await loadIssue(event.issue.number);
      if(live.id!==event.issue.node_id)throw Error('edited issue identity mismatch');
      return [live];
    }
    return event.issue ? [event.issue] : [];
  }

  if (explicitIssueSync) {
    return [await loadIssue(manualIssueNumber)];
  }

  if (eventName === 'pull_request' && event.pull_request?.node_id) {
    return closingIssuesForPullRequest(event.pull_request.node_id);
  }

  return [];
}

async function handleIssueEvent(project, { reconcileSchema = true } = {}) {
  let issue = event.issue;
  if (!issue?.node_id) throw new Error('Issue event does not contain issue.node_id.');
  if(useEditedFallback){
    const live=await loadIssue(issue.number);
    if(live.id!==issue.node_id)throw Error('edited issue identity mismatch');
    issue={...live,node_id:live.id};
  }

  if (reconcileSchema && isBootstrapEnabled(config)) await ensureProjectSchema(project, [issue]);
  const { itemId } = await ensureProjectItem(project.id, issue.node_id);
  const status = issueStatusForAction(event.action, config.statusTransitions);
  await applyIssueFields(project, issue, itemId, status,{strict:useEditedFallback});
  console.log(`Synced Issue #${issue.number}: ${issue.title}`);
}

async function handleManualIssue(project, { reconcileSchema = true } = {}) {
  if (!manualIssueNumber) throw new Error('Manual execution requires a positive issue-number input.');

  const issue = await loadIssue(manualIssueNumber);
  if (reconcileSchema && isBootstrapEnabled(config)) await ensureProjectSchema(project, [issue]);
  const { itemId } = await ensureProjectItem(project.id, issue.id);
  const status = issue.state === 'CLOSED'
    ? config.statusTransitions.issueClosed
    : config.statusTransitions.issueOpened;

  await applyIssueFields(project, issue, itemId, status);
  console.log(`Manually synced Issue #${issue.number}: ${issue.title}`);
}

async function handlePullRequestEvent(project, { reconcileSchema = true } = {}) {
  const pullRequest = event.pull_request;
  if (!pullRequest?.node_id) throw new Error('Pull request event does not contain pull_request.node_id.');

  const issues = await closingIssuesForPullRequest(pullRequest.node_id);
  if (!issues.length) {
    console.log('No linked closing issues found for this pull request. Nothing to update.');
    return;
  }

  if (reconcileSchema && isBootstrapEnabled(config)) await ensureProjectSchema(project, issues);
  for (const linked of issues) {
    const issue=await loadIssue(linked.number);
    const targetStatus=linkedIssueTargetStatus(issue.state,
      {action:event.action,merged:pullRequest.merged,draft:pullRequest.draft},config.statusTransitions);
    if(!targetStatus)continue;
    const {itemId}=await ensureProjectItem(project.id,issue.id);
    await applyIssueFields(project,issue,itemId,targetStatus);
    console.log(`PR lifecycle moved Issue #${issue.number} -> ${targetStatus}`);
  }
}

async function runReceiptPilot() {
  const identity=await pilotIdentity({env:process.env,consumerRoot:process.cwd(),
    runtimeRoot:fileURLToPath(new URL('../',import.meta.url)),configFile:configPath});
  const context=await loadProjectContext();
  const projects=context.owner.projectsV2;
  if(!Array.isArray(projects?.nodes)||projects.totalCount!==projects.nodes.length||projects.pageInfo?.hasNextPage!==false)throw Error('incomplete owner project inventory');
  const matches=projects.nodes.filter(p=>p.title===config.project.title);
  if(matches.length!==1||context.repository.id!==identity.repositoryNodeId)throw Error('unique pre-provisioned pilot project required');
  const projectId=matches[0].id;
  const reader=createBootstrapGraphqlReader({graphql,owner:repositoryOwner,name:repositoryName,repositoryNodeId:identity.repositoryNodeId,projectId});
  await runBootstrapReceiptPilot({identity:{...identity,projectId},config,reader,
    bootstrap:async capturedIssues=>{
      // Refuse a nonempty target immediately before entering the canonical
      // bootstrap. This does not claim atomicity against external writers.
      if((await reader.readItems([])).totalCount!==0)throw Error('pilot acquired items concurrently');
      const project=await fetchProject(projectId);
      await bootstrapProject(project,context.repository,{freshProject:false,capturedIssues});
    },
    emit:raw=>emitPilotReceipt(raw,process.env)});
}

async function runProjectBootstrapPhase() {
  if(receiptPilot==='true'){
    await runReceiptPilot();
    return;
  }
  // For opted-in edited events, fallback can reconcile the current schema
  // but must never reimport/reset the mature backlog or create a Project.
  if(useEditedFallback){
    const existing=await resolveProject({allowCreate:false,waitForExisting:false,requireUnique:true});
    const issues=await schemaIssuesForCurrentEvent();
    await ensureRepositoryLinked(existing.project,existing.repository);
    await ensureProjectSchema(existing.project,issues,{freshProject:false});
    await ensureBoardView(existing.project);
    console.log('Non-destructive edited issue fallback schema reconciled.');
    return;
  }
  const resolution = await resolveProject({ allowCreate: true });
  const project = resolution.project;
  const manualFullBootstrap = eventName === 'workflow_dispatch' && !manualIssueNumber;
  const requiresFullBootstrap =
    resolution.created || manualFullBootstrap || !projectBootstrapComplete(project, resolution.repository);

  if (requiresFullBootstrap) {
    await bootstrapProject(project, resolution.repository, { freshProject: resolution.created });
    return;
  }

  // The reusable workflow serializes this phase across all Issue/PR runs.
  // Only this phase is allowed to mutate schema, preventing lost option
  // updates while preserving item-scoped concurrency for normal sync work.
  const issues = await schemaIssuesForCurrentEvent();
  await ensureRepositoryLinked(project, resolution.repository);
  await ensureProjectSchema(project, issues, { freshProject: false });
  await ensureBoardView(project);
  console.log(`Serialized bootstrap reconciliation complete for Project #${project.number}: ${project.title}`);
}

async function runFastPathOnly(){
  const output=decision=>fs.appendFileSync(process.env.GITHUB_OUTPUT,'fast-path-result='+decision+'\n');
  if(!process.env.GITHUB_OUTPUT)throw Error('missing workflow output');
  let result={decision:'fallback',reason:'not-eligible'};
  try{
    if(config.project.fastPath!==true||eventName!=='issues'||event.action!=='edited'||!event.issue?.node_id)throw Error('not eligible');
    const policy=config.project.fastPathProof;
    if(!policy||policy.receiptKind!=='read-only-observation'||policy.workflowPath!=='.github/workflows/bootstrap-proof.yml'||policy.configPath!=='.github/project-config.json'||configPath!==path.resolve(policy.configPath))throw Error('reviewed observation policy required');
    const actualRuntime=execFileSync('git',['rev-parse','HEAD'],{cwd:fileURLToPath(new URL('../',import.meta.url)),encoding:'utf8',timeout:10000}).trim();
    if(!/^[a-f0-9]{40}$/.test(process.env.APPFACTORY_EXPECTED_RUNTIME??'')||actualRuntime!==process.env.APPFACTORY_EXPECTED_RUNTIME)throw Error('immutable runtime required');
    const configDigest=createHash('sha256').update(fs.readFileSync(configPath)).digest('hex');
    const rest=createBootstrapReader({repository:repositoryFullName,token:process.env.GITHUB_TOKEN});
    const repo=await rest.repository();
    if(repo.id!==Number(process.env.GITHUB_REPOSITORY_ID)||repo.default_branch!==policy.defaultBranch||typeof repo.node_id!=='string')throw Error('repository identity mismatch');
    // Resolve only the project identity, not every owner's project schema.
    const projectId=await resolveObservationProject({graphql,config});
    const reader=createBootstrapGraphqlReader({graphql,owner:repositoryOwner,name:repositoryName,repositoryNodeId:repo.node_id,projectId});
    const recheckConfig=async()=>{
      const b=await rest.branch(policy.defaultBranch);
      const f=await rest.file(policy.configPath,b.commit.sha);
      return f.digest===configDigest;
    };
    result=await runEditedFastPath({config,eventName,event,repository:{id:repo.node_id},projectId,configDigest,
      collectProof:()=>collectBootstrapProof({reader:rest,policy,context:{repositoryId:repo.id,repositoryNodeId:repo.node_id,projectId,configDigest},nowSeconds:Math.floor(Date.now()/1000)}),
      readIssue:async number=>{
        const d=await graphql('query FastLiveIssue($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){id issue(number:$number){id number title body state updatedAt}}}',{owner:repositoryOwner,name:repositoryName,number});
        if(d?.repository?.id!==repo.node_id)throw Error('repository changed');
        return d.repository.issue;
      },
      readProject:reader.readCompactProject,readItems:reader.readTargetItem,recheckConfig,
      writeField:async variables=>{
        const d=await graphql('mutation SetProjectField($projectId:ID!,$itemId:ID!,$fieldId:ID!,$optionId:String!){updateProjectV2ItemFieldValue(input:{projectId:$projectId,itemId:$itemId,fieldId:$fieldId,value:{singleSelectOptionId:$optionId}}){projectV2Item{id}}}',variables);
        if(d?.updateProjectV2ItemFieldValue?.projectV2Item?.id!==variables.itemId)throw Error('field write not acknowledged');
      }});
  }catch{/* No eligible proof: continue through the serialized fallback. */}
  output(result.decision);
  console.log('Project edited fast path: '+result.decision+' ('+result.reason+')');
}

async function runProjectSyncPhase() {
  if(fastPathOnly==='true'){
    await runFastPathOnly();
    return;
  }
  const resolution = await resolveProject({
    allowCreate: false,
    waitForExisting: isBootstrapEnabled(config),
    requireUnique: useEditedFallback
  });
  const project = await fetchProject(resolution.project.id);

  if (explicitIssueSync) {
    await handleManualIssue(project, { reconcileSchema: false });
  } else if (eventName === 'workflow_dispatch') {
    if (manualIssueNumber) {
      await handleManualIssue(project, { reconcileSchema: false });
    } else if (isBootstrapEnabled(config)) {
      console.log('Bootstrap-only workflow_dispatch already reconciled the Project; no item sync required.');
    } else {
      throw new Error('Manual execution requires issue-number unless project.bootstrap is enabled.');
    }
  } else if (eventName === 'issues') {
    await handleIssueEvent(project, { reconcileSchema: false });
  } else if (eventName === 'pull_request') {
    await handlePullRequestEvent(project, { reconcileSchema: false });
  } else {
    console.log(`Unsupported event ${rawEventName}; nothing to do.`);
  }
}

async function runProjectAutomation() {
  if (executionMode === 'bootstrap') {
    await runProjectBootstrapPhase();
    return;
  }
  if (executionMode === 'sync') {
    await runProjectSyncPhase();
    return;
  }

  // Backward-compatible single-pass behavior for consumers that invoke the
  // Action directly instead of the reusable two-phase workflow.
  const resolution = await resolveProject();
  let project = resolution.project;
  let bootstrapAlreadyRan = false;

  if (resolution.created) {
    project = await bootstrapProject(project, resolution.repository, { freshProject: true });
    bootstrapAlreadyRan = true;
  }

  if (explicitIssueSync) {
    await handleManualIssue(project);
  } else if (eventName === 'workflow_dispatch') {
    if (manualIssueNumber) {
      await handleManualIssue(project);
    } else if (isBootstrapEnabled(config)) {
      if (!bootstrapAlreadyRan) {
        await bootstrapProject(project, resolution.repository, { freshProject: false });
      }
    } else {
      throw new Error('Manual execution requires issue-number unless project.bootstrap is enabled.');
    }
  } else if (eventName === 'issues') {
    await handleIssueEvent(project);
  } else if (eventName === 'pull_request') {
    await handlePullRequestEvent(project);
  } else {
    console.log(`Unsupported event ${rawEventName}; nothing to do.`);
  }
}

if (governanceMode === 'off') {
  await runProjectAutomation();
} else {
  const governanceExecution = await executeRepositoryGovernance({
    mode: governanceMode,
    repositoryFullName,
    policy: config.repository.governance,
    governanceToken,
    administrationCapabilityVerified: governanceAdministrationVerified
  });
  console.log(formatRepositoryGovernanceExecution(governanceExecution));
}
