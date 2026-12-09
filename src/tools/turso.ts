/**
 * Owner-only Turso SQL & Platform API MCP Tools
 */
import { z } from "zod";
import { CallerProfile, Env, ToolDefinition } from "../types";
import { executeTursoSql, SqlArg } from "../turso";

type ToolCtx = {
  isAdmin?: boolean;
  caller?: CallerProfile;
};

function assertOwner(context?: ToolCtx): string | null {
  if (!context?.isAdmin && context?.caller?.role !== "owner") {
    return "Forbidden: Turso database tools require Platform Owner privileges.";
  }
  return null;
}

export const tursoTools: ToolDefinition[] = [
  {
    name: "turso_query",
    description:
      "Execute a parameterized SQL query against the lokha.today Turso database (Platform Owner Tool).",
    scope: "private",
    tier: "free",
    requiredRole: "owner",
    schema: {
      sql: z.string().describe("SQL query to execute (SELECT, INSERT, UPDATE, DELETE, etc.)"),
      argsJson: z
        .string()
        .optional()
        .describe("Optional JSON array of positional parameters e.g. '[\"value\", 123]'"),
    },
    handler: async (args: { sql: string; argsJson?: string }, env: Env, context?: ToolCtx) => {
      const denied = assertOwner(context);
      if (denied) return { ok: false, error: denied };

      let parsedArgs: SqlArg[] = [];
      if (args.argsJson) {
        try {
          const raw = JSON.parse(args.argsJson);
          if (!Array.isArray(raw)) {
            return { ok: false, error: "argsJson must be a JSON array" };
          }
          parsedArgs = raw;
        } catch {
          return { ok: false, error: "argsJson must be valid JSON" };
        }
      }
      return executeTursoSql(env, args.sql, parsedArgs);
    },
  },
  {
    name: "turso_platform_api",
    description:
      "Call the Turso Platform REST API v1 (list orgs, databases, usage, or mint tokens) using TURSO_PLATFORM_API_TOKEN (Platform Owner Tool).",
    scope: "private",
    tier: "free",
    requiredRole: "owner",
    schema: {
      path: z
        .string()
        .describe("API path under https://api.turso.tech/v1 e.g. '/organizations' or '/organizations/jith/databases'"),
      method: z.enum(["GET", "POST", "DELETE"]).optional().default("GET"),
      bodyJson: z.string().optional().describe("Optional JSON body for POST requests"),
    },
    handler: async (
      args: { path: string; method?: "GET" | "POST" | "DELETE"; bodyJson?: string },
      env: Env,
      context?: ToolCtx
    ) => {
      const denied = assertOwner(context);
      if (denied) return { ok: false, error: denied };

      const token = env.TURSO_PLATFORM_API_TOKEN?.trim();
      if (!token) {
        return { ok: false, error: "Missing TURSO_PLATFORM_API_TOKEN secret on Worker." };
      }

      const normalizedPath = args.path.startsWith("/") ? args.path : `/${args.path}`;
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      };
      const init: RequestInit = { method: args.method || "GET", headers };
      if (args.bodyJson && init.method === "POST") {
        headers["Content-Type"] = "application/json";
        init.body = args.bodyJson;
      }

      const res = await fetch(`https://api.turso.tech/v1${normalizedPath}`, init);
      const text = await res.text();
      let data: any = {};
      try {
        data = JSON.parse(text);
      } catch {
        data = { raw: text.slice(0, 500) };
      }
      return { ok: res.ok, status: res.status, data };
    },
  },
];
