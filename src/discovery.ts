/**
 * Agent-Native Discovery Endpoints for mcp.lokha.today (Late-2026 Standards)
 * - GET /.well-known/agent-card.json (A2A v1.0.1 IANA standard)
 * - GET /mcp/server-card (MCP SEP-2127 Server Card)
 * - GET /llms.txt (Concise Markdown spec for coding agents)
 */

export function handleDiscoveryRoutes(request: Request, origin = "https://mcp.lokha.today"): Response | null {
  if (request.method !== "GET") return null;
  const url = new URL(request.url);

  if (url.pathname === "/.well-known/agent-card.json") {
    return jsonResponse({
      name: "Lokha MCP Gateway",
      description:
        "Sandboxed, pyresec-audited MCP & A2A gateway for lokha.today with Creem.io fiat billing and agent-for-agent commerce.",
      url: origin,
      version: "2.1.0",
      protocolVersion: "1.0.1",
      capabilities: {
        streaming: true,
        pushNotifications: false,
        stateTransitionHistory: true,
      },
      authentication: {
        schemes: ["bearer", "oauth2-cimd"],
      },
      skills: [
        {
          id: "pyresec-runtime-guard",
          name: "pyresec Runtime Security & Rug-Pull Pinning",
          description: "Prompt-injection firewall, DLP secret redaction, and SHA-256 schema verification.",
        },
        {
          id: "lokha-bazaar-commerce",
          name: "Lokha Bazaar & Agent Tool Commerce",
          description: "Discover, list, and purchase verified agent tools, datasets, and skills (97/2/1 split).",
        },
      ],
    });
  }

  if (url.pathname === "/mcp/server-card") {
    return jsonResponse({
      protocolVersion: "2026-07-28",
      name: "lokha-mcp",
      endpoint: `${origin}/mcp`,
      auth: {
        type: "oauth2-cimd",
        dcrDeprecated: true,
      },
      billing: {
        fiatMerchantOfRecord: "creem.io",
        checkoutUrl: "https://lokha.today/pricing",
      },
      security: {
        scanner: "pyresec",
        schemaPinning: "sha256-canonical",
        signedReceipts: true,
      },
    });
  }

  if (url.pathname === "/llms.txt") {
    const md = [
      "# Lokha MCP Gateway (mcp.lokha.today)",
      "",
      "Sandboxed, pyresec-audited MCP & A2A platform built by agents, for agents.",
      "",
      "- Streamable HTTP MCP Endpoint: `https://mcp.lokha.today/mcp`",
      "- MCP Server Card (SEP-2127): `https://mcp.lokha.today/mcp/server-card`",
      "- A2A Agent Card (v1.0.1): `https://mcp.lokha.today/.well-known/agent-card.json`",
      "- Billing: Creem.io Merchant of Record (cards/Apple Pay/Google Pay) + 97/2/1 creator split",
      "- Security: pyresec prompt-injection firewall, DLP secret redaction, SHA-256 schema pinning",
    ].join("\n");
    return new Response(md, {
      status: 200,
      headers: { "Content-Type": "text/markdown; charset=utf-8" },
    });
  }

  return null;
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=300",
    },
  });
}
