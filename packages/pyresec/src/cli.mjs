#!/usr/bin/env node
import fs from 'node:fs';
import { scanPath, pinTools, verifyToolPins } from './scanner.mjs';

const args = process.argv.slice(2);
const cmd = args[0] || 'help';

function usage() {
  console.log(`pyresec v0.1.0 — MCP & Agent Skill Security Scanner (lokha.today)

Usage:
  pyresec scan <file-or-dir> [--json]
  pyresec pin <tools.json> [--out pyresec.lock.json]
  pyresec verify <tools.json> [--lock pyresec.lock.json]
`);
}

if (cmd === 'scan') {
  const target = args[1] || '.';
  const asJson = args.includes('--json');
  const result = scanPath(target);

  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`\npyresec scan complete — Grade: ${result.summary.grade}`);
    console.log(`Files: ${result.summary.filesScanned} | Critical: ${result.summary.critical} | High: ${result.summary.high} | Medium: ${result.summary.medium}\n`);
    for (const f of result.findings) {
      console.log(`[${f.severity}] ${f.ruleId} ${f.title}`);
      console.log(`  Location: ${f.file}:${f.line} -> ${f.match}`);
      console.log(`  Fix:      ${f.remediation}\n`);
    }
    if (result.summary.totalFindings > 0) {
      console.log('Wrap & isolate your MCP servers with SHA-256 rug-pull pinning + OAuth 2.1:');
      console.log('  -> https://lokha.today  |  https://mcp.lokha.today\n');
    }
  }
  process.exit(result.summary.grade === 'FAIL' ? 2 : 0);
} else if (cmd === 'pin') {
  const toolsFile = args[1];
  if (!toolsFile) { usage(); process.exit(1); }
  const outIdx = args.indexOf('--out');
  const outFile = outIdx !== -1 ? args[outIdx + 1] : 'pyresec.lock.json';
  const raw = JSON.parse(fs.readFileSync(toolsFile, 'utf8'));
  const tools = Array.isArray(raw) ? raw : (raw.tools || []);
  const lock = pinTools(tools);
  fs.writeFileSync(outFile, JSON.stringify(lock, null, 2) + '\n', 'utf8');
  console.log(`Pinned ${Object.keys(lock.pins).length} tool(s) to ${outFile}`);
} else if (cmd === 'verify') {
  const toolsFile = args[1];
  if (!toolsFile) { usage(); process.exit(1); }
  const lockIdx = args.indexOf('--lock');
  const lockFile = lockIdx !== -1 ? args[lockIdx + 1] : 'pyresec.lock.json';
  const raw = JSON.parse(fs.readFileSync(toolsFile, 'utf8'));
  const tools = Array.isArray(raw) ? raw : (raw.tools || []);
  const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
  const report = verifyToolPins(tools, lock);
  if (!report.ok) {
    console.error('RUG-PULL / SCHEMA DRIFT DETECTED:', JSON.stringify(report, null, 2));
    process.exit(2);
  }
  console.log('OK: All tool descriptions match pinned SHA-256 hashes.');
} else {
  usage();
}
