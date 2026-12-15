function assertRepositoryIdentity(repositoryFullName, repository) {
  if (
    typeof repository?.full_name !== 'string'
    || repository.full_name.toLowerCase() !== repositoryFullName.toLowerCase()
  ) {
    throw new Error(
      `GitHub returned repository "${repository?.full_name || '(unknown)'}" while inspecting `
      + `"${repositoryFullName}".`
    );
  }
}

function defaultBranchFrom(repository) {
  const defaultBranch = typeof repository?.default_branch === 'string'
    ? repository.default_branch.trim()
    : '';
  if (!defaultBranch) {
    throw new Error('GitHub repository metadata does not expose a valid default branch.');
  }
  return defaultBranch;
}

export async function discoverRepositoryGovernanceState({
  repositoryFullName,
  client,
  repository: suppliedRepository
}) {
  if (!client) throw new Error('A repository governance client is required for discovery.');

  const repository = suppliedRepository ?? await client.getRepository(repositoryFullName);
  assertRepositoryIdentity(repositoryFullName, repository);
  const defaultBranch = defaultBranchFrom(repository);

  const [rulesets, classicBranchProtection] = await Promise.all([
    client.listRepositoryRulesets(repositoryFullName),
    client.getBranchProtection(repositoryFullName, defaultBranch)
  ]);
  if (!Array.isArray(rulesets)) {
    throw new Error('GitHub returned an invalid repository ruleset collection.');
  }
  if (
    classicBranchProtection !== null
    && (typeof classicBranchProtection !== 'object' || Array.isArray(classicBranchProtection))
  ) {
    throw new Error('GitHub returned invalid classic branch-protection data.');
  }

  return {
    repositoryFullName: repository.full_name,
    visibility: repository.visibility ?? (repository.private ? 'private' : 'public'),
    defaultBranch,
    rulesets,
    classicBranchProtection
  };
}

const GITATTRIBUTES_FILE = '.gitattributes';

function unknownObservation(ref, reason, httpStatus = null) {
  return { state: 'unknown', path: GITATTRIBUTES_FILE, ref, reason, httpStatus };
}

// Read-only observation of the default branch's top-level .gitattributes for
// the advisory line-ending check. Never throws for permission or transport
// failures: the check is advisory and must not block governance.
// GitHub answers 404 both for a missing file and for content the credential
// cannot read, so a 404 is confirmed absent only by the root listing.
export async function discoverGitattributesState({ repositoryFullName, defaultBranch, client }) {
  if (
    typeof client?.getRepositoryTextFile !== 'function'
    || typeof client?.listRepositoryDirectory !== 'function'
  ) {
    return unknownObservation(defaultBranch, 'unsupported-client');
  }

  try {
    const file = await client.getRepositoryTextFile(
      repositoryFullName,
      GITATTRIBUTES_FILE,
      defaultBranch
    );
    if (file) {
      return {
        state: 'present',
        path: GITATTRIBUTES_FILE,
        ref: defaultBranch,
        content: file.text
      };
    }

    const root = await client.listRepositoryDirectory(repositoryFullName, '', defaultBranch);
    if (!root) return unknownObservation(defaultBranch, 'not-readable', 404);
    if (root.complete && !root.entries.some((entry) => entry.name === GITATTRIBUTES_FILE)) {
      return { state: 'absent', path: GITATTRIBUTES_FILE, ref: defaultBranch };
    }
    return unknownObservation(defaultBranch, 'not-readable', 404);
  } catch (error) {
    const status = Number.isInteger(error?.status) ? error.status : null;
    return unknownObservation(defaultBranch, 'read-failed', status);
  }
}
