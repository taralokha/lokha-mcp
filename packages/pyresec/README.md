# lokha-shield

Zero-dependency security scanner, SARIF 2.1.0 emitter, and SHA-256 rug-pull pinner for MCP servers, `mcp.json` configs, and AI agent `SKILL.md` bundles. Built by [lokha.today](https://lokha.today).

## Quick start

```bash
npx lokha-shield scan .
npx lokha-shield scan ./mcp.json --json
npx lokha-shield scan . --sarif --out lokha-shield.sarif
```

## GitHub Actions CI Integration

Drop this into `.github/workflows/mcp-security.yml` to audit every PR:

```yaml
- uses: taralokha/lokha-mcp/.github/actions/lokha-shield@main
  with:
    path: '.'
    sarif-file: 'lokha-shield.sarif'
```

## Pin & verify MCP tool schemas (rug-pull detection)

```bash
npx lokha-shield pin tools.json --out lokha-shield.lock.json
npx lokha-shield verify tools.json --lock lokha-shield.lock.json
```

## Rules included
- **PYRE-001 (CRITICAL):** Hardcoded API keys and credentials
- **PYRE-002 (CRITICAL):** Prompt-injection and instruction-override payloads
- **PYRE-003 (CRITICAL):** Remote shell execution / curl-to-bash supply-chain patterns
- **PYRE-004 (HIGH):** Path traversal and sensitive host file references
- **PYRE-005 (HIGH):** Deprecated hosted MCP proxy URLs
- **PYRE-006 (MEDIUM):** Unencrypted HTTP remote MCP endpoints
- **PYRE-007 (HIGH):** Remote MCP servers declaring no auth/OAuth config
- **PYRE-008 (HIGH):** Local stdio MCP servers invoking raw shells
- **PYRE-009 (CRITICAL):** MCP tool-poisoning & cross-tool shadowing directives
- **PYRE-010 (HIGH):** Invisible zero-width & bidirectional Unicode spoofing
- **PYRE-011 (HIGH):** Cloud metadata SSRF endpoints (`169.254.169.254`, `metadata.google.internal`)

## Hosted Runtime Firewall & OAuth 2.1 MCP Gateway
Want runtime prompt-injection blocking, DLP secret redaction, and SHA-256 rug-pull pinning hosted on Cloudflare Workers?

- **Lokha MCP Pro ($19/mo):** [Subscribe via Creem.io](https://www.creem.io/product/prod_3cuI8Y4zhT8i35HHwKtbgB)
- **PyreSec Shield Team ($49/mo):** [Subscribe via Creem.io](https://www.creem.io/product/prod_6lFhbF1pqIucD6qJCI45eJ)
- **Live OAuth 2.1 Gateway:** `https://mcp.lokha.today/oauth/mcp`

## Additional high-severity checks

These local text checks flag patterns for review. They cannot determine
whether earlier validation ran or what a hostname resolves to at runtime.

| Rule | Signal |
| --- | --- |
| PYRE-013 | Request targets a cloud workload credential endpoint |
| PYRE-014 | Request targets IPv6 instance metadata |
| PYRE-015 | Tool input controls the entire fetch destination |
| PYRE-016 | Hidden HTML comment directs an agent |
| PYRE-017 | Hidden element contains tool instructions |
| PYRE-018 | Image alternative text directs an agent |
| PYRE-019 | External content promoted to system instructions |
| PYRE-020 | Wildcard OAuth redirect registration |
| PYRE-021 | Redirect URI accepted by prefix alone |
| PYRE-022 | Request supplies an unchecked redirect destination |
