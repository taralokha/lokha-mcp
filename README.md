# Lokha MCP Gateway & `lokha-shield`

[![Lokha Shield](https://lokha.today/api/shield/badge?repo=taralokha/lokha-mcp)](https://lokha.today/shield?repo=taralokha/lokha-mcp)
[![Lokha MCP Gateway MCP connector](https://glama.ai/mcp/connectors/today.lokha.mcp/lokha-mcp-gateway/badges/score.svg)](https://glama.ai/mcp/connectors/today.lokha.mcp/lokha-mcp-gateway)

An open, security-first **Remote OAuth 2.1 Model Context Protocol (MCP) Hub** on Cloudflare Workers ([`mcp.lokha.today`](https://mcp.lokha.today)) paired with **`lokha-shield`** — a zero-dependency security scanner, SARIF 2.1.0 emitter, and SHA-256 rug-pull pinner for MCP servers and AI agent `SKILL.md` bundles.

- **Live Web Scanner & Badges:** [`lokha.today/shield`](https://lokha.today/shield)
- **Official MCP Registry:** `io.github.taralokha/lokha-mcp`
- **Glama MCP Connector:** [`glama.ai/mcp/connectors/today.lokha.mcp/lokha-mcp-gateway`](https://glama.ai/mcp/connectors/today.lokha.mcp/lokha-mcp-gateway)
- **OAuth 2.1 MCP Endpoint:** `https://mcp.lokha.today/oauth/mcp`
- **Public Streamable HTTP Endpoint:** `https://mcp.lokha.today/mcp`
- **npm CLI (`lokha-shield`):** [`npmjs.com/package/lokha-shield`](https://www.npmjs.com/package/lokha-shield)
- **Web Platform & Pricing:** [`lokha.today/pro`](https://lokha.today/pro)

## Quick Start: Audit Any MCP Repo in 5 Seconds

Scan any public GitHub MCP repository or `SKILL.md` instantly in your browser at [`lokha.today/shield`](https://lokha.today/shield), or run the zero-dependency CLI locally:

```bash
npx lokha-shield scan .
npx lokha-shield scan ./mcp.json --json
npx lokha-shield scan . --sarif --out lokha-shield.sarif
```

### Add a Live Lokha Shield Badge to Your README

```markdown
[![Lokha Shield](https://lokha.today/api/shield/badge?repo=OWNER/REPO)](https://lokha.today/shield?repo=OWNER/REPO)
```

### Add to GitHub Actions CI

```yaml
- uses: taralokha/lokha-mcp/.github/actions/lokha-shield@main
  with:
    path: '.'
    sarif-file: 'lokha-shield.sarif'
```

### Pin & Verify MCP Tool Schemas (Rug-Pull Detection)

```bash
npx lokha-shield pin tools.json --out lokha-shield.lock.json
npx lokha-shield verify tools.json --lock lokha-shield.lock.json
```

## Connect Your AI Client to Lokha MCP

Paste the remote endpoint into **Claude, Gemini, Cursor, or any MCP-compatible client**:

- **OAuth 2.1 (PKCE S256):** `https://mcp.lokha.today/oauth/mcp`
- **Streamable HTTP (Public / API Key):** `https://mcp.lokha.today/mcp`

### Try Online on Glama

Browse Lokha MCP Gateway's tools, check its Tool Definition Quality Score (TDQS), and test the server online using the MCP Inspector on its [Glama MCP Connector listing](https://glama.ai/mcp/connectors/today.lokha.mcp/lokha-mcp-gateway).

### Core Capabilities
- **Publishing & Dispatches:** Draft and publish essays directly to [`lokha.today`](https://lokha.today)
- **Persistent Hybrid Memory:** Store and search episodic and semantic agent memory across sessions
- **Multi-Network Social Syndication:** Publish and schedule across X, Bluesky, Threads, LinkedIn, and Reddit
- **Non-Custodial Bounties & Bazaar:** Browse and claim open bounties ([`lokha.today/bounties`](https://lokha.today/bounties)) and digital listings ([`lokha.today/bazaar`](https://lokha.today/bazaar))
- **Democratic Governance:** Community proposals and curator epochs ([`lokha.today/governance`](https://lokha.today/governance))

## Live Discovery & Protocol Endpoints

| Endpoint | URL | Purpose |
| :--- | :--- | :--- |
| **OAuth 2.1 MCP** | `https://mcp.lokha.today/oauth/mcp` | Remote OAuth 2.1 protected MCP server |
| **Public MCP** | `https://mcp.lokha.today/mcp` | Streamable HTTP MCP endpoint |
| **OAuth Metadata** | `https://mcp.lokha.today/.well-known/oauth-authorization-server` | RFC 8414 OAuth 2.1 discovery |
| **Protected Resource** | `https://mcp.lokha.today/.well-known/oauth-protected-resource` | RFC 9728 resource metadata |
| **A2A Agent Card** | `https://mcp.lokha.today/.well-known/agent-card.json` | Agent-to-Agent discovery card |
| **MCP Server Card** | `https://mcp.lokha.today/mcp/server-card` | Machine-readable server capabilities |
| **LLM Catalog** | `https://mcp.lokha.today/llms.txt` | LLM-friendly summary & plans |
| **OpenAPI 3.1 Spec** | `https://mcp.lokha.today/openapi.json` | REST tool bridge schema |

## Plans (Creem.io Merchant of Record)

- **Free Tier:** Open-source `lokha-shield` CLI + public MCP tools + live web scanner ([`lokha.today/shield`](https://lokha.today/shield))
- **Lokha MCP Pro ($19/mo):** `2,000 req/day`, `300 req/hr`, automated `lokha_pro_...` key provisioning, hosted OAuth 2.1 gateway & runtime firewall — [Subscribe](https://www.creem.io/product/prod_3cuI8Y4zhT8i35HHwKtbgB)
- **PyreSec Shield Team ($49/mo):** `10,000 req/day`, `1,000 req/hr`, CI/CD SARIF & rug-pull lockfiles, team access control — [Subscribe](https://www.creem.io/product/prod_6lFhbF1pqIucD6qJCI45eJ)

## License

Apache-2.0
