/**
 * Composio REST API v3 MCP Tools (Owner-only)
 *
 * Uses env.COMPOSIO_API_KEY (encrypted Cloudflare Worker Secret) to inspect connected
 * accounts (Reddit, X/Twitter, LinkedIn, etc.), discover tool slugs, and execute actions.
 */
import { z } from "zod";
import { CallerProfile, Env, ToolDefinition } from "../types";

type ToolCtx = {
  isAdmin?: boolean;
  caller?: CallerProfile;
};

function assertOwner(context?: ToolCtx): string | null {
  if (!context?.isAdmin && context?.caller?.role !== "owner") {
    return "Forbidden: Composio integration tools require owner authentication.";
  }
  return null;
}

async function callComposio(
  path: string,
  options: {
    method?: "GET" | "POST" | "DELETE";
    query?: Record<string, string | number | undefined>;
    body?: Record<string, unknown>;
  },
  env: Env
): Promise<{ ok: boolean; status: number; data?: any; error?: string }> {
  const apiKey = env.COMPOSIO_API_KEY?.trim();
  if (!apiKey) {
    return {
      ok: false,
      status: 401,
      error: "Missing COMPOSIO_API_KEY secret on Cloudflare Worker. Add it in Workers Settings -> Variables and Secrets.",
    };
  }

  const url = new URL(`https://backend.composio.dev/api/v3${path.startsWith("/") ? path : `/${path}`}`);
  if (options.query) {
    for (const [k, v] of Object.entries(options.query)) {
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    }
  }

  const headers: Record<string, string> = {
    "x-api-key": apiKey,
    Accept: "application/json",
  };
  const init: RequestInit = { method: options.method || "GET", headers };
  if (options.body && options.method === "POST") {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(options.body);
  }

  try {
    const res = await fetch(url.toString(), init);
    const text = await res.text();
    let data: any = {};
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text.slice(0, 500) };
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: data?.error?.message || data?.message || `Composio HTTP ${res.status}`,
        data,
      };
    }
    return { ok: true, status: res.status, data };
  } catch (err: any) {
    return { ok: false, status: 500, error: err?.message || "Composio request failed" };
  }
}

export const composioTools: ToolDefinition[] = [
  {
    name: "composio_list_connections",
    description: "List all connected Composio accounts (Reddit, X/Twitter, LinkedIn, etc.) with their IDs, toolkits, and status (owner-only).",
    scope: "private",
    tier: "free",
    schema: {
      toolkitSlug: z.string().optional().describe("Optional filter e.g. 'reddit', 'twitter', 'linkedin'"),
      limit: z.number().int().min(1).max(100).optional().default(30),
    },
    handler: async (args: { toolkitSlug?: string; limit?: number }, env: Env, context?: ToolCtx) => {
      const denied = assertOwner(context);
      if (denied) return { ok: false, error: denied };
      return callComposio(
        "/connected_accounts",
        { query: { toolkit_slugs: args.toolkitSlug, limit: args.limit || 30 } },
        env
      );
    },
  },
  {
    name: "composio_search_tools",
    description: "Search available Composio tool slugs and input schemas for a toolkit such as reddit, twitter, or linkedin (owner-only).",
    scope: "private",
    tier: "free",
    schema: {
      toolkitSlug: z.string().describe("Toolkit slug e.g. 'reddit', 'twitter', 'linkedin'"),
      search: z.string().optional().describe("Optional search keyword e.g. 'post', 'submit', 'tweet'"),
      limit: z.number().int().min(1).max(50).optional().default(15),
    },
    handler: async (args: { toolkitSlug: string; search?: string; limit?: number }, env: Env, context?: ToolCtx) => {
      const denied = assertOwner(context);
      if (denied) return { ok: false, error: denied };
      return callComposio(
        "/tools",
        { query: { toolkit_slug: args.toolkitSlug, search: args.search, limit: args.limit || 15 } },
        env
      );
    },
  },
  {
    name: "composio_execute_tool",
    description: "Execute any Composio v3 tool (e.g. REDDIT_CREATE_REDDIT_POST, TWITTER_CREATION_OF_A_POST, LINKEDIN_CREATE_LINKED_IN_POST) using a connected account (owner-only).",
    scope: "private",
    tier: "free",
    schema: {
      toolSlug: z.string().describe("Exact Composio tool slug from composio_search_tools"),
      connectedAccountId: z.string().optional().describe("Connected account ID (e.g. ca_...) from composio_list_connections"),
      userId: z.string().optional().describe("Optional Composio user_id / entity_id"),
      argumentsJson: z.string().describe("JSON string of arguments object to pass to the tool"),
    },
    handler: async (
      args: { toolSlug: string; connectedAccountId?: string; userId?: string; argumentsJson: string },
      env: Env,
      context?: ToolCtx
    ) => {
      const denied = assertOwner(context);
      if (denied) return { ok: false, error: denied };
      let parsedArgs: Record<string, unknown> = {};
      try {
        parsedArgs = JSON.parse(args.argumentsJson || "{}");
      } catch {
        return { ok: false, error: "argumentsJson must be valid JSON" };
      }
      const body: Record<string, unknown> = {
        arguments: parsedArgs,
      };
      if (args.connectedAccountId) body.connected_account_id = args.connectedAccountId;
      if (args.userId) body.user_id = args.userId;
      return callComposio(`/tools/execute/${encodeURIComponent(args.toolSlug)}`, { method: "POST", body }, env);
    },
  },
];
