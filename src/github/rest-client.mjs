const DEFAULT_API_BASE_URL = 'https://api.github.com';
const DEFAULT_API_VERSION = '2026-03-10';
const DEFAULT_USER_AGENT = 'AppFactory-Project-Automation';

export class GitHubRestError extends Error {
  constructor(message, { status, method, path, response } = {}) {
    super(message);
    this.name = 'GitHubRestError';
    this.status = status;
    this.method = method;
    this.path = path;
    this.response = response;
  }
}

export function parseRepositoryFullName(repositoryFullName) {
  if (typeof repositoryFullName !== 'string') {
    throw new Error('repositoryFullName must be an owner/name string.');
  }

  const parts = repositoryFullName.trim().split('/');
  if (parts.length !== 2 || parts.some((part) => !part)) {
    throw new Error(`Invalid repositoryFullName: "${repositoryFullName}". Expected owner/name.`);
  }

  return { owner: parts[0], repository: parts[1] };
}

function responseMessage(payload, response) {
  if (payload && typeof payload === 'object' && typeof payload.message === 'string') {
    return payload.message;
  }
  return response.statusText || 'Request failed';
}

function normalizedBaseUrl(value) {
  const baseUrl = String(value || DEFAULT_API_BASE_URL).trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(baseUrl)) {
    throw new Error('apiBaseUrl must be an absolute HTTP(S) URL.');
  }
  return baseUrl;
}

