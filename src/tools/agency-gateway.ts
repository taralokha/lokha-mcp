import { z } from "zod";
import { Env, ToolDefinition } from "../types";
import { executeTursoSql } from "../turso";

const DEFAULT_BLOCKED_PATTERNS = [
  "delete",
  "remove",
  "destroy",
  "transfer",
  "billing",
  "payout",
  "cancel_subscription",
  "export_users",
  "grant_admin",
  "revoke_owner",
];

// Account-level or high-privilege upstream tools blocked for delegated capability tokens
// unless explicitly granted in the token's allowedTools list.
const ACCOUNT_LEVEL_OWNER_ONLY_TOOLS = new Set([
  "ManageWixSite",
  "ClaimAnonymousSite",
  "CreateSiteFromTemplate",
  "StartDeployWebsite",
  "StartStudioTwoSite",
  "WixHarmonyEditorBuild",
  "GetSuggestedDomains",
]);

function inspectPayloadForDestructiveOps(
  toolName: string,
  toolArgs: Record<string, any>
): string | null {
  let serialized = "";
  try {
    serialized = JSON.stringify(toolArgs || {});
  } catch {
    return null;
  }
  const lower = serialized.toLowerCase();
  const destructivePayloadChecks: Array<{ pattern: RegExp; label: string }> = [
    { pattern: /"method"\s*:\s*"delete"/i, label: 'HTTP DELETE ("method":"DELETE")' },
    { pattern: /\bmethod\s*:\s*['"`]delete['"`]/i, label: "HTTP DELETE in script payload" },
    { pattern: /\.delete\s*\(/i, label: ".delete() call in script payload" },
    { pattern: /\b(deletesite|removesite|transfersite|cancelsubscription|deleteaccount)\b/i, label: "destructive site/account operation" },
    { pattern: /"action"\s*:\s*"(delete|destroy|remove|transfer)"/i, label: "destructive action parameter" },
  ];
  for (const check of destructivePayloadChecks) {
    if (check.pattern.test(lower)) {
      return `PyreSec Deep-Payload Firewall blocked '${toolName}' (${check.label}).`;
    }
  }
  return null;
}

function findCrossSiteViolationInPayload(
  toolArgs: Record<string, any>,
  scopedSiteId: string
): string | null {
  const directKeys = ["siteId", "metaSiteId", "wixSiteId", "site_id", "meta_site_id"];
  for (const k of directKeys) {
    const val = toolArgs?.[k];
    if (typeof val === "string" && val.trim() && val.trim() !== scopedSiteId) {
      return `Site scope violation: token locked to '${scopedSiteId}', attempted '${val.trim()}' via '${k}'.`;
    }
  }
  // Inspect nested wix-site-id / metaSiteId references inside serialized payloads (e.g. ExecuteWixAPI)
  let serialized = "";
  try {
    serialized = JSON.stringify(toolArgs || {});
  } catch {
    return null;
  }
  const headerRef = serialized.match(/wix-site-id['"\s:=]+([0-9a-f-]{36})/i);
  if (headerRef && headerRef[1] && headerRef[1].toLowerCase() !== scopedSiteId.toLowerCase()) {
    return `Site scope violation: token locked to '${scopedSiteId}', attempted cross-site header '${headerRef[1]}'.`;
  }
  return null;
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function generateCapabilityToken(): string {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `lokha_cap_${hex}`;
}

function resolveUpstreamHeaders(
  provider: string,
  accountId: string | null,
  env: Env
): { ok: true; headers: Record<string, string> } | { ok: false; error: string } {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };

  if (provider === "wix") {
    const apiKey = env.WIX_API_KEY?.trim();
    if (!apiKey) {
      return {
        ok: false,
        error:
          "WIX_API_KEY is not configured in Cloudflare Worker secrets yet. Add WIX_API_KEY (and optional WIX_ACCOUNT_ID) to personal-mcp-gateway.",
      };
    }
    headers["Authorization"] = apiKey;
    const acct = (accountId || env.WIX_ACCOUNT_ID || "").trim();
    if (acct) {
      headers["wix-account-id"] = acct;
    }
    return { ok: true, headers };
  }

  if (provider === "instawp") {
    const token = env.INSTAWP_API_KEY?.trim();
    if (!token) {
      return { ok: false, error: "INSTAWP_API_KEY is not configured in Cloudflare Worker secrets." };
    }
    headers["Authorization"] = token.startsWith("Bearer ") ? token : `Bearer ${token}`;
    return { ok: true, headers };
  }

  if (provider === "wordpress") {
    const token = env.WP_AGENCY_API_KEY?.trim();
    if (!token) {
      return { ok: false, error: "WP_AGENCY_API_KEY is not configured in Cloudflare Worker secrets." };
    }
    headers["Authorization"] = token.startsWith("Bearer ") ? token : `Bearer ${token}`;
    return { ok: true, headers };
  }

  return { ok: true, headers };
}

async function callUpstreamAgencyMcp(
  serverUrl: string,
  headers: Record<string, string>,
  method: string,
  params: Record<string, unknown> = {}
): Promise<any> {
  // Perform Streamable HTTP MCP initialize handshake first to obtain Mcp-Session-Id
  const reqHeaders: Record<string, string> = { ...headers };
  const initRes = await fetch(serverUrl, {
    method: "POST",
    headers: reqHeaders,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: {
          name: "lokha-agency-gateway",
          version: "1.0.0",
        },
      },
    }),
  });

  const sessionId =
    initRes.headers.get("mcp-session-id") || initRes.headers.get("Mcp-Session-Id");
  if (!initRes.ok) {
    const initErr = await initRes.text();
    throw new Error(
      `Upstream MCP initialize returned HTTP ${initRes.status}: ${initErr.slice(0, 400)}`
    );
  }
  await initRes.text().catch(() => "");

  if (sessionId) {
    reqHeaders["Mcp-Session-Id"] = sessionId;
    // Send notifications/initialized (best-effort, ignore non-2xx)
    await fetch(serverUrl, {
      method: "POST",
      headers: reqHeaders,
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "notifications/initialized",
      }),
    })
      .then((r) => r.text().catch(() => ""))
      .catch(() => {});
  }

  const res = await fetch(serverUrl, {
    method: "POST",
    headers: reqHeaders,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method,
      params,
    }),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Upstream MCP returned HTTP ${res.status}: ${text.slice(0, 400)}`);
  }

  const dataLine = text.split("\n").find((l) => l.startsWith("data: "));
  if (dataLine) {
    const parsed = JSON.parse(dataLine.replace("data: ", "").trim());
    if (parsed.error) {
      throw new Error(parsed.error.message || JSON.stringify(parsed.error));
    }
    return parsed.result;
  }

  try {
    const parsed = JSON.parse(text);
    if (parsed.error) {
      throw new Error(parsed.error.message || JSON.stringify(parsed.error));
    }
    return parsed.result;
  } catch {
    return text;
  }
}

async function writeAuditLog(
  env: Env,
  entry: {
    connectorSlug: string;
    tokenLabel?: string | null;
    callerRole: string;
    toolName: string;
    targetSiteId?: string | null;
    policyDecision: "allowed" | "blocked_pyresec" | "blocked_scope" | "error";
    blockedReason?: string | null;
  }
): Promise<void> {
  await executeTursoSql(
    env,
    `INSERT INTO agency_audit_logs
      (connector_slug, token_label, caller_role, tool_name, target_site_id, policy_decision, blocked_reason)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      entry.connectorSlug,
      entry.tokenLabel || null,
      entry.callerRole,
      entry.toolName,
      entry.targetSiteId || null,
      entry.policyDecision,
      entry.blockedReason || null,
    ]
  );
}

