// Direct impact routing only: no prior-run reuse or release authorization.
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const id = value => typeof value === "string" && /^[A-Za-z_][A-Za-z0-9_-]*$/.test(value) && !["__proto__", "constructor", "prototype"].includes(value);
const uniqueIds = value => Array.isArray(value) && value.every(id) && new Set(value).size === value.length;
const own = (value, key) => Object.hasOwn(value, key);
const reject = reason => ({ valid: false, reason });

export function verifyTerminalOutcomes(needs, policy) {
  if (!record(needs) || !record(policy)) return reject("invalid-input");
  const { impactJob, gateJobs, alwaysJobs } = policy;
  if (!id(impactJob) || !record(gateJobs) || !uniqueIds(alwaysJobs)) return reject("invalid-policy");
  const entries = Object.entries(gateJobs);
  if (!entries.length || entries.some(([gate, jobs]) => !id(gate) || !uniqueIds(jobs) || !jobs.length)) return reject("invalid-mapping");
  const mapped = new Set(entries.flatMap(([, jobs]) => jobs));
  if (mapped.has(impactJob) || alwaysJobs.includes(impactJob)) return reject("invalid-job-role");
  const expected = new Set([impactJob, ...alwaysJobs, ...mapped]);
  if (Object.keys(needs).length !== expected.size || [...expected].some(job => !own(needs, job))) return reject("job-inventory-mismatch");
  const impact = needs[impactJob];
  if (!record(impact) || impact.result !== "success") return reject("impact-not-successful");
  let selected;
  try {
    if (typeof impact.outputs?.gates !== "string") return reject("missing-gate-output");
    selected = JSON.parse(impact.outputs.gates);
  } catch { return reject("malformed-gate-output"); }
  if (!uniqueIds(selected)) return reject("invalid-gate-output");
  if (selected.some(gate => !own(gateJobs, gate))) return reject("unknown-selected-gate");
  const required = new Set([...alwaysJobs, ...selected.flatMap(gate => gateJobs[gate])]);
  const invalid = [];
  for (const job of expected) {
    if (job === impactJob) continue;
    const result = needs[job]?.result;
    if (required.has(job) ? result !== "success" : !["success", "skipped"].includes(result)) invalid.push(job);
  }
  if (invalid.length) return { valid: false, reason: "job-outcome-mismatch", invalid, required: [...required] };
  return { valid: true, reason: "exact-outcomes", required: [...required], selected };
}
