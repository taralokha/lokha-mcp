import { z } from "zod";
import { Env, ToolDefinition } from "../types";
import { fetchLokha } from "./http";

export const shieldTools: ToolDefinition[] = [
  {
    name: "lokha_shield_scan",
    description:
      "Run a live Lokha Shield (PyreSec) security audit on any public GitHub MCP repository (owner/repo) or raw SKILL.md / mcp.json snippet. Returns security grade, score, rule findings (PYRE-001 through PYRE-012), and a shareable SVG badge URL on lokha.today/shield.",
    scope: "public",
    tier: "free",
    schema: {
      repo: z
        .string()
        .optional()
        .describe("Public GitHub repository in 'owner/repo' format or full GitHub URL (e.g. 'taralokha/lokha-mcp')"),
      content: z
        .string()
        .optional()
        .describe("Raw SKILL.md, mcp.json, or MCP server source snippet to audit inline (use when not scanning a GitHub repo)"),
      filename: z
        .string()
        .optional()
        .default("SKILL.md")
        .describe("Optional filename hint when scanning inline content (e.g. 'mcp.json', 'SKILL.md')"),
    },
    handler: async (args: { repo?: string; content?: string; filename?: string }, env: Env) => {
      if (!args.repo && !args.content) {
        return {
          ok: false,
          error: "Provide either 'repo' (e.g. 'taralokha/lokha-mcp') or 'content' (inline SKILL.md / mcp.json text).",
        };
      }

      const payload: Record<string, string> = args.repo
        ? { mode: "github", repo: args.repo }
        : { mode: "snippet", content: args.content || "", filename: args.filename || "SKILL.md" };

      const res = await fetchLokha(env, "/api/shield/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const text = await res.text();
      try {
        const parsed = JSON.parse(text);
        if (!res.ok) {
          return {
            ok: false,
            status: res.status,
            error: parsed?.error || parsed?.message || `HTTP ${res.status}`,
            data: parsed,
          };
        }
        return parsed;
      } catch {
        return {
          ok: false,
          status: res.status,
          error: `Upstream /api/shield/scan returned HTTP ${res.status}: ${text.slice(0, 160).trim()}`,
        };
      }
    },
  },
];
