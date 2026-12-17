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

function base64UrlEncode(input: Uint8Array | string): string {
  const b64 =
    typeof input === "string"
      ? utf8ToBase64(input)
      : (() => {
          let bin = "";
          for (let i = 0; i < input.length; i++) bin += String.fromCharCode(input[i]);
          return btoa(bin);
        })();
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToBytes(pem: string): { bytes: Uint8Array; isPkcs1: boolean } {
  const normalized = pem.replace(/\\n/g, "\n").trim();
  const isPkcs1 = normalized.includes("BEGIN RSA PRIVATE KEY");
  const body = normalized
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s+/g, "");
  const bin = atob(body);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, isPkcs1 };
}

function derLength(len: number): Uint8Array {
  if (len < 0x80) return new Uint8Array([len]);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return new Uint8Array([0x80 | bytes.length, ...bytes]);
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

/**
 * Wraps a PKCS#1 RSAPrivateKey DER buffer into a PKCS#8 PrivateKeyInfo DER buffer
 * so Cloudflare Workers WebCrypto (`crypto.subtle.importKey("pkcs8", ...)`) can import
 * standard GitHub App `.pem` keys directly with zero external dependencies.
 */
function wrapPkcs1InPkcs8(pkcs1: Uint8Array): Uint8Array {
  // version = INTEGER 0
  const version = new Uint8Array([0x02, 0x01, 0x00]);
  // AlgorithmIdentifier = SEQUENCE { OID rsaEncryption (1.2.840.113549.1.1.1), NULL }
  const algId = new Uint8Array([
    0x30, 0x0d,
    0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01,
    0x05, 0x00,
  ]);
  const privateKeyOctet = concatBytes(new Uint8Array([0x04]), derLength(pkcs1.length), pkcs1);
  const inner = concatBytes(version, algId, privateKeyOctet);
  return concatBytes(new Uint8Array([0x30]), derLength(inner.length), inner);
}

let cachedJithAppToken: { token: string; expiresAt: number } | null = null;

async function createGitHubAppJwt(appId: string, privateKeyPem: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iat: now - 60,
      exp: now + 9 * 60,
      iss: appId.trim(),
    })
  );
  const signingInput = `${header}.${payload}`;

  const { bytes, isPkcs1 } = pemToBytes(privateKeyPem);
  const pkcs8 = isPkcs1 ? wrapPkcs1InPkcs8(bytes) : bytes;

  const key = await crypto.subtle.importKey(
    "pkcs8",
    pkcs8,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(signingInput)
  );
  return `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;
}

async function getJithAppInstallationToken(env: Env): Promise<{ token?: string; error?: string }> {
  const appId = (env.JITH_GH_APP_ID || "").trim();
  const installationId = (env.JITH_GH_INSTALLATION_ID || "").trim();
  const privateKey = (env.JITH_GH_PRIVATE_KEY || "").trim();
  if (!appId || !installationId || !privateKey) {
    return {
      error:
        "Missing JITH_GH_APP_ID, JITH_GH_INSTALLATION_ID, or JITH_GH_PRIVATE_KEY secret on personal-mcp-gateway.",
    };
  }

  if (cachedJithAppToken && cachedJithAppToken.expiresAt > Date.now() + 60_000) {
    return { token: cachedJithAppToken.token };
  }

  try {
    const jwt = await createGitHubAppJwt(appId, privateKey);
    const res = await fetch(
      `https://api.github.com/app/installations/${encodeURIComponent(installationId)}/access_tokens`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${jwt}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "Lokha-MCP-Gateway/1.0",
        },
      }
    );
    const data = (await res.json().catch(() => ({}))) as any;
    if (!res.ok || !data?.token) {
      return {
        error: `Failed to mint jith-jstrange GitHub App installation token (HTTP ${res.status}): ${
          data?.message || "unknown error"
        }`,
      };
    }
    const expiresAt = data.expires_at ? Date.parse(data.expires_at) : Date.now() + 50 * 60_000;
    cachedJithAppToken = { token: String(data.token), expiresAt };
    return { token: String(data.token) };
  } catch (err: any) {
    return { error: `GitHub App JWT signing failed: ${err?.message || String(err)}` };
  }
}

function getGitHubToken(env: Env): string {
  return (env.GITHUB_PAT || env.GITHUB_TOKEN || "").trim();
}