export function createGitHubRestClient({
  token,
  fetchImpl = globalThis.fetch,
  apiBaseUrl = DEFAULT_API_BASE_URL,
  apiVersion = DEFAULT_API_VERSION,
  userAgent = DEFAULT_USER_AGENT
} = {}) {
  if (typeof token !== 'string' || !token.trim()) {
    throw new Error('A GitHub token is required to create the REST client.');
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetchImpl must be a function.');
  }

  const baseUrl = normalizedBaseUrl(apiBaseUrl);
  const authorization = `Bearer ${token.trim()}`;

  async function request(method, path, { body, query } = {}) {
    const url = new URL(`${baseUrl}${path}`);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }

    const response = await fetchImpl(url, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: authorization,
        'Content-Type': 'application/json',
        'User-Agent': userAgent,
        'X-GitHub-Api-Version': apiVersion
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });

    const rawBody = await response.text();
    let payload = null;
    if (rawBody) {
      try {
        payload = JSON.parse(rawBody);
      } catch {
        payload = rawBody;
      }
    }

    if (!response.ok) {
      const message = responseMessage(payload, response);
      throw new GitHubRestError(
        `GitHub REST ${method} ${path} failed with HTTP ${response.status}: ${message}`,
        { status: response.status, method, path, response: payload }
      );
    }

    return payload;
  }

  function rulesetsPath(repositoryFullName, rulesetId) {
    const { owner, repository } = parseRepositoryFullName(repositoryFullName);
    const root = `${repositoryPath(repositoryFullName)}/rulesets`;
    if (rulesetId === undefined) return root;
    if (!Number.isSafeInteger(rulesetId) || rulesetId <= 0) {
      throw new Error(`rulesetId must be a positive safe integer, got: ${rulesetId}.`);
    }
    return `${root}/${rulesetId}`;
  }

  function repositoryPath(repositoryFullName) {
    const { owner, repository } = parseRepositoryFullName(repositoryFullName);
    return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`;
  }

  function branchProtectionPath(repositoryFullName, branchName) {
    if (typeof branchName !== 'string' || !branchName.trim()) {
      throw new Error('branchName must be a non-empty string.');
    }
    return `${repositoryPath(repositoryFullName)}/branches/${encodeURIComponent(branchName.trim())}/protection`;
  }

  function contentsPath(repositoryFullName, contentPath) {
    if (typeof contentPath !== 'string') throw new Error('contentPath must be a string.');
    const segments = contentPath.split('/').filter(Boolean);
    if (segments.some((segment) => segment === '.' || segment === '..')) {
      throw new Error('contentPath must not contain relative segments.');
    }
    const suffix = segments.map((segment) => encodeURIComponent(segment)).join('/');
    return `${repositoryPath(repositoryFullName)}/contents${suffix ? `/${suffix}` : ''}`;
  }

  function contentsRef(ref) {
    if (typeof ref !== 'string' || !ref.trim()) throw new Error('ref must be a non-empty string.');
    return ref.trim();
  }

  return Object.freeze({
    getRepository(repositoryFullName) {
      return request('GET', repositoryPath(repositoryFullName));
    },

    getBranch(repositoryFullName, branchName) {
      if (typeof branchName !== 'string' || !branchName.trim()) throw new Error('Branch name required.');
      return request('GET', repositoryPath(repositoryFullName) + '/branches/' + encodeURIComponent(branchName));
    },

    getIssue(repositoryFullName, number) {
      if (!Number.isSafeInteger(number) || number < 1) throw new Error('Issue number required.');
      return request('GET', repositoryPath(repositoryFullName) + '/issues/' + number);
    },

    // Deliberate, bounded issue update. Call only after the acceptance gate.
    updateReconciledIssue(repositoryFullName, number, {body, close = false}) {
      if (!Number.isSafeInteger(number) || number < 1 || typeof body !== 'string' || !body || Buffer.byteLength(body,'utf8') > 65536 || typeof close !== 'boolean') throw new Error('Invalid reconciliation update.');
      return request('PATCH', repositoryPath(repositoryFullName) + '/issues/' + number, {
        body: {body, ...(close ? {state:'closed',state_reason:'completed'} : {})}
      });
    },

    getCommit(repositoryFullName, revision) {
      if (!/^[a-f0-9]{40}$/.test(revision ?? '')) throw Error('Invalid commit revision.');
      return request('GET', repositoryPath(repositoryFullName) + '/commits/' + revision, {query:{per_page:300}});
    },

    listCommitPullRequests(repositoryFullName, revision) {
      if (!/^[a-f0-9]{40}$/.test(revision ?? '')) throw Error('Invalid commit revision.');
      return request('GET', repositoryPath(repositoryFullName) + '/commits/' + revision + '/pulls', {query:{per_page:100}});
    },

    listRecentClosedPullRequests(repositoryFullName, branch) {
      if(typeof branch!=='string'||!branch.trim())throw Error('Invalid branch.');
      return request('GET', repositoryPath(repositoryFullName) + '/pulls', {query:{state:'closed',base:branch,sort:'updated',direction:'desc',per_page:50}});
    },

    async getMergedReconciliationRecord(repositoryFullName, revision, pr) {
      if (!/^[a-f0-9]{40}$/.test(revision ?? '') || !Number.isSafeInteger(pr) || pr<1) throw Error('Invalid merge record scope.');
      try {
        return await request('GET', repositoryPath(repositoryFullName) + '/contents/.appfactory/reconciliation/pr-' + pr + '.json', {query:{ref:revision}});
      } catch(error) {
        if(error instanceof GitHubRestError && error.status===404)return null;
        throw error;
      }
    },

    getReconciliationRecord(repositoryFullName, revision) {
      if (!/^[a-f0-9]{40}$/.test(revision ?? '')) throw new Error('Immutable approval revision required.');
      return request('GET', repositoryPath(repositoryFullName) + '/contents/.appfactory/issue-reconciliation.json', {query:{ref:revision}});
    },

    getPullRequest(repositoryFullName, number) {
      if (!Number.isSafeInteger(number) || number < 1) throw new Error('PR number required.');
      return request('GET', repositoryPath(repositoryFullName) + '/pulls/' + number);
    },

    async getPullRequestMergeEvidence(repositoryFullName, number) {
      if (!Number.isSafeInteger(number) || number < 1) throw Error('PR number required.');
      const {owner,repository}=parseRepositoryFullName(repositoryFullName);
      const result=await request('POST','/graphql',{body:{
        query:'query ReconciliationMerge($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){nameWithOwner pullRequest(number:$number){number merged mergeCommit{oid} baseRefName baseRepository{nameWithOwner} headRepository{nameWithOwner} headRefOid mergedBy{__typename ... on User{databaseId}}}}}',
        variables:{owner,name:repository,number}
      }});
      if(result?.errors?.length||result?.data?.repository?.nameWithOwner!==repositoryFullName)throw Error('GraphQL merge evidence unavailable.');
      const pr=result.data.repository.pullRequest;
      if(!pr)throw Error('GraphQL PR unavailable.');
      return {number:pr.number,merged:pr.merged,merge_commit_sha:pr.mergeCommit?.oid,
        base:{ref:pr.baseRefName,repo:{full_name:pr.baseRepository?.nameWithOwner}},
        head:{sha:pr.headRefOid,repo:{full_name:pr.headRepository?.nameWithOwner}},
        merged_by:{type:pr.mergedBy?.__typename,id:pr.mergedBy?.databaseId}};
    },

    async listPullRequestReviews(repositoryFullName, number) {
      if (!Number.isSafeInteger(number) || number < 1) throw new Error('PR number required.');
      const reviews = [];
      for (let page = 1; page <= 20; page++) {
        const result = await request('GET', repositoryPath(repositoryFullName) + '/pulls/' + number + '/reviews', {
          query: { per_page: 100, page }
        });
        if (!Array.isArray(result)) throw new Error('Invalid PR review collection.');
        reviews.push(...result);
        if (result.length < 100) return reviews;
      }
      throw new Error('PR review collection incomplete.');
    },

    getWorkflowAttemptJobs(repositoryFullName, id, attempt) {
      if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(attempt) || attempt < 1) throw Error('Invalid workflow attempt.');
      return request('GET', repositoryPath(repositoryFullName) + '/actions/runs/' + id + '/attempts/' + attempt + '/jobs', {query:{per_page:100}});
    },

    getWorkflowRun(repositoryFullName, id) {
      if (!Number.isSafeInteger(id) || id < 1) throw new Error('Workflow run ID required.');
      return request('GET', repositoryPath(repositoryFullName) + '/actions/runs/' + id);
    },

    getDeployment(repositoryFullName, id) {
      if (!Number.isSafeInteger(id) || id < 1) throw new Error('Deployment ID required.');
      return request('GET', repositoryPath(repositoryFullName) + '/deployments/' + id);
    },

    listLatestDeploymentStatuses(repositoryFullName, id) {
      if (!Number.isSafeInteger(id) || id < 1) throw new Error('Deployment ID required.');
      return request('GET', repositoryPath(repositoryFullName) + '/deployments/' + id + '/statuses', { query: { per_page: 1 } });
    },


    async getBranchProtection(repositoryFullName, branchName) {
      try {
        return await request('GET', branchProtectionPath(repositoryFullName, branchName));
      } catch (error) {
        if (error instanceof GitHubRestError && error.status === 404) return null;
        throw error;
      }
    },

    // Read-only text file at a ref. Returns null when GitHub answers 404; every
    // other failure is a GitHubRestError so callers can classify permissions.
    async getRepositoryTextFile(repositoryFullName, filePath, ref) {
      let payload;
      try {
        payload = await request('GET', contentsPath(repositoryFullName, filePath), {
          query: { ref: contentsRef(ref) }
        });
      } catch (error) {
        if (error instanceof GitHubRestError && error.status === 404) return null;
        throw error;
      }
      if (
        !payload || typeof payload !== 'object' || Array.isArray(payload)
        || payload.type !== 'file' || payload.encoding !== 'base64'
        || typeof payload.content !== 'string'
      ) {
        throw new Error(`GitHub returned no readable text content for "${filePath}".`);
      }
      return {
        path: payload.path,
        sha: payload.sha,
        text: Buffer.from(payload.content, 'base64').toString('utf8')
      };
    },

    // Read-only directory listing at a ref. GitHub lists at most 1,000 entries;
    // `complete` is false when that limit may have truncated the listing.
    async listRepositoryDirectory(repositoryFullName, directoryPath, ref) {
      let payload;
      try {
        payload = await request('GET', contentsPath(repositoryFullName, directoryPath), {
          query: { ref: contentsRef(ref) }
        });
      } catch (error) {
        if (error instanceof GitHubRestError && error.status === 404) return null;
        throw error;
      }
      if (!Array.isArray(payload)) {
        throw new Error(`GitHub returned no directory listing for "${directoryPath || '/'}".`);
      }
      return {
        entries: payload.map((entry) => ({ name: entry?.name, type: entry?.type })),
        complete: payload.length < 1000
      };
    },

    async listRepositoryRulesets(repositoryFullName) {
      const result = [];
      for (let page = 1; page <= 100; page += 1) {
        const payload = await request('GET', rulesetsPath(repositoryFullName), {
          query: {
            includes_parents: false,
            targets: 'branch',
            per_page: 100,
            page
          }
        });
        if (!Array.isArray(payload)) {
          throw new Error('GitHub returned an invalid repository ruleset collection.');
        }
        result.push(...payload);
        if (payload.length < 100) return result;
      }
      throw new Error('Repository ruleset pagination exceeded the 10,000-item safety limit.');
    },

    getRepositoryRuleset(repositoryFullName, rulesetId) {
      return request('GET', rulesetsPath(repositoryFullName, rulesetId), {
        query: { includes_parents: false }
      });
    },

    createRepositoryRuleset(repositoryFullName, payload) {
      return request('POST', rulesetsPath(repositoryFullName), { body: payload });
    },

    updateRepositoryRuleset(repositoryFullName, rulesetId, payload) {
      return request('PUT', rulesetsPath(repositoryFullName, rulesetId), { body: payload });
    }
  });
}
