#!/usr/bin/env node
import { verifyTerminalOutcomes } from "../../src/impact/terminal-proof.mjs";
try {
  const result = verifyTerminalOutcomes(JSON.parse(process.env.NEEDS ?? ""), JSON.parse(process.env.TERMINAL_POLICY ?? ""));
  console.log(JSON.stringify(result));
  if (!result.valid) process.exitCode = 1;
} catch {
  console.error("Terminal verification inputs are missing or invalid.");
  process.exitCode = 1;
}
