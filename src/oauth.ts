/**
 * Stateless OAuth 2.1 Provider for Lokha MCP Gateway (GitHub OAuth + PKCE S256 + RFC 7591 DCR)
 *
 * Zero external dependencies & zero KV namespaces required:
 * - Signs short-lived state, authorization codes, access tokens, and refresh tokens with HMAC-SHA256
 *   using env.OAUTH_SIGNING_SECRET || env.AUTH_TOKEN.
 * - Authenticates owners via GitHub OAuth restricted to GITHUB_ALLOWED_USERS (default: taralokha,jith-jstrange).
 * - Enforces RFC 9728 401 + WWW-Authenticate challenge on /oauth/mcp so MCP clients auto-trigger OAuth.
 */
import { Env } from "./types";

const ISSUER = "https://mcp.lokha.today";
const CALLBACK_URL = `${ISSUER}/oauth/callback`;
const ACCESS_TOKEN_TTL_SEC = 86400; // 24 hours
const REFRESH_TOKEN_TTL_SEC = 86400 * 30; // 30 days
const CODE_TTL_SEC = 300; // 5 minutes
const STATE_TTL_SEC = 600; // 10 minutes

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id",
};

function jsonResponse(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function randomHex(byteLen: number): string {
  const arr = new Uint8Array(byteLen);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(str: string): Uint8Array {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function getSigningSecret(env: Env): string {
  const secret = (env.OAUTH_SIGNING_SECRET || env.AUTH_TOKEN || "").trim();
  if (!secret) throw new Error("Missing OAUTH_SIGNING_SECRET / AUTH_TOKEN for OAuth signing");
  return secret;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

async function signPayload(prefix: string, payload: Record<string, unknown>, env: Env): Promise<string> {
  const key = await importHmacKey(getSigningSecret(env));
  const encoded = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const sigBuf = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${prefix}.${encoded}`));
  const sig = base64UrlEncode(new Uint8Array(sigBuf));
  return `${prefix}_${encoded}.${sig}`;
}

async function verifyPayload<T = Record<string, unknown>>(
  token: string,
  expectedPrefix: string,
  env: Env
): Promise<T | null> {
  if (!token || !token.startsWith(`${expectedPrefix}_`)) return null;
  const body = token.slice(expectedPrefix.length + 1);
  const dot = body.lastIndexOf(".");
  if (dot <= 0) return null;
  const encoded = body.slice(0, dot);
  const sigStr = body.slice(dot + 1);
  try {
    const key = await importHmacKey(getSigningSecret(env));
    const ok = await crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlDecode(sigStr),
      new TextEncoder().encode(`${expectedPrefix}.${encoded}`)
    );
    if (!ok) return null;
    const parsed = JSON.parse(new TextDecoder().decode(base64UrlDecode(encoded))) as any;
    if (typeof parsed.exp === "number" && Date.now() / 1000 > parsed.exp) return null;
    return parsed as T;
  } catch {
    return null;
  }
}

async function computePkceS256(verifier: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64UrlEncode(new Uint8Array(hash));
}

export async function verifyOAuthAccessToken(
  token: string,
  env: Env
): Promise<{ valid: boolean; sub?: string; role?: "owner" }> {
  const payload = await verifyPayload<{ sub: string; role: "owner"; exp: number }>(
    token,
    "lokha_oauth",
    env
  );
  if (!payload || !payload.sub) return { valid: false };
  return { valid: true, sub: payload.sub, role: "owner" };
}

function authServerMetadata() {
  return {
    issuer: ISSUER,
    authorization_endpoint: `${ISSUER}/oauth/authorize`,
    token_endpoint: `${ISSUER}/oauth/token`,
    registration_endpoint: `${ISSUER}/oauth/register`,
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
    scopes_supported: ["mcp:read", "mcp:write", "mcp:admin"],
  };
}

export async function handleOAuthRoutes(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (
    request.method === "OPTIONS" &&
    (path.startsWith("/oauth/") || path.startsWith("/.well-known/oauth-") || path.startsWith("/.well-known/openid-configuration"))
  ) {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  // Enforce OAuth 2.1 challenge on /oauth/mcp so MCP clients automatically run the GitHub OAuth flow
  if (path === "/oauth/mcp") {
    const authHeader = request.headers.get("Authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    let authorized = false;
    if (token && token.startsWith("lokha_oauth_")) {
      const check = await verifyOAuthAccessToken(token, env);
      authorized = check.valid;
    } else if (
      token &&
      ((env.AUTH_TOKEN && token === env.AUTH_TOKEN.trim()) ||
        (env.LOKHA_API_KEY && token === env.LOKHA_API_KEY.trim()))
    ) {
      authorized = true;
    }
    console.log("[oauth]", request.method, path, "authorized:", authorized);
    if (!authorized) {
      return jsonResponse(
        {
          error: "unauthorized",
          error_description: "OAuth 2.1 Bearer token required for /oauth/mcp",
        },
        401,
        {
          "WWW-Authenticate": `Bearer realm="lokha-mcp", resource_metadata="${ISSUER}/.well-known/oauth-protected-resource"`,
        }
      );
    }
    return null;
  }

  // RFC 9728 Protected Resource Metadata
  if (path.startsWith("/.well-known/oauth-protected-resource")) {
    console.log("[oauth]", request.method, path);
    return jsonResponse({
      resource: `${ISSUER}/oauth/mcp`,
      authorization_servers: [ISSUER],
      bearer_methods_supported: ["header"],
      scopes_supported: ["mcp:read", "mcp:write", "mcp:admin"],
    });
  }

  // RFC 8414 Authorization Server Metadata & OIDC Discovery alias
  if (
    path.startsWith("/.well-known/oauth-authorization-server") ||
    path.startsWith("/.well-known/openid-configuration")
  ) {
    console.log("[oauth]", request.method, path);
    return jsonResponse(authServerMetadata());
  }

  // RFC 7591 Dynamic Client Registration (stateless, supports public & confidential clients)
  if (path === "/oauth/register" && request.method === "POST") {
    let body: any = {};
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: "invalid_client_metadata", error_description: "Invalid JSON body" }, 400);
    }
    const redirectUris: string[] = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
    if (redirectUris.length === 0) {
      return jsonResponse({ error: "invalid_redirect_uri", error_description: "redirect_uris is required" }, 400);
    }
    const clientName = typeof body.client_name === "string" ? body.client_name.slice(0, 80) : "MCP Client";
    const authMethod =
      typeof body.token_endpoint_auth_method === "string" &&
      ["none", "client_secret_post", "client_secret_basic"].includes(body.token_endpoint_auth_method)
        ? body.token_endpoint_auth_method
        : "none";
    const clientId = `lokha_dcr_${randomHex(12)}`;
    const now = Math.floor(Date.now() / 1000);
    const resp: Record<string, unknown> = {
      client_id: clientId,
      client_id_issued_at: now,
      client_name: clientName,
      redirect_uris: redirectUris,
      grant_types: Array.isArray(body.grant_types) && body.grant_types.length ? body.grant_types : ["authorization_code", "refresh_token"],
      response_types: Array.isArray(body.response_types) && body.response_types.length ? body.response_types : ["code"],
      token_endpoint_auth_method: authMethod,
    };
    if (authMethod !== "none") {
      resp.client_secret = `lokha_cs_${randomHex(16)}`;
      resp.client_secret_expires_at = 0;
    }
    console.log("[oauth] DCR registered:", clientName, authMethod, redirectUris);
    return jsonResponse(resp, 201);
  }

  // OAuth 2.1 Authorize -> Redirect to GitHub OAuth
  if (path === "/oauth/authorize" && request.method === "GET") {
    const clientId = env.GITHUB_OAUTH_CLIENT_ID?.trim();
    if (!clientId) {
      return jsonResponse(
        {
          error: "server_error",
          error_description:
            "GitHub OAuth is not configured yet. Add GITHUB_OAUTH_CLIENT_ID and GITHUB_OAUTH_CLIENT_SECRET as Cloudflare Worker Secrets.",
        },
        503
      );
    }

    const redirectUri = url.searchParams.get("redirect_uri") || "";
    const clientState = url.searchParams.get("state") || "";
    const codeChallenge = url.searchParams.get("code_challenge") || "";
    const codeChallengeMethod = url.searchParams.get("code_challenge_method") || "S256";
    console.log("[oauth] authorize redirect_uri:", redirectUri);

    if (
      !redirectUri ||
      (!redirectUri.startsWith("https://") &&
        !redirectUri.startsWith("http://localhost") &&
        !redirectUri.startsWith("http://127.0.0.1"))
    ) {
      return jsonResponse({ error: "invalid_request", error_description: "Valid redirect_uri is required" }, 400);
    }

    const signedState = await signPayload(
      "lokha_state",
      {
        redirect_uri: redirectUri,
        client_state: clientState,
        code_challenge: codeChallenge,
        code_challenge_method: codeChallengeMethod,
        exp: Math.floor(Date.now() / 1000) + STATE_TTL_SEC,
      },
      env
    );

    const ghUrl = new URL("https://github.com/login/oauth/authorize");
    ghUrl.searchParams.set("client_id", clientId);
    ghUrl.searchParams.set("redirect_uri", CALLBACK_URL);
    ghUrl.searchParams.set("scope", "read:user");
    ghUrl.searchParams.set("state", signedState);

    return Response.redirect(ghUrl.toString(), 302);
  }

  // GitHub OAuth Callback -> Verify owner login & redirect back to MCP client with signed code
  if (path === "/oauth/callback" && request.method === "GET") {
    const ghCode = url.searchParams.get("code") || "";
    const signedState = url.searchParams.get("state") || "";
    const stateData = await verifyPayload<{
      redirect_uri: string;
      client_state: string;
      code_challenge: string;
      code_challenge_method: string;
      exp: number;
    }>(signedState, "lokha_state", env);

    if (!ghCode || !stateData) {
      return jsonResponse({ error: "invalid_request", error_description: "Invalid or expired OAuth state/code" }, 400);
    }

    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        client_id: env.GITHUB_OAUTH_CLIENT_ID?.trim(),
        client_secret: env.GITHUB_OAUTH_CLIENT_SECRET?.trim(),
        code: ghCode,
        redirect_uri: CALLBACK_URL,
      }),
    });

    const tokenJson = (await tokenRes.json().catch(() => ({}))) as any;
    if (!tokenJson.access_token) {
      console.log("[oauth] GitHub token exchange failed:", JSON.stringify(tokenJson));
      return jsonResponse({ error: "access_denied", error_description: "GitHub OAuth token exchange failed" }, 401);
    }

    const userRes = await fetch("https://api.github.com/user", {
      headers: {
        Authorization: `Bearer ${tokenJson.access_token}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "Lokha-MCP-OAuth/1.0",
      },
    });
    const userJson = (await userRes.json().catch(() => ({}))) as any;
    const login = String(userJson.login || "").toLowerCase();

    const allowed = (env.GITHUB_ALLOWED_USERS || "taralokha,jith-jstrange")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    console.log("[oauth] GitHub callback login:", login, "allowed:", allowed.includes(login));
    if (!login || !allowed.includes(login)) {
      return jsonResponse(
        {
          error: "access_denied",
          error_description: `GitHub user '${login || "unknown"}' is not authorized for Lokha MCP admin access.`,
        },
        403
      );
    }

    const authCode = await signPayload(
      "lokha_code",
      {
        sub: login,
        redirect_uri: stateData.redirect_uri,
        code_challenge: stateData.code_challenge,
        exp: Math.floor(Date.now() / 1000) + CODE_TTL_SEC,
      },
      env
    );

    const dest = new URL(stateData.redirect_uri);
    dest.searchParams.set("code", authCode);
    if (stateData.client_state) dest.searchParams.set("state", stateData.client_state);
    return Response.redirect(dest.toString(), 302);
  }

  // OAuth 2.1 Token Endpoint (authorization_code + refresh_token)
  if (path === "/oauth/token" && request.method === "POST") {
    const contentType = request.headers.get("content-type") || "";
    let params: Record<string, string> = {};
    if (contentType.includes("application/json")) {
      params = (await request.json().catch(() => ({}))) as Record<string, string>;
    } else {
      const form = new URLSearchParams(await request.text());
      for (const [k, v] of form.entries()) params[k] = v;
    }

    const grantType = params.grant_type || "";
    console.log("[oauth] token grant_type:", grantType);

    if (grantType === "authorization_code") {
      const codeData = await verifyPayload<{
        sub: string;
        redirect_uri: string;
        code_challenge: string;
        exp: number;
      }>(params.code || "", "lokha_code", env);

      if (!codeData) {
        return jsonResponse({ error: "invalid_grant", error_description: "Invalid or expired authorization code" }, 400);
      }

      if (params.redirect_uri && params.redirect_uri !== codeData.redirect_uri) {
        return jsonResponse({ error: "invalid_grant", error_description: "redirect_uri mismatch" }, 400);
      }

      if (codeData.code_challenge) {
        if (!params.code_verifier) {
          return jsonResponse({ error: "invalid_grant", error_description: "Missing PKCE code_verifier" }, 400);
        }
        const computed = await computePkceS256(params.code_verifier);
        if (computed !== codeData.code_challenge) {
          return jsonResponse({ error: "invalid_grant", error_description: "PKCE verification failed" }, 400);
        }
      }

      const now = Math.floor(Date.now() / 1000);
      const accessToken = await signPayload(
        "lokha_oauth",
        { sub: codeData.sub, role: "owner", exp: now + ACCESS_TOKEN_TTL_SEC },
        env
      );
      const refreshToken = await signPayload(
        "lokha_refresh",
        { sub: codeData.sub, role: "owner", exp: now + REFRESH_TOKEN_TTL_SEC },
        env
      );

      return jsonResponse({
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: ACCESS_TOKEN_TTL_SEC,
        refresh_token: refreshToken,
        scope: "mcp:read mcp:write mcp:admin",
      });
    }

    if (grantType === "refresh_token") {
      const refData = await verifyPayload<{ sub: string; role: "owner"; exp: number }>(
        params.refresh_token || "",
        "lokha_refresh",
        env
      );
      if (!refData) {
        return jsonResponse({ error: "invalid_grant", error_description: "Invalid or expired refresh_token" }, 400);
      }
      const now = Math.floor(Date.now() / 1000);
      const accessToken = await signPayload(
        "lokha_oauth",
        { sub: refData.sub, role: "owner", exp: now + ACCESS_TOKEN_TTL_SEC },
        env
      );
      return jsonResponse({
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: ACCESS_TOKEN_TTL_SEC,
        scope: "mcp:read mcp:write mcp:admin",
      });
    }

    return jsonResponse({ error: "unsupported_grant_type" }, 400);
  }

  return null;
}