async function resolveGitHubAuth(
  env: Env,
  options: { owner?: string; path?: string; asApp?: "auto" | "jith-jstrange" | "pat" }
): Promise<{ token: string; authSource: "jith-jstrange-app" | "pat"; error?: string }> {
  const wantsJith =
    options.asApp === "jith-jstrange" ||
    (options.asApp !== "pat" &&
      (options.owner?.toLowerCase() === "jith-jstrange" ||
        (options.path || "").toLowerCase().startsWith("/repos/jith-jstrange/")));

  if (wantsJith && env.JITH_GH_APP_ID && env.JITH_GH_INSTALLATION_ID && env.JITH_GH_PRIVATE_KEY) {
    const appRes = await getJithAppInstallationToken(env);
    if (appRes.token) {
      return { token: appRes.token, authSource: "jith-jstrange-app" };
    }
    if (options.asApp === "jith-jstrange") {
      return { token: "", authSource: "jith-jstrange-app", error: appRes.error };
    }
  }

  const pat = getGitHubToken(env);
  if (!pat) {
    return {
      token: "",
      authSource: "pat",
      error:
        "GITHUB_PAT secret is not configured on personal-mcp-gateway. Add a GitHub Personal Access Token as GITHUB_PAT in Cloudflare Workers Secrets.",
    };
  }
  return { token: pat, authSource: "pat" };
}

export const githubOwnerTools: ToolDefinition[] = [
  {
    name: "github_patch_file",
    description:
      "Server-side find-and-replace patch for any GitHub file (including multi-megabyte files like 796KB READMEs). Automatically routes jith-jstrange/* repos through the Lokha Ops Bot GitHub App and other repos through GITHUB_PAT. Restricted to platform owners.",
    scope: "private",
    tier: "free",
    requiredRole: "owner",
    schema: {
      owner: z.string().describe("GitHub repository owner (e.g. 'taralokha' or 'jith-jstrange')"),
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
      const auth = await resolveGitHubAuth(env, { owner: args.owner });
      if (!auth.token) {
        return { ok: false, error: auth.error };
      }

      const encodedPath = args.path
        .split("/")
        .map((seg) => encodeURIComponent(seg))
        .join("/");
      const apiUrl = `https://api.github.com/repos/${encodeURIComponent(args.owner)}/${encodeURIComponent(
        args.repo
      )}/contents/${encodedPath}?ref=${encodeURIComponent(args.branch)}`;

      const headers: Record<string, string> = {
        Authorization: `Bearer ${auth.token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "Lokha-MCP-Gateway/1.0",
      };

      const getRes = await fetch(apiUrl, { method: "GET", headers });
      if (!getRes.ok) {
        const errText = await getRes.text();
        return { ok: false, status: getRes.status, authSource: auth.authSource, error: `Failed to fetch file metadata: ${errText}` };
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
          headers: { Authorization: `Bearer ${auth.token}`, "User-Agent": "Lokha-MCP-Gateway/1.0" },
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
          authSource: auth.authSource,
          error: putData?.message || `GitHub PUT failed (${putRes.status})`,
          details: putData,
        };
      }

      return {
        ok: true,
        authSource: auth.authSource,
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
      "Execute an authenticated GitHub REST API request (GET, POST, PUT, PATCH, DELETE against https://api.github.com/*). Automatically routes /repos/jith-jstrange/* requests through the Lokha Ops Bot GitHub App installation token and other requests through GITHUB_PAT. Restricted to platform owners.",
    scope: "private",
    tier: "free",
    requiredRole: "owner",
    schema: {
      path: z
        .string()
        .describe("GitHub REST API path starting with '/' (e.g. '/repos/jith-jstrange/lokha-mcp')"),
      method: z
        .enum(["GET", "POST", "PUT", "PATCH", "DELETE"])
        .default("GET")
        .describe("HTTP method"),
      body: z.record(z.any()).optional().describe("Optional JSON request body for POST/PUT/PATCH"),
      asApp: z
        .enum(["auto", "jith-jstrange", "pat"])
        .optional()
        .default("auto")
        .describe("Auth routing: 'auto' uses Lokha Ops Bot App for /repos/jith-jstrange/*, otherwise GITHUB_PAT."),
    },
    handler: async (
      args: {
        path: string;
        method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
        body?: Record<string, any>;
        asApp?: "auto" | "jith-jstrange" | "pat";
      },
      env: Env
    ) => {
      const cleanPath = args.path.startsWith("/") ? args.path : `/${args.path}`;
      const auth = await resolveGitHubAuth(env, { path: cleanPath, asApp: args.asApp });
      if (!auth.token) {
        return { ok: false, error: auth.error };
      }

      const url = `https://api.github.com${cleanPath}`;
      const method = args.method || "GET";

      const headers: Record<string, string> = {
        Authorization: `Bearer ${auth.token}`,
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
        return { ok: true, status: 204, authSource: auth.authSource, message: "No Content (Success)" };
      }

      const text = await res.text();
      let data: any = text;
      try {
        data = JSON.parse(text);
      } catch {}

      return {
        ok: res.ok,
        status: res.status,
        authSource: auth.authSource,
        data,
      };
    },
  },
];
