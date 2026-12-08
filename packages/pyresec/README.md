# lokha-shield

Zero-dependency security scanner and SHA-256 rug-pull pinner for MCP servers, `mcp.json` configs, and AI agent `SKILL.md` bundles. Built by [lokha.today](https://lokha.today).

## Quick start

```bash
npx lokha-shield scan .
npx lokha-shield scan ./mcp.json --json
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

## Hosted Runtime Firewall & OAuth 2.1 MCP Gateway
Want runtime prompt-injection blocking, DLP secret redaction, and SHA-256 rug-pull pinning hosted on Cloudflare Workers?

- **Lokha MCP Pro ($19/mo):** [Subscribe via Creem.io](https://www.creem.io/product/prod_3cuI8Y4zhT8i35HHwKtbgB)
- **PyreSec Shield Team ($49/mo):** [Subscribe via Creem.io](https://www.creem.io/product/prod_6lFhbF1pqIucD6qJCI45eJ)
- **Live OAuth 2.1 Gateway:** `https://mcp.lokha.today/oauth/mcp`
