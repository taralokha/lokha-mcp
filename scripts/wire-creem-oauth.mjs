import fs from 'node:fs';

// Ensure /oauth/mcp rewrites cleanly into /mcp after passing OAuth verification in handleOAuthRoutes
let idx = fs.readFileSync('src/index.ts', 'utf8');
if (!idx.includes('url.pathname === "/oauth/mcp"')) {
  idx = idx.replace(
    'if (oauthResp) return oauthResp;',
    `if (oauthResp) return oauthResp;
    if (url.pathname === "/oauth/mcp") {
      const rewrittenUrl = new URL(request.url);
      rewrittenUrl.pathname = "/mcp";
      request = new Request(rewrittenUrl.toString(), request);
    }`
  );
  fs.writeFileSync('src/index.ts', idx);
}
console.log('Wired /oauth/mcp rewrite cleanly.');