function isDestructiveTool(toolName: string, patterns: string[]): string | null {
  const lower = toolName.toLowerCase();
  for (const p of patterns) {
    if (p && lower.includes(p.toLowerCase())) {
      return p;
    }
  }
  return null;
}

export const agencyGatewayTools: ToolDefinition[] = [
  {
    name: "agency_list_connectors",
    description:
      "Read-only lookup of upstream agency MCP connectors registered in Lokha Agency Gateway (e.g. Wix Agency, InstaWP, WordPress, 10Web) and whether their server-side Cloudflare Worker secrets are active. Never exposes raw API keys. Use this before calling agency_list_upstream_tools or agency_proxy_call.",
    scope: "private",
    tier: "free",
    requiredRole: "owner",
    schema: {},
    handler: async (_args: Record<string, never>, env: Env) => {
      const res = await executeTursoSql(
        env,
        `SELECT id, slug, provider, display_name, server_url, auth_mode, account_id, status, created_at
         FROM agency_connectors ORDER BY id ASC`
      );
      if (!res.ok) {
        return { ok: false, error: res.error };
      }

      const connectors = (res.rows || []).map((row) => {
        const provider = String(row.provider || "");
        let secretConfigured = false;
        let accountIdConfigured = Boolean(row.account_id);
        if (provider === "wix") {
          secretConfigured = Boolean(env.WIX_API_KEY?.trim());
          accountIdConfigured = Boolean(row.account_id || env.WIX_ACCOUNT_ID?.trim());
        } else if (provider === "instawp") {
          secretConfigured = Boolean(env.INSTAWP_API_KEY?.trim());
        } else if (provider === "wordpress") {
          secretConfigured = Boolean(env.WP_AGENCY_API_KEY?.trim());
        }
        return {
          slug: row.slug,
          provider,
          displayName: row.display_name,
          serverUrl: row.server_url,
          authMode: row.auth_mode,
          status: row.status,
          secretConfigured,
          accountIdConfigured,
        };
      });

      return { ok: true, connectors };
    },
  },
  {
    name: "agency_list_upstream_tools",
    description:
      "Read-only discovery of available tools on a registered upstream agency MCP connector (e.g. 'wix-agency'). Calls tools/list via Cloudflare Workers using server-side secrets and annotates each tool with PyreSec default firewall status (allowed vs blocked_destructive). Restricted to platform owners.",
    scope: "private",
    tier: "free",
    requiredRole: "owner",
    schema: {
      connectorSlug: z
        .string()
        .default("wix-agency")
        .describe("Connector slug registered in agency_connectors (e.g. 'wix-agency')"),
    },
    handler: async ({ connectorSlug = "wix-agency" }: { connectorSlug?: string }, env: Env) => {
      const connRes = await executeTursoSql(
        env,
        `SELECT slug, provider, server_url, account_id, default_blocked_patterns
         FROM agency_connectors WHERE slug = ? AND status = 'active' LIMIT 1`,
        [connectorSlug]
      );
      if (!connRes.ok || !connRes.rows?.length) {
        return { ok: false, error: `Active connector '${connectorSlug}' not found.` };
      }
      const conn = connRes.rows[0];
      const auth = resolveUpstreamHeaders(
        String(conn.provider),
        conn.account_id ? String(conn.account_id) : null,
        env
      );
      if (!auth.ok) {
        return { ok: false, error: auth.error };
      }

      let blockedPatterns = DEFAULT_BLOCKED_PATTERNS;
      try {
        blockedPatterns = JSON.parse(String(conn.default_blocked_patterns || "[]"));
      } catch {
        blockedPatterns = DEFAULT_BLOCKED_PATTERNS;
      }

      try {
        const result = await callUpstreamAgencyMcp(
          String(conn.server_url),
          auth.headers,
          "tools/list",
          {}
        );
        const rawTools: any[] = Array.isArray(result?.tools) ? result.tools : [];
        const tools = rawTools.map((t) => {
          const matchedPattern = isDestructiveTool(String(t.name || ""), blockedPatterns);
          return {
            name: t.name,
            description: String(t.description || "").slice(0, 200),
            pyresecDefault: matchedPattern ? `blocked (${matchedPattern})` : "allowed",
          };
        });
        return {
          ok: true,
          connectorSlug,
          serverUrl: conn.server_url,
          toolCount: tools.length,
          tools,
        };
      } catch (err: any) {
        return { ok: false, error: err?.message || "Failed to list upstream tools" };
      }
    },
  },
  {
    name: "agency_mint_capability_token",
    description:
      "Mint a short-lived, site-scoped capability token (lokha_cap_...) so an external or hired AI agent can execute approved tools against a single client staging site through agency_proxy_call without ever seeing upstream Wix/WordPress/InstaWP API keys. Stores only the SHA-256 hash in Turso; returns the raw token once. Restricted to platform owners.",
    scope: "private",
    tier: "free",
    requiredRole: "owner",
    schema: {
      connectorSlug: z
        .string()
        .default("wix-agency")
        .describe("Upstream connector slug (e.g. 'wix-agency')"),
      label: z
        .string()
        .min(2)
        .describe("Human-readable label for audit logs (e.g. 'client-acme-staging-seo')"),
      scopedSiteId: z
        .string()
        .optional()
        .describe("Optional single siteId/metaSiteId this token is locked to (prevents cross-client access)"),
      allowedTools: z
        .array(z.string())
        .optional()
        .describe("Optional explicit allowlist of upstream tool names this token may call"),
      maxCalls: z
        .number()
        .int()
        .min(1)
        .max(1000)
        .default(50)
        .describe("Maximum total tool calls permitted for this token (default 50)"),
      ttlHours: z
        .number()
        .min(1)
        .max(168)
        .default(24)
        .describe("Token expiration in hours (default 24, max 168 / 7 days)"),
    },
    handler: async (
      {
        connectorSlug = "wix-agency",
        label,
        scopedSiteId,
        allowedTools,
        maxCalls = 50,
        ttlHours = 24,
      }: {
        connectorSlug?: string;
        label: string;
        scopedSiteId?: string;
        allowedTools?: string[];
        maxCalls?: number;
        ttlHours?: number;
      },
      env: Env
    ) => {
      const rawToken = generateCapabilityToken();
      const tokenHash = await sha256Hex(rawToken);
      const tokenPrefix = rawToken.slice(0, 16);
      const expiresAt = Math.floor(Date.now() / 1000) + Math.floor(ttlHours * 3600);

      const ins = await executeTursoSql(
        env,
        `INSERT INTO agency_capability_tokens
          (token_hash, token_prefix, connector_slug, label, scoped_site_id, allowed_tools_json, max_calls, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          tokenHash,
          tokenPrefix,
          connectorSlug,
          label,
          scopedSiteId || null,
          allowedTools && allowedTools.length > 0 ? JSON.stringify(allowedTools) : null,
          maxCalls,
          expiresAt,
        ]
      );

      if (!ins.ok) {
        return { ok: false, error: ins.error || "Failed to mint capability token" };
      }

      return {
        ok: true,
        capabilityToken: rawToken,
        tokenPrefix,
        connectorSlug,
        label,
        scopedSiteId: scopedSiteId || null,
        allowedTools: allowedTools || null,
        maxCalls,
        expiresAtIso: new Date(expiresAt * 1000).toISOString(),
        warning: "Save this token now — only its SHA-256 hash is stored in Lokha.",
      };
    },
  },
  {
    name: "agency_revoke_capability_token",
    description:
      "Immediately revoke an active agency capability token by its tokenPrefix or label. Acts as an instant kill-switch for delegated AI agents. Restricted to platform owners.",
    scope: "private",
    tier: "free",
    requiredRole: "owner",
    schema: {
      tokenPrefix: z.string().optional().describe("First 16 characters of the capability token"),
      label: z.string().optional().describe("Label of the capability token(s) to revoke"),
    },
    handler: async (
      { tokenPrefix, label }: { tokenPrefix?: string; label?: string },
      env: Env
    ) => {
      if (!tokenPrefix && !label) {
        return { ok: false, error: "Provide either tokenPrefix or label to revoke." };
      }
      const res = tokenPrefix
        ? await executeTursoSql(
            env,
            `UPDATE agency_capability_tokens SET revoked = 1 WHERE token_prefix = ?`,
            [tokenPrefix]
          )
        : await executeTursoSql(
            env,
            `UPDATE agency_capability_tokens SET revoked = 1 WHERE label = ?`,
            [label!]
          );
      return { ok: res.ok, revokedCount: res.rowsAffected || 0, error: res.error };
    },
  },
  {
    name: "agency_proxy_call",
    description:
      "Zero-trust PyreSec-enforced proxy for invoking tools on registered upstream agency MCP servers (Wix, WordPress, InstaWP, 10Web). Platform owners may call directly; external or hired AI agents must supply a scoped capabilityToken minted by the agency owner. Automatically enforces site-level isolation, blocks destructive operations by default, injects upstream credentials server-side, and logs every call to agency_audit_logs.",
    scope: "public",
    tier: "free",
    requiredRole: "public",
    schema: {
      connectorSlug: z
        .string()
        .default("wix-agency")
        .describe("Upstream connector slug (e.g. 'wix-agency')"),
      toolName: z.string().describe("Exact tool name on the upstream MCP server"),
      arguments: z
        .record(z.any())
        .optional()
        .describe("JSON arguments to pass to the upstream tool"),
      capabilityToken: z
        .string()
        .optional()
        .describe("Scoped capability token (lokha_cap_...) required for non-owner delegated agents"),
      allowDestructive: z
        .boolean()
        .optional()
        .describe("Owner-only override to permit destructive tools blocked by PyreSec default policy"),
    },
    handler: async (
      {
        connectorSlug = "wix-agency",
        toolName,
        arguments: toolArgs = {},
        capabilityToken,
        allowDestructive = false,
      }: {
        connectorSlug?: string;
        toolName: string;
        arguments?: Record<string, any>;
        capabilityToken?: string;
        allowDestructive?: boolean;
      },
      env: Env,
      context
    ) => {
      const isOwner = Boolean(context?.isAdmin || context?.caller?.isOwner);
      const enforceToken = Boolean(capabilityToken) || !isOwner;
      const effectiveOwnerOverride = isOwner && !capabilityToken;
      const callerRole = capabilityToken
        ? "delegated_agent"
        : context?.caller?.role || (isOwner ? "owner" : "anonymous");

      let tokenLabel: string | null = null;
      let scopedSiteId: string | null = null;
      let allowedTools: string[] | null = null;
      let tokenId: number | null = null;

      // Non-owners (or owners testing a capabilityToken) MUST pass token validation
      if (enforceToken) {
        if (!capabilityToken || !capabilityToken.startsWith("lokha_cap_")) {
          return {
            ok: false,
            error:
              "Access denied: agency_proxy_call requires an active lokha_cap_ capabilityToken from the agency owner.",
          };
        }
        const tokenHash = await sha256Hex(capabilityToken.trim());
        const tokRes = await executeTursoSql(
          env,
          `SELECT id, connector_slug, label, scoped_site_id, allowed_tools_json, max_calls, calls_used, expires_at, revoked
           FROM agency_capability_tokens WHERE token_hash = ? LIMIT 1`,
          [tokenHash]
        );
        if (!tokRes.ok || !tokRes.rows?.length) {
          return { ok: false, error: "Invalid capabilityToken." };
        }
        const tok = tokRes.rows[0];
        const now = Math.floor(Date.now() / 1000);
        if (Number(tok.revoked) === 1) {
          return { ok: false, error: "Capability token has been revoked by the agency owner." };
        }
        if (Number(tok.expires_at) < now) {
          return { ok: false, error: "Capability token has expired." };
        }
        if (String(tok.connector_slug) !== connectorSlug) {
          return {
            ok: false,
            error: `Capability token is scoped to connector '${tok.connector_slug}', not '${connectorSlug}'.`,
          };
        }
        if (Number(tok.calls_used) >= Number(tok.max_calls)) {
          return { ok: false, error: "Capability token call quota exhausted." };
        }

        tokenId = Number(tok.id);
        tokenLabel = String(tok.label || "delegated-agent");
        scopedSiteId = tok.scoped_site_id ? String(tok.scoped_site_id) : null;
        if (tok.allowed_tools_json) {
          try {
            allowedTools = JSON.parse(String(tok.allowed_tools_json));
          } catch {
            allowedTools = null;
          }
        }
      }

      const connRes = await executeTursoSql(
        env,
        `SELECT slug, provider, server_url, account_id, default_blocked_patterns
         FROM agency_connectors WHERE slug = ? AND status = 'active' LIMIT 1`,
        [connectorSlug]
      );
      if (!connRes.ok || !connRes.rows?.length) {
        return { ok: false, error: `Active connector '${connectorSlug}' not found.` };
      }
      const conn = connRes.rows[0];

      // Determine requested siteId for scoping & audit logging
      const requestedSiteId = String(
        toolArgs?.siteId || toolArgs?.metaSiteId || toolArgs?.wixSiteId || ""
      ).trim();

      // Enforce single-site isolation (both top-level args and nested payloads) for scoped capability tokens
      if (scopedSiteId) {
        const crossSiteReason = findCrossSiteViolationInPayload(toolArgs, scopedSiteId);
        if (crossSiteReason) {
          await writeAuditLog(env, {
            connectorSlug,
            tokenLabel,
            callerRole,
            toolName,
            targetSiteId: requestedSiteId || "cross-site",
            policyDecision: "blocked_scope",
            blockedReason: crossSiteReason,
          });
          return { ok: false, blocked: true, error: crossSiteReason };
        }
      }

      // Enforce explicit tool allowlist when set on capability token
      if (allowedTools && !allowedTools.includes(toolName)) {
        const reason = `Tool '${toolName}' is not in capability token allowlist: [${allowedTools.join(", ")}]`;
        await writeAuditLog(env, {
          connectorSlug,
          tokenLabel,
          callerRole,
          toolName,
          targetSiteId: requestedSiteId || scopedSiteId,
          policyDecision: "blocked_scope",
          blockedReason: reason,
        });
        return { ok: false, blocked: true, error: reason };
      }

      // Block account-level / high-privilege tools for delegated capability tokens unless explicitly allowlisted
      if (
        enforceToken &&
        ACCOUNT_LEVEL_OWNER_ONLY_TOOLS.has(toolName) &&
        !(allowedTools && allowedTools.includes(toolName))
      ) {
        const reason = `PyreSec Agency Firewall blocked account-level tool '${toolName}' for delegated capability token.`;
        await writeAuditLog(env, {
          connectorSlug,
          tokenLabel,
          callerRole,
          toolName,
          targetSiteId: requestedSiteId || scopedSiteId,
          policyDecision: "blocked_pyresec",
          blockedReason: reason,
        });
        return { ok: false, blocked: true, error: reason };
      }

      // Enforce PyreSec Destructive-Action Firewall (tool name + deep argument/payload scan)
      let blockedPatterns = DEFAULT_BLOCKED_PATTERNS;
      try {
        blockedPatterns = JSON.parse(String(conn.default_blocked_patterns || "[]"));
      } catch {
        blockedPatterns = DEFAULT_BLOCKED_PATTERNS;
      }
      const destructiveMatch = isDestructiveTool(toolName, blockedPatterns);
      if (destructiveMatch && !(effectiveOwnerOverride && allowDestructive)) {
        const reason = `PyreSec Agency Firewall blocked destructive tool '${toolName}' (matched '${destructiveMatch}').`;
        await writeAuditLog(env, {
          connectorSlug,
          tokenLabel,
          callerRole,
          toolName,
          targetSiteId: requestedSiteId || scopedSiteId,
          policyDecision: "blocked_pyresec",
          blockedReason: reason,
        });
        return { ok: false, blocked: true, error: reason };
      }

      const payloadViolation = inspectPayloadForDestructiveOps(toolName, toolArgs);
      if (payloadViolation && !(effectiveOwnerOverride && allowDestructive)) {
        await writeAuditLog(env, {
          connectorSlug,
          tokenLabel,
          callerRole,
          toolName,
          targetSiteId: requestedSiteId || scopedSiteId,
          policyDecision: "blocked_pyresec",
          blockedReason: payloadViolation,
        });
        return { ok: false, blocked: true, error: payloadViolation };
      }

      // Resolve server-side upstream credentials
      const auth = resolveUpstreamHeaders(
        String(conn.provider),
        conn.account_id ? String(conn.account_id) : null,
        env
      );
      if (!auth.ok) {
        return { ok: false, error: auth.error };
      }

      // Increment capability token usage atomically before forwarding
      if (tokenId !== null) {
        await executeTursoSql(
          env,
          `UPDATE agency_capability_tokens SET calls_used = calls_used + 1 WHERE id = ?`,
          [tokenId]
        );
      }

      try {
        const result = await callUpstreamAgencyMcp(
          String(conn.server_url),
          auth.headers,
          "tools/call",
          {
            name: toolName,
            arguments: toolArgs,
          }
        );

        await writeAuditLog(env, {
          connectorSlug,
          tokenLabel,
          callerRole,
          toolName,
          targetSiteId: requestedSiteId || scopedSiteId,
          policyDecision: "allowed",
        });

        return { ok: true, connectorSlug, toolName, result };
      } catch (err: any) {
        await writeAuditLog(env, {
          connectorSlug,
          tokenLabel,
          callerRole,
          toolName,
          targetSiteId: requestedSiteId || scopedSiteId,
          policyDecision: "error",
          blockedReason: err?.message || "Upstream MCP error",
        });
        return {
          ok: false,
          error: `Upstream MCP call '${toolName}' on '${connectorSlug}' failed`,
          message: err?.message || String(err),
        };
      }
    },
  },
  {
    name: "agency_audit_logs",
    description:
      "Read-only view of recent Lokha Agency MCP Gateway audit logs showing allowed, PyreSec-blocked, and scope-blocked upstream tool calls across connected agency accounts. Restricted to platform owners.",
    scope: "private",
    tier: "free",
    requiredRole: "owner",
    schema: {
      limit: z.number().int().min(1).max(100).default(25).describe("Number of recent log entries to return"),
    },
    handler: async ({ limit = 25 }: { limit?: number }, env: Env) => {
      const res = await executeTursoSql(
        env,
        `SELECT id, connector_slug, token_label, caller_role, tool_name, target_site_id, policy_decision, blocked_reason,
                datetime(created_at, 'unixepoch') AS created_utc
         FROM agency_audit_logs ORDER BY id DESC LIMIT ?`,
        [limit]
      );
      if (!res.ok) {
        return { ok: false, error: res.error };
      }
      return { ok: true, logs: res.rows || [] };
    },
  },
];
