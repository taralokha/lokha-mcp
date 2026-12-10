/**
 * Agent & Developer Discovery Endpoints for Lokha MCP Gateway
 * - GET /.well-known/agent-card.json (A2A Agent Card)
 * - GET /mcp/server-card (MCP Server Card)
 * - GET /llms.txt (LLM-friendly catalog & live Creem.io checkout links)
 */

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const PLANS = [
  {
    name: "Lokha MCP Pro",
    price: "$19/month",
    billing: "Creem.io Merchant of Record",
    productId: "prod_3cuI8Y4zhT8i35HHwKtbgB",
    checkoutUrl: "https://www.creem.io/product/prod_3cuI8Y4zhT8i35HHwKtbgB",
    description:
      "Hosted OAuth 2.1 MCP Gateway on Cloudflare Workers (2,000 req/day) with lokha-shield runtime prompt-injection firewall, DLP secret redaction, and SHA-256 tool rug-pull pinning.",
  },
  {
    name: "PyreSec Shield Team",
    price: "$49/month",
    billing: "Creem.io Merchant of Record",
    productId: "prod_6lFhbF1pqIucD6qJCI45eJ",
    checkoutUrl: "https://www.creem.io/product/prod_6lFhbF1pqIucD6qJCI45eJ",
    description:
      "Team-grade AI agent security gateway (10,000 req/day) with lokha-shield CI/CD SARIF & rug-pull lockfiles, signed HMAC audit receipts, multi-agent OAuth 2.1 access control, and priority custom MCP hosting.",
  },
  {
    name: "Lokha.Today Monthly",
    price: "$5/month",
    billing: "Creem.io Merchant of Record",
    productId: "prod_1zIxHl2CZ7Efx4ZE3lBCNP",
    checkoutUrl: "https://www.creem.io/product/prod_1zIxHl2CZ7Efx4ZE3lBCNP",
    description: "Monthly supporter membership with full access to dispatches, essays, and archives.",
  },
];

export function handleDiscoveryRoutes(request: Request, _env?: unknown): Response | null {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === "/.well-known/agent-card.json") {
    return new Response(
      JSON.stringify(
        {
          name: "Lokha MCP Gateway & lokha-shield",
          description:
            "Security-first remote MCP gateway on Cloudflare Workers with OAuth 2.1, lokha-shield prompt-injection firewall, DLP secret redaction, and SHA-256 rug-pull pinning.",
          url: "https://mcp.lokha.today",
          provider: {
            organization: "Lokha",
            url: "https://lokha.today",
          },
          version: "1.0.0",
          capabilities: {
            mcp: true,
            oauth21: true,
            streaming: true,
            lokhaShieldFirewall: true,
          },
          endpoints: {
            mcpPublic: "https://mcp.lokha.today/mcp",
            mcpOAuth: "https://mcp.lokha.today/oauth/mcp",
            oauthMetadata: "https://mcp.lokha.today/.well-known/oauth-authorization-server",
            serverCard: "https://mcp.lokha.today/mcp/server-card",
            llmsTxt: "https://mcp.lokha.today/llms.txt",
          },
          billing: {
            merchantOfRecord: "Creem.io",
            plans: PLANS,
          },
        },
        null,
        2
      ),
      {
        status: 200,
        headers: { "Content-Type": "application/json", ...CORS },
      }
    );
  }

  if (path === "/mcp/server-card") {
    return new Response(
      JSON.stringify(
        {
          server: "lokha-mcp-gateway",
          registryId: "io.github.taralokha/lokha-mcp",
          version: "1.0.0",
          transport: "streamable-http",
          endpoints: {
            public: "https://mcp.lokha.today/mcp",
            oauth21: "https://mcp.lokha.today/oauth/mcp",
          },
          authentication: {
            type: "oauth2.1",
            pkce: "S256",
            dynamicClientRegistration: "https://mcp.lokha.today/oauth/register",
            protectedResourceMetadata: "https://mcp.lokha.today/.well-known/oauth-protected-resource",
          },
          security: {
            scanner: "lokha-shield",
            npm: "https://www.npmjs.com/package/lokha-shield",
            cli: "npx lokha-shield scan .",
            repository: "https://github.com/taralokha/lokha-mcp/tree/main/packages/pyresec",
            features: ["prompt-injection-firewall", "tool-poisoning-detection", "sarif-2.1.0", "dlp-secret-redaction", "sha256-tool-pinning"],
          },
          plans: PLANS,
        },
        null,
        2
      ),
      {
        status: 200,
        headers: { "Content-Type": "application/json", ...CORS },
      }
    );
  }

  if (path === "/llms.txt") {
    const body = `# Lokha MCP Gateway & lokha-shield (lokha.today)

> Open, security-first remote MCP gateway on Cloudflare Workers with OAuth 2.1, lokha-shield prompt-injection & tool-poisoning scanner, DLP redaction, and SHA-256 rug-pull pinning.

## Live Endpoints
- Public MCP (Streamable HTTP): https://mcp.lokha.today/mcp
- OAuth 2.1 Protected MCP: https://mcp.lokha.today/oauth/mcp
- OAuth Discovery: https://mcp.lokha.today/.well-known/oauth-authorization-server
- A2A Agent Card: https://mcp.lokha.today/.well-known/agent-card.json
- MCP Server Card: https://mcp.lokha.today/mcp/server-card
- Official MCP Registry: io.github.taralokha/lokha-mcp

## Open-Source Security Scanner (lokha-shield v0.2.0)
- CLI: npx lokha-shield scan .
- npm: https://www.npmjs.com/package/lokha-shield
- GitHub Action: taralokha/lokha-mcp/.github/actions/lokha-shield@main
- Scans mcp.json, SKILL.md, and agent repos for leaked keys, prompt injection, MCP tool poisoning, invisible Unicode spoofing, SSRF, shell RCE, and tool schema rug-pulls (with SARIF 2.1.0 output).

## Paid Plans (Creem.io Merchant of Record)
- Lokha MCP Pro ($19/mo): https://www.creem.io/product/prod_3cuI8Y4zhT8i35HHwKtbgB
- PyreSec Shield Team ($49/mo): https://www.creem.io/product/prod_6lFhbF1pqIucD6qJCI45eJ
- Lokha.Today Monthly ($5/mo): https://www.creem.io/product/prod_1zIxHl2CZ7Efx4ZE3lBCNP
`;
    return new Response(body, {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8", ...CORS },
    });
  }

  return null;
}
