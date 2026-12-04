import fs from 'node:fs';

// 1. Patch src/types.ts
let types = fs.readFileSync('src/types.ts', 'utf8');
if (!types.includes('CREEM_API_KEY')) {
  types = types.replace(
    /export interface Env \{([\s\S]*?)\n\}/,
    (m, inner) =>
      `export interface Env {${inner}\n  CREEM_API_KEY?: string;\n  CREEM_TEST_API_KEY?: string;\n  CREEM_WEBHOOK_SECRET?: string;\n  GITHUB_OAUTH_CLIENT_ID?: string;\n  GITHUB_OAUTH_CLIENT_SECRET?: string;\n  GITHUB_ALLOWED_USERS?: string;\n  OAUTH_SIGNING_SECRET?: string;\n}`
  );
  fs.writeFileSync('src/types.ts', types);
}

// 2. Patch src/tools/index.ts
let toolsIdx = fs.readFileSync('src/tools/index.ts', 'utf8');
if (!toolsIdx.includes('creemTools')) {
  toolsIdx = toolsIdx.replace(
    'import { gumroadTools } from "./gumroad";',
    'import { gumroadTools } from "./gumroad";\nimport { creemTools } from "./creem";'
  );
  toolsIdx = toolsIdx.replace(
    '...gumroadTools,',
    '...gumroadTools,\n  ...creemTools,'
  );
  fs.writeFileSync('src/tools/index.ts', toolsIdx);
}

// 3. Patch src/auth.ts to accept stateless OAuth 2.1 tokens as owner
let auth = fs.readFileSync('src/auth.ts', 'utf8');
if (!auth.includes('verifyOAuthAccessToken')) {
  auth = 'import { verifyOAuthAccessToken } from "./oauth";\n' + auth;
  auth = auth.replace(
    '// 2. Check Master Admin Secret (AUTH_TOKEN / LOKHA_API_KEY)',
    `// 1b. Check OAuth 2.1 Bearer Token (lokha_oauth_...)
  if (tokenCandidate && tokenCandidate.startsWith("lokha_oauth_")) {
    const oauthCheck = await verifyOAuthAccessToken(tokenCandidate, env);
    if (oauthCheck.valid) {
      return createProfileObject({
        email: "jithinuthram@gmail.com",
        username: oauthCheck.sub || "taralokha",
        name: oauthCheck.sub || "Owner",
        role: "owner",
        isPaid: true,
        isAgent: false,
        memberKey: tokenCandidate,
        publishedTodayCount: 0,
      });
    }
  }

  // 2. Check Master Admin Secret (AUTH_TOKEN / LOKHA_API_KEY)`
  );
  fs.writeFileSync('src/auth.ts', auth);
}

// 4. Patch src/index.ts to handle OAuth 2.1 discovery & endpoints
let idx = fs.readFileSync('src/index.ts', 'utf8');
if (!idx.includes('handleOAuthRoutes')) {
  idx = 'import { handleOAuthRoutes } from "./oauth";\n' + idx;
  idx = idx.replace(
    'if (url.pathname === "/webhook/gumroad") {',
    'const oauthResp = await handleOAuthRoutes(request, env);\n    if (oauthResp) return oauthResp;\n\n    if (url.pathname === "/webhook/gumroad") {'
  );
  fs.writeFileSync('src/index.ts', idx);
}

console.log('Successfully wired Creem MCP tools and OAuth 2.1 routes.');
