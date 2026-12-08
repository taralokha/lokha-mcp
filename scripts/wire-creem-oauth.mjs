import fs from 'node:fs';

let idx = fs.readFileSync('src/index.ts', 'utf8');
idx = idx.replace(
  `if (url.pathname === "/oauth/mcp") {
      const rewrittenUrl = new URL(request.url);
      rewrittenUrl.pathname = "/mcp";
      request = new Request(rewrittenUrl.toString(), request);
    }`,
  `if (url.pathname === "/oauth/mcp") {
      url.pathname = "/mcp";
      request = new Request(url.toString(), request);
    }`
);
fs.writeFileSync('src/index.ts', idx);
console.log('Fixed url.pathname mutation for /oauth/mcp -> /mcp.');
