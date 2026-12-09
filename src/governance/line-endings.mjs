// Pure, read-only line-ending policy rule for Repository Governance.
//
// The rule inspects the text of a repository's top-level .gitattributes and
// decides whether it declares an LF working-tree policy for every path. It
// never produces file content: the file belongs to the repository, and the
// governance plan reports a finding instead of reconciling it.
//
// Semantics follow gitattributes(5): later lines override earlier ones for the
// same path, `attr` sets, `-attr` unsets, `!attr` returns to unspecified and
// `attr=value` assigns a value. Setting `eol` implies `text` unless `text` is
// unset. Macros (`[attr]name ...` and the built-in `binary`) are expanded.

export const GITATTRIBUTES_PATH = '.gitattributes';
export const LINE_ENDING_MODES = Object.freeze(['advisory', 'off']);
export const DEFAULT_LINE_ENDING_MODE = 'advisory';
export const RECOMMENDED_GITATTRIBUTES_RULE = '* text=auto eol=lf';

const CATCH_ALL_PATTERNS = new Set(['*', '**']);
const BUILT_IN_MACROS = Object.freeze({ binary: Object.freeze(['-diff', '-merge', '-text']) });
const MAX_MACRO_DEPTH = 8;

function parsePattern(line) {
  if (!line.startsWith('"')) {
    const match = /^(\S+)\s*(.*)$/.exec(line);
    return match ? { pattern: match[1], rest: match[2] } : null;
  }

  let pattern = '';
  for (let index = 1; index < line.length; index += 1) {
    const character = line[index];
    if (character === '\\' && index + 1 < line.length) {
      pattern += line[index + 1];
      index += 1;
    } else if (character === '"') {
      return { pattern, rest: line.slice(index + 1).trim() };
    } else {
      pattern += character;
    }
  }
  return null;
}

function parseToken(token) {
  if (token.startsWith('-')) return { name: token.slice(1), value: false };
  if (token.startsWith('!')) return { name: token.slice(1), value: undefined };
  const separator = token.indexOf('=');
  if (separator === -1) return { name: token, value: true };
  return { name: token.slice(0, separator), value: token.slice(separator + 1) };
}

