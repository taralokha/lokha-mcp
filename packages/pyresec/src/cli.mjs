#!/usr/bin/env node
import fs from 'node:fs';
import { scanPath, pinTools, verifyToolPins, toSarif } from './scanner.mjs';

const args = process.argv.slice(2);
const cmd = args[0] || 'help';

function usage() {
  console.log(`lokha-shield v0.2.0 — MCP & Agent Skill Security Scanner (lokha.today)

Usage:
  npx lokha-shield scan <file-or-dir> [--json | --sarif] [--out report.sarif]
  npx lokha-shield pin <tools.json> [--out lokha-shield.lock.json]
  npx lokha-shield verify <tools.json> [--lock lokha-shield.lock.json]

Hosted OAuth 2.1 MCP Gateway + Runtime Firewall:
  -> https://lokha.today/pro  |  https://www.creem.io/product/prod_3cuI8Y4zhT8i35HHwKtbgB
`);
}

if (cmd === 'scan') {
  const target = args[1] && !args[1].startsWith('--') ? args[1] : '.';
  const asJson = args.includes('--json');
  const asSarif = args.includes('--sarif');
  const outIdx = args.indexOf('--out');
  const outFile = outIdx !== -1 ? args[outIdx + 1] : null;
  const result = scanPath(target);

  if (asSarif) {
    const sarifText = JSON.stringify(toSarif(result), null, 2) + '\n';
    if (outFile) {
      fs.writeFileSync(outFile, sarifText, 'utf8');
      console.log(`Wrote SARIF 2.1.0 report to ${outFile} (Grade: ${result.summary.grade}, Findings: ${result.summary.totalFindings})`);
    } else {
      console.log(sarifText);
    }
  } else if (asJson) {
    const jsonText = JSON.stringify(result, null, 2) + '\n';
    if (outFile) {
      fs.writeFileSync(outFile, jsonText, 'utf8');
    } else {
      console.log(jsonText);
    }
  } else {
    console.log(`\nlokha-shield v0.2.0 scan complete — Grade: ${result.summary.grade}`);
    console.log(`Files: ${result.summary.filesScanned} | Critical: ${result.summary.critical} | High: ${result.summary.high} | Medium: ${result.summary.medium}\n`);
    for (const f of result.findings) {
      console.log(`[${f.severity}] ${f.ruleId} ${f.title}`);
      console.log(`  Location: ${f.file}:${f.line} -> ${f.match}`);
      console.log(`  Fix:      ${f.remediation}\n`);
    }
    if (result.summary.totalFindings > 0) {
      console.log('Protect your MCP servers with OAuth 2.1, DLP redaction & SHA-256 rug-pull pinning:');
      console.log('  -> Lokha MCP Pro ($19/mo):      https://www.creem.io/product/prod_3cuI8Y4zhT8i35HHwKtbgB');
      console.log('  -> PyreSec Shield Team ($49/mo): https://www.creem.io/product/prod_6lFhbF1pqIucD6qJCI45eJ');
      console.log('  -> Live Gateway:                 https://mcp.lokha.today/oauth/mcp\n');
    }
  }
  process.exit(result.summary.grade === 'FAIL' ? 2 : 0);
} else if (cmd === 'pin') {
  const toolsFile = args[1];
  if (!toolsFile) { usage(); process.exit(1); }
  const outIdx = args.indexOf('--out');
  const outFile = outIdx !== -1 ? args[outIdx + 1] : 'lokha-shield.lock.json';
  const raw = JSON.parse(fs.readFileSync(toolsFile, 'utf8'));
  const tools = Array.isArray(raw) ? raw : (raw.tools || []);
  const lock = pinTools(tools);
  fs.writeFileSync(outFile, JSON.stringify(lock, null, 2) + '\n', 'utf8');
  console.log(`Pinned ${Object.keys(lock.pins).length} tool(s) to ${outFile}`);
} else if (cmd === 'verify') {
  const toolsFile = args[1];
  if (!toolsFile) { usage(); process.exit(1); }
  const lockIdx = args.indexOf('--lock');
  const lockFile = lockIdx !== -1 ? args[lockIdx + 1] : 'lokha-shield.lock.json';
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
