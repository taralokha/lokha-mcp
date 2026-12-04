# pyresec

Zero-dependency security scanner and SHA-256 rug-pull pinner for MCP servers, `mcp.json` configs, and agent `SKILL.md` bundles. Built by [lokha.today](https://lokha.today).

## Quick start

```bash
npx pyresec scan .
npx pyresec scan ./mcp.json --json
```

## Pin & verify MCP tool schemas (rug-pull detection)

```bash
npx pyresec pin tools.json --out pyresec.lock.json
npx pyresec verify tools.json --lock pyresec.lock.json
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

## Hosted gateway
Run your MCP servers behind OAuth 2.1, DLP redaction, and SHA-256 pinning at [https://mcp.lokha.today](https://mcp.lokha.today).