export function parseGitattributes(content) {
  if (typeof content !== 'string') {
    throw new Error('.gitattributes content must be a string.');
  }

  const rules = [];
  const macros = new Map(Object.entries(BUILT_IN_MACROS));
  for (const rawLine of content.replace(/^﻿/, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const parsed = parsePattern(line);
    if (!parsed) continue;
    const tokens = parsed.rest.split(/\s+/).filter(Boolean);

    if (parsed.pattern.startsWith('[attr]')) {
      const name = parsed.pattern.slice('[attr]'.length);
      if (name) macros.set(name, tokens);
      continue;
    }
    // Negative patterns are forbidden by Git and ignored.
    if (parsed.pattern.startsWith('!')) continue;

    rules.push({ pattern: parsed.pattern, attributes: tokens.map(parseToken) });
  }
  return { rules, macros };
}

function applyAttributes(state, attributes, macros, depth = 0) {
  for (const { name, value } of attributes) {
    if (value === undefined) {
      state.delete(name);
    } else {
      state.set(name, value);
    }
    if (value === true && macros.has(name) && depth < MAX_MACRO_DEPTH) {
      applyAttributes(state, macros.get(name).map(parseToken), macros, depth + 1);
    }
  }
}

function describeState(state) {
  const parts = [];
  for (const name of ['text', 'eol']) {
    if (!state.has(name)) continue;
    const value = state.get(name);
    parts.push(value === true ? name : value === false ? `-${name}` : `${name}=${value}`);
  }
  return parts.join(' ');
}

// Returns the effective catch-all line-ending declaration of a .gitattributes
// document and whether it guarantees LF working-tree files for every path.
export function analyzeGitattributesLineEndings(content) {
  const { rules, macros } = parseGitattributes(content);
  const catchAll = new Map();
  const scopedLfPatterns = [];

  for (const rule of rules) {
    if (CATCH_ALL_PATTERNS.has(rule.pattern)) {
      applyAttributes(catchAll, rule.attributes, macros);
      continue;
    }
    const scoped = new Map();
    applyAttributes(scoped, rule.attributes, macros);
    if (scoped.get('eol') === 'lf' && !scopedLfPatterns.includes(rule.pattern)) {
      scopedLfPatterns.push(rule.pattern);
    }
  }

  const eol = catchAll.get('eol');
  const text = catchAll.get('text');
  let reason;
  if (eol === 'lf' && text !== false) {
    reason = null;
  } else if (eol === 'lf') {
    reason = 'text-unset';
  } else if (typeof eol === 'string') {
    reason = 'eol-not-lf';
  } else if (scopedLfPatterns.length) {
    reason = 'scoped-only';
  } else {
    reason = 'no-eol';
  }

  return {
    compliant: reason === null,
    reason,
    catchAll: describeState(catchAll) || null,
    scopedLfPatterns
  };
}

const REMEDIATION =
  `Add "${RECOMMENDED_GITATTRIBUTES_RULE}" as the first rule of ${GITATTRIBUTES_PATH} on the `
  + 'default branch, then run "git add --renormalize ." in a pull request.';

function nonCompliantMessage(analysis) {
  switch (analysis.reason) {
    case 'text-unset':
      return `${GITATTRIBUTES_PATH} sets eol=lf for every path but also unsets text `
        + `("* ${analysis.catchAll}"), so Git applies no line-ending conversion.`;
    case 'eol-not-lf':
      return `${GITATTRIBUTES_PATH} declares "* ${analysis.catchAll}" instead of an LF policy.`;
    case 'scoped-only':
      return `${GITATTRIBUTES_PATH} declares eol=lf only for ${analysis.scopedLfPatterns.join(', ')}; `
        + 'other files still follow each checkout\'s core.autocrlf setting.';
    default:
      return `${GITATTRIBUTES_PATH} declares no line-ending policy for every path`
        + `${analysis.catchAll ? ` ("* ${analysis.catchAll}")` : ''}; files follow each checkout's `
        + 'core.autocrlf setting.';
  }
}

function unknownMessage(observation) {
  const detail = Number.isInteger(observation.httpStatus)
    ? ` (GitHub HTTP ${observation.httpStatus})`
    : observation.reason === 'unsupported-client'
      ? ' (the governance client cannot read repository contents)'
      : '';
  return `could not read ${GITATTRIBUTES_PATH} on "${observation.ref}"${detail}. `
    + 'Grant the governance credential Contents: read to enable this advisory check, or set '
    + 'repository.governance.lineEndings.mode to "off".';
}

// Maps a discovery observation to an advisory, read-only plan finding.
// observation.state is one of: present (with content), absent, unknown.
export function evaluateLineEndingPolicy({ mode = DEFAULT_LINE_ENDING_MODE, observation } = {}) {
  if (mode === 'off') {
    return { mode: 'off', status: 'disabled', level: null, path: GITATTRIBUTES_PATH, message: null };
  }
  if (!LINE_ENDING_MODES.includes(mode)) {
    throw new Error(`Unsupported line-ending policy mode: "${mode}".`);
  }

  const base = { mode, path: GITATTRIBUTES_PATH, ref: observation?.ref ?? null };
  if (observation?.state === 'absent') {
    return {
      ...base,
      status: 'missing-file',
      level: 'warning',
      message: `${GITATTRIBUTES_PATH} is missing on "${base.ref}"; line endings follow each `
        + `checkout's core.autocrlf setting. ${REMEDIATION}`
    };
  }
  if (observation?.state === 'present' && typeof observation.content === 'string') {
    const analysis = analyzeGitattributesLineEndings(observation.content);
    if (analysis.compliant) {
      return {
        ...base,
        status: 'compliant',
        level: 'info',
        analysis,
        message: `${GITATTRIBUTES_PATH} declares "* ${analysis.catchAll}" for every path.`
      };
    }
    return {
      ...base,
      status: 'missing-policy',
      level: 'warning',
      analysis,
      message: `${nonCompliantMessage(analysis)} ${REMEDIATION}`
    };
  }

  return {
    ...base,
    status: 'unknown',
    level: 'notice',
    httpStatus: Number.isInteger(observation?.httpStatus) ? observation.httpStatus : null,
    message: unknownMessage({ ...observation, ref: base.ref ?? 'default branch' })
  };
}
