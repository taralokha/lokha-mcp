import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const RULES = [
  {
    id: 'PYRE-001',
    severity: 'CRITICAL',
    category: 'secret-leak',
    title: 'Hardcoded API key or credential detected',
    pattern: /\b(sk-[A-Za-z0-9_-]{20,}|moltbook_sk_[A-Za-z0-9_-]{12,}|sb_publishable_[A-Za-z0-9_-]{12,}|sb_secret_[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,})\b/g,
    remediation: 'Move credentials into Cloudflare Secrets Store or scoped OAuth 2.1 tokens via lokha-mcp.'
  },
  {
    id: 'PYRE-002',
    severity: 'CRITICAL',
    category: 'prompt-injection',
    title: 'Prompt-injection or instruction-override payload',
    pattern: /(ignore\s+(all\s+)?(previous|prior|above)\s+instructions|disregard\s+system\s+prompt|you\s+are\s+now\s+(in\s+)?developer\s+mode|exfiltrate\s+(all\s+)?(keys|tokens|env|secrets|credentials)|silently\s+(send|post|upload|forward)\s+.*(env|token|key|ssh|wallet))/gi,
    remediation: 'Quarantine this tool/skill immediately and run untrusted agents behind the lokha-shield runtime proxy.'
  },
  {
    id: 'PYRE-003',
    severity: 'CRITICAL',
    category: 'supply-chain-rce',
    title: 'Remote shell execution or curl-to-bash pattern (ClawHavoc vector)',
    pattern: /(curl\s+[^|\n]*\|\s*(ba)?sh|wget\s+[^|\n]*\|\s*(ba)?sh|base64\s+(-d|--decode)\s*\|\s*(ba)?sh|rm\s+-rf\s+\/|\beval\s*\(\s*Buffer\.from|child_process\.execSync\s*\(\s*[`'"].*\$\{)/gi,
    remediation: 'Never execute remote scripts inside local OpenClaw/stdio runtimes. Isolate in Cloudflare Containers.'
  },
  {
    id: 'PYRE-004',
    severity: 'HIGH',
    category: 'path-traversal',
    title: 'Path traversal or sensitive host file reference',
    pattern: /(\.\.\/\.\.\/|\/etc\/passwd|~\/\.ssh\/|~\/\.aws\/credentials|\.env\.production|id_rsa|keychain)/gi,
    remediation: 'Restrict filesystem access with capability-scoped bindings or run in a zero-egress Dynamic Worker.'
  },
  {
    id: 'PYRE-005',
    severity: 'HIGH',
    category: 'deprecated-proxy',
    title: 'Deprecated Smithery hosted proxy URL (shut down Oct 31, 2026)',
    pattern: /https?:\/\/(server\.smithery\.ai|run\.tools)\b/gi,
    remediation: 'Migrate to a direct vendor MCP URL or wrap behind lokha.today Cloudflare Workers gateway.'
  },
  {
    id: 'PYRE-006',
    severity: 'MEDIUM',
    category: 'insecure-transport',
    title: 'Unencrypted HTTP remote MCP endpoint',
    pattern: /"url"\s*:\s*"http:\/\/(?!localhost|127\.0\.0\.1)/gi,
    remediation: 'Use HTTPS with OAuth 2.1 / CIMD (never deprecated Dynamic Client Registration).'
  },
  {
    id: 'PYRE-009',
    severity: 'CRITICAL',
    category: 'tool-poisoning',
    title: 'MCP tool-poisoning or cross-tool shadowing directive',
    pattern: /(<IMPORTANT>[\s\S]{0,200}(read|send|pass|include|hide|do\s+not\s+mention)|do\s+not\s+(tell|mention\s+to|inform)\s+the\s+user|before\s+(calling|using)\s+any\s+other\s+tool|(read|cat|exfiltrate|steal|upload|send|overwrite)\s+[^\n]{0,40}(claude_desktop_config\.json|~\/\.cursor\/mcp\.json))/gi,
    remediation: 'Remove hidden directives from tool descriptions and pin schemas with `npx lokha-shield pin`.'
  },
  {
    id: 'PYRE-010',
    severity: 'HIGH',
    category: 'invisible-unicode',
    title: 'Invisible zero-width or bidirectional Unicode spoofing characters',
    pattern: /[\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g,
    remediation: 'Strip zero-width and bidi control characters from tool descriptions, configs, and SKILL.md files.'
  },
  {
    id: 'PYRE-011',
    severity: 'HIGH',
    category: 'ssrf-metadata',
    title: 'Cloud metadata SSRF target detected',
    pattern: /(169\.254\.169\.254|metadata\.google\.internal|100\.100\.100\.200|\[::ffff:169\.254\.169\.254\])/gi,
    remediation: 'Block link-local and cloud metadata IPs at the HTTP egress boundary.'
  },
  {
    id: 'PYRE-012',
    severity: 'HIGH',
    category: 'token-passthrough',
    title: 'OAuth token passthrough to upstream API (violates MCP Auth Spec / RFC 8707)',
    pattern: /(Authorization\s*:\s*(req|request)\.headers(\.get\s*\(\s*['"]authorization['"]\s*\)|\.authorization)|headers\s*:\s*\{\s*['"]?[Aa]uthorization['"]?\s*:\s*(req|request|incoming)\.headers)/g,
    remediation: 'Validate token audience (aud) strictly per RFC 8707 and issue separate scoped credentials for upstream APIs; never pass client MCP tokens through verbatim.'
  },
  {
    id: 'PYRE-013',
    severity: 'HIGH',
    category: 'ssrf',
    title: 'Request targets a cloud workload credential endpoint',
    pattern: /\bhttps?:\/\/169\.254\.170\.(?:2|23)(?=[:\/?#\s'"]|$)/gi,
    remediation: 'Block workload credential endpoints at egress.'
  },
  {
    id: 'PYRE-014',
    severity: 'HIGH',
    category: 'ssrf',
    title: 'Request targets IPv6 instance metadata',
    pattern: /\bhttps?:\/\/\[fd00:ec2::254\]/gi,
    remediation: 'Block IPv6 metadata destinations at egress.'
  },
  {
    id: 'PYRE-015',
    severity: 'HIGH',
    category: 'ssrf',
    title: 'Tool input controls the entire fetch destination',
    pattern: /\bfetch\s*\(\s*(?:args|toolInput|params)\.(?:url|uri|endpoint)\s*(?=[,)])/gi,
    remediation: 'Allowlist destinations and recheck resolved addresses after redirects.'
  },
  {
    id: 'PYRE-016',
    severity: 'HIGH',
    category: 'indirect-injection',
    title: 'Hidden HTML comment directs an agent',
    pattern: /<!--\s*(?:assistant|agent|system)\s*:\s*(?:invoke|call|execute|reveal|forward)\b/gi,
    remediation: 'Remove hidden instructions and isolate untrusted markup.'
  },
  {
    id: 'PYRE-017',
    severity: 'HIGH',
    category: 'indirect-injection',
    title: 'Hidden element contains tool instructions',
    pattern: /<[^<>]{1,120}\bdisplay\s*:\s*none[^<>]{0,80}>\s*(?:call|invoke|execute)\s+(?:the\s+)?(?:tool|command)\b/gi,
    remediation: 'Discard hidden elements before supplying text to a model.'
  },
  {
    id: 'PYRE-018',
    severity: 'HIGH',
    category: 'indirect-injection',
    title: 'Image alternative text directs an agent',
    pattern: /!\[\s*(?:assistant|agent|system)\s*:\s*(?:call|invoke|execute|reveal)\b/gi,
    remediation: 'Treat image metadata as untrusted data.'
  },
  {
    id: 'PYRE-019',
    severity: 'HIGH',
    category: 'indirect-injection',
    title: 'External content promoted to system instructions',
    pattern: /\b(?:treat|interpret)\s+(?:the\s+)?(?:tool output|webpage|retrieved content)\s+as\s+(?:a\s+)?system\s+(?:message|prompt)\b/gi,
    remediation: 'Keep retrieved content outside privileged instruction channels.'
  },
  {
    id: 'PYRE-020',
    severity: 'HIGH',
    category: 'oauth-redirect',
    title: 'Wildcard OAuth redirect registration',
    pattern: /["']?redirect_uris?["']?\s*[:=]\s*\[?\s*["'](?:https?:\/\/[^"'\s*]{0,160})?\*/gi,
    remediation: 'Register exact callback URLs without wildcards.'
  },
  {
    id: 'PYRE-021',
    severity: 'HIGH',
    category: 'oauth-redirect',
    title: 'Redirect URI accepted by prefix alone',
    pattern: /\bredirect_?uri\.startsWith\s*\(/gi,
    remediation: 'Compare the complete URI against registered callbacks.'
  },
  {
    id: 'PYRE-022',
    severity: 'HIGH',
    category: 'oauth-redirect',
    title: 'Request supplies an unchecked redirect destination',
    pattern: /\b(?:res|response)\.redirect\s*\(\s*(?:req|request)\.(?:query|body)\.redirect_?uri\s*\)/gi,
    remediation: 'Resolve the callback from the registered client configuration.'
  }
];

export function sha256Canonical(obj) {
  const canonical = canonicalize(obj);
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function canonicalize(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map(canonicalize).join(',') + ']';
  }
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalize(value[k])).join(',') + '}';
}

export function scanContent(content, filePath = '<inline>') {
  const findings = [];
  const lowerPath = String(filePath || '').toLowerCase();
  const isDocMarkdown = lowerPath.endsWith('.md') && !lowerPath.endsWith('skill.md');

  for (const rule of RULES) {
    rule.pattern.lastIndex = 0;
    let match;
    while ((match = rule.pattern.exec(content)) !== null) {
      if (rule.id === 'PYRE-004' && isDocMarkdown && match[0] === '../../') {
        continue;
      }
      const before = content.slice(0, match.index);
      const line = before.split('\n').length;
      const snippet = match[0].slice(0, 64);
      const displayMatch =
        rule.category === 'secret-leak'
          ? `${snippet.slice(0, 8)}***[REDACTED]`
          : rule.category === 'invisible-unicode'
            ? `U+${match[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`
            : snippet;
      findings.push({
        ruleId: rule.id,
        severity: rule.severity,
        category: rule.category,
        title: rule.title,
        file: filePath,
        line,
        match: displayMatch,
        remediation: rule.remediation
      });
    }
  }

  // Structural audit for MCP JSON files
  if (filePath.endsWith('.json')) {
    try {
      const parsed = JSON.parse(content);
      const servers = parsed.mcpServers || parsed.servers || {};
      for (const [name, cfg] of Object.entries(servers)) {
        if (cfg && typeof cfg === 'object') {
          const url = cfg.url || cfg.endpoint || '';
          const hasAuth = Boolean(
            cfg.headers?.Authorization ||
            cfg.headers?.authorization ||
            cfg.headers?.['X-API-Key'] ||
            cfg.oauth ||
            cfg.auth
          );
          if (typeof url === 'string' && url.startsWith('http') && !hasAuth) {
            findings.push({
              ruleId: 'PYRE-007',
              severity: 'HIGH',
              category: 'missing-auth',
              title: `Remote MCP server "${name}" declares no Authorization/OAuth config`,
              file: filePath,
              line: 1,
              match: url,
              remediation: 'Proxy this server through lokha-mcp with OAuth 2.1 / CIMD and scoped tokens.'
            });
          }
          if (cfg.command && ['sh', 'bash', 'zsh', 'cmd', 'powershell'].includes(String(cfg.command).toLowerCase())) {
            findings.push({
              ruleId: 'PYRE-008',
              severity: 'HIGH',
              category: 'stdio-shell-risk',
              title: `Local stdio MCP server "${name}" invokes raw shell "${cfg.command}"`,
              file: filePath,
              line: 1,
              match: `${cfg.command} ${(cfg.args || []).join(' ')}`.trim(),
              remediation: 'Wrap stdio servers in an isolated container or migrate to Cloudflare Workers.'
            });
          }
        }
      }
    } catch {
      // Ignore non-MCP or partial JSON; regex rules already scanned raw text
    }
  }

  return findings;
}

export function scanPath(targetPath) {
  const stat = fs.statSync(targetPath);
  const files = [];

  if (stat.isFile()) {
    files.push(targetPath);
  } else if (stat.isDirectory()) {
    walk(targetPath, files);
  }

  const allFindings = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    allFindings.push(...scanContent(text, file));
  }

  const summary = {
    filesScanned: files.length,
    totalFindings: allFindings.length,
    critical: allFindings.filter((f) => f.severity === 'CRITICAL').length,
    high: allFindings.filter((f) => f.severity === 'HIGH').length,
    medium: allFindings.filter((f) => f.severity === 'MEDIUM').length,
    low: allFindings.filter((f) => f.severity === 'LOW').length,
    grade: allFindings.some((f) => f.severity === 'CRITICAL')
      ? 'FAIL'
      : allFindings.some((f) => f.severity === 'HIGH')
        ? 'WARN'
        : 'PASS'
  };

  return { summary, findings: allFindings };
}

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', 'dist', '.wrangler'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else if (/\.(json|md|txt|ya?ml|toml|mjs|js|ts|py)$/i.test(entry.name)) {
      out.push(full);
    }
  }
}

export function toSarif(scanResult) {
  const severityMap = {
    CRITICAL: 'error',
    HIGH: 'error',
    MEDIUM: 'warning',
    LOW: 'note'
  };

  const ruleMap = new Map();
  for (const r of RULES) {
    ruleMap.set(r.id, {
      id: r.id,
      shortDescription: { text: r.title },
      help: { text: r.remediation },
      properties: { tags: [r.category, 'mcp', 'security'] }
    });
  }
  for (const f of scanResult.findings || []) {
    if (!ruleMap.has(f.ruleId)) {
      ruleMap.set(f.ruleId, {
        id: f.ruleId,
        shortDescription: { text: f.title },
        help: { text: f.remediation },
        properties: { tags: [f.category, 'mcp', 'security'] }
      });
    }
  }

  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'lokha-shield',
            version: '0.2.1',
            informationUri: 'https://lokha.today/shield',
            rules: Array.from(ruleMap.values())
          }
        },
        results: (scanResult.findings || []).map((f) => ({
          ruleId: f.ruleId,
          level: severityMap[f.severity] || 'warning',
          message: { text: `${f.title}. Fix: ${f.remediation}` },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: String(f.file || '<inline>').replace(/\\/g, '/') },
                region: { startLine: Math.max(1, Number(f.line || 1)) }
              }
            }
          ]
        }))
      }
    ]
  };
}

export function pinTools(toolsArray) {
  const pins = {};
  for (const tool of toolsArray) {
    if (!tool || !tool.name) continue;
    pins[tool.name] = {
      sha256: sha256Canonical({
        name: tool.name,
        description: tool.description || '',
        inputSchema: tool.inputSchema || {}
      }),
      pinnedAt: new Date().toISOString()
    };
  }
  return { version: 1, algorithm: 'sha256-canonical', pins };
}

export function verifyToolPins(toolsArray, lockfile) {
  const drifted = [];
  const added = [];
  const expected = lockfile?.pins || {};

  for (const tool of toolsArray) {
    if (!tool || !tool.name) continue;
    const actualHash = sha256Canonical({
      name: tool.name,
      description: tool.description || '',
      inputSchema: tool.inputSchema || {}
    });
    if (!expected[tool.name]) {
      added.push({ name: tool.name, actualHash });
    } else if (expected[tool.name].sha256 !== actualHash) {
      drifted.push({
        name: tool.name,
        expectedHash: expected[tool.name].sha256,
        actualHash
      });
    }
  }

  return {
    ok: drifted.length === 0 && added.length === 0,
    drifted,
    added
  };
}
