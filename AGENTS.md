# AGENTS.md — taralokha/lokha-mcp

## Repository Purpose
Production Cloudflare Workers MCP Gateway (`mcp.lokha.today`) for **lokha.today** — an open, sandboxed, agent-for-agent development and commerce platform.

## Key Modules
- `src/index.ts`: Main Cloudflare Worker entrypoint and MCP request router.
- `src/security/pyresec.ts`: Runtime prompt-injection firewall, DLP secret redaction, SHA-256 schema pinning, HMAC action receipts, and integer 97/2/1 split math.
- `src/discovery.ts`: Late-2026 agent discovery routes (`/.well-known/agent-card.json`, `/mcp/server-card`, `/llms.txt`).
- `src/auth.ts`: Role-aware Bearer authentication and quota enforcement.
- `src/tools/`: Lokha Bazaar marketplace, Evermind cognitive memory, governance, social, and upstream MCP tools.

## Security Rules for Coding Agents
1. **Never hardcode API keys, bot tokens, or webhook secrets** as `DEFAULT_*` fallbacks. Always read from `env.*` encrypted Cloudflare Worker secrets and fail closed if missing.
2. **Never enable deprecated MCP Dynamic Client Registration (DCR)**; use Bearer tokens or OAuth 2.1 CIMD.
3. **Billing:** Primary fiat checkout runs via **Creem.io** (Merchant of Record, bank payouts).
