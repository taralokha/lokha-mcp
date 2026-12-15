import { z } from "zod";
import { Env, ToolDefinition } from "../types";

function base64ToUtf8(b64: string): string {
  const clean = b64.replace(/\s+/g, "");
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder("utf-8").decode(bytes);
}

function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  const chunkSize = 0x8000;
  let bin = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(bin);
}

function getGitHubToken(env: Env): string {
  return (env.GITHUB_PAT || env.GITHUB_TOKEN || "").trim();
}

export const githubOwnerTools: ToolDefinition[] = [
  {
    name: "github_patch_file",
    description:
      "Server-side find-and-replace patch for any GitHub file (including multi-megabyte files like 796KB READMEs) using the owner's GITHUB_PAT secret. Fetches the file directly on Cloudflare Workers, applies exact string replacement in memory, and commits via GitHub Contents API. Restricted to platform owners.",
    scope: "private",
    tier: "free",
    requiredRole: "owner",
    schema: {
      owner: z.string().describe("GitHub repository owner (e.g. 'taralokha')"),
      repo: z.string().describe("GitHub repository name (e.g. 'awesome-remote-mcp-servers')"),
      path: z.string().describe("File path inside the repo (e.g. 'README.md')"),
      branch: z.string().describe("Target branch name (e.g. 'patch-1')"),
      find: z.string().describe("Exact substring to find in the file"),
      replace: z.string().describe("Replacement substring"),
      message: z.string().describe("Git commit message"),
      replaceAll: z
        .boolean()
        .optional()
        .default(false)
        .describe("Replace all occurrences instead of just the first match (default: false)"),
    },
    handler: async (
      args: {
        owner: string;
        repo: string;
        path: string;
        branch: string;
        find: string;
        replace: string;
        message: string;
        replaceAll?: boolean;
      },
      env: Env
    ) => {
      const token = getGitHubToken(env);
      if (!token) {
        return {
          ok: false,
          error:
            "GITHUB_PAT secret is not configured on personal-mcp-gateway. Add a GitHub Personal Access Token as GITHUB_PAT in Cloudflare Workers Secrets.",
        };
      }

      const encodedPath = args.path
        .split("/")
        .map((seg) => encodeURIComponent(seg))
        .join("/");
      const apiUrl = `https://api.github.com/repos/${encodeURIComponent(args.owner)}/${encodeURIComponent(
        args.repo
      )}/contents/${encodedPath}?ref=${encodeURIComponent(args.branch)}`;

      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "Lokha-MCP-Gateway/1.0",
      };

      const getRes = await fetch(apiUrl, { method: "GET", headers });
      if (!getRes.ok) {
        const errText = await getRes.text();
        return { ok: false, status: getRes.status, error: `Failed to fetch file metadata: ${errText}` };
      }

      const meta = (await getRes.json()) as any;
      const sha = String(meta.sha || "");
      if (!sha) {
        return { ok: false, error: "Could not resolve file SHA from GitHub response." };
      }

      let originalText = "";
      if (meta.content && meta.encoding === "base64") {
        originalText = base64ToUtf8(meta.content);
      } else if (meta.download_url) {
        const rawRes = await fetch(meta.download_url, {
          headers: { Authorization: `Bearer ${token}`, "User-Agent": "Lokha-MCP-Gateway/1.0" },
        });
        if (!rawRes.ok) {
          return { ok: false, status: rawRes.status, error: "Failed to download raw file content." };
        }
        originalText = await rawRes.text();
      } else {
        return { ok: false, error: "GitHub response did not include content or download_url." };
      }

      if (!originalText.includes(args.find)) {
        return {
          ok: false,
          error: "Target 'find' string was not found in the file. No commit was made.",
          fileBytes: originalText.length,
        };
      }

      let updatedText: string;
      let replacements = 0;
      if (args.replaceAll) {
        const parts = originalText.split(args.find);
        replacements = parts.length - 1;
        updatedText = parts.join(args.replace);
      } else {
        replacements = 1;
        updatedText = originalText.replace(args.find, args.replace);
      }

      const putUrl = `https://api.github.com/repos/${encodeURIComponent(args.owner)}/${encodeURIComponent(
        args.repo
      )}/contents/${encodedPath}`;

      const putRes = await fetch(putUrl, {
        method: "PUT",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          message: args.message,
          content: utf8ToBase64(updatedText),
          sha,
          branch: args.branch,
        }),
      });

      const putData = (await putRes.json().catch(() => ({}))) as any;
      if (!putRes.ok) {
        return {
          ok: false,
          status: putRes.status,
          error: putData?.message || `GitHub PUT failed (${putRes.status})`,
          details: putData,
        };
      }

      return {
        ok: true,
        replacements,
        bytesBefore: originalText.length,
        bytesAfter: updatedText.length,
        commitSha: putData?.commit?.sha || null,
        commitUrl: putData?.commit?.html_url || null,
      };
    },
  },
  {
    name: "github_api_action",
    description:
      "Execute an authenticated GitHub REST API request (GET, POST, PUT, PATCH, DELETE against https://api.github.com/*) using the owner's GITHUB_PAT secret. Use for actions outside GitHub App scopes (e.g. starring repos or updating cross-repo PR descriptions). Restricted to platform owners.",
    scope: "private",
    tier: "free",
    requiredRole: "owner",
    schema: {
      path: z
        .string()
        .describe("GitHub REST API path starting with '/' (e.g. '/user/starred/punkpeye/awesome-remote-mcp-servers')"),
      method: z
        .enum(["GET", "POST", "PUT", "PATCH", "DELETE"])
        .default("GET")
        .describe("HTTP method"),
      body: z.record(z.any()).optional().describe("Optional JSON request body for POST/PUT/PATCH"),
    },
    handler: async (
      args: { path: string; method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: Record<string, any> },
      env: Env
    ) => {
      const token = getGitHubToken(env);
      if (!token) {
        return {
          ok: false,
          error:
            "GITHUB_PAT secret is not configured on personal-mcp-gateway. Add a GitHub Personal Access Token as GITHUB_PAT in Cloudflare Workers Secrets.",
        };
      }

      const cleanPath = args.path.startsWith("/") ? args.path : `/${args.path}`;
      const url = `https://api.github.com${cleanPath}`;
      const method = args.method || "GET";

      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "Lokha-MCP-Gateway/1.0",
      };

      let bodyStr: string | undefined;
      if (args.body && ["POST", "PUT", "PATCH"].includes(method)) {
        headers["Content-Type"] = "application/json";
        bodyStr = JSON.stringify(args.body);
      }

      const res = await fetch(url, { method, headers, body: bodyStr });
      if (res.status === 204) {
        return { ok: true, status: 204, message: "No Content (Success)" };
      }

      const text = await res.text();
      let data: any = text;
      try {
        data = JSON.parse(text);
      } catch {}

      return {
        ok: res.ok,
        status: res.status,
        data,
      };
    },
  },
];
