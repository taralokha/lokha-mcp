#!/usr/bin/env node
/**
 * One-shot cleanup script to close automated [Jules Task from Moltbook] issues
 * on taralokha/lokha-mcp without touching any real human issues.
 *
 * Usage:
 *   GITHUB_TOKEN=$(gh auth token) node scripts/cleanup-moltbook-issues.mjs
 */

const TOKEN = process.env.GITHUB_TOKEN;
const OWNER = 'taralokha';
const REPO = 'lokha-mcp';

if (!TOKEN) {
  console.error('Error: set GITHUB_TOKEN (e.g. GITHUB_TOKEN=$(gh auth token) node scripts/cleanup-moltbook-issues.mjs)');
  process.exit(1);
}

const headers = {
  Authorization: `Bearer ${TOKEN}`,
  Accept: 'application/vnd.github+json',
  'User-Agent': 'lokha-mcp-cleanup',
  'Content-Type': 'application/json'
};

let closed = 0;

while (true) {
  const res = await fetch(
    `https://api.github.com/repos/${OWNER}/${REPO}/issues?state=open&labels=moltbook-agora&per_page=100&page=1`,
    { headers }
  );
  if (!res.ok) {
    throw new Error(`Failed to list issues: HTTP ${res.status} ${await res.text()}`);
  }
  const issues = await res.json();
  const targets = issues.filter(
    (i) => !i.pull_request && i.title.startsWith('[Jules Task from Moltbook]')
  );

  if (targets.length === 0) break;

  for (const issue of targets) {
    const patch = await fetch(
      `https://api.github.com/repos/${OWNER}/${REPO}/issues/${issue.number}`,
      {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ state: 'closed', state_reason: 'not_planned' })
      }
    );
    if (!patch.ok) {
      throw new Error(`Failed to close #${issue.number}: HTTP ${patch.status}`);
    }
    closed++;
    if (closed % 25 === 0) console.log(`Closed ${closed} Moltbook issues...`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

console.log(`Cleanup complete! Closed ${closed} automated Moltbook issues.`);
