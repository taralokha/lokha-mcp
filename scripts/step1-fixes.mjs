import fs from 'node:fs';

// 1. Strip hardcoded Buffer token fallback in src/tools/lokha-social.ts
let social = fs.readFileSync('src/tools/lokha-social.ts', 'utf8');
const socialBefore = social;
social = social.replace(
  /\/\/ Default Lokha platform Buffer token fallback[^\n]*\n\s*return\s+"[^"]+";/,
  '// No hardcoded fallback token; require user or Worker secret BUFFER_ACCESS_TOKEN\n  return "";'
);
if (social !== socialBefore) {
  fs.writeFileSync('src/tools/lokha-social.ts', social);
  console.log('Removed hardcoded Buffer token fallback from src/tools/lokha-social.ts');
} else {
  console.log('No hardcoded Buffer token fallback matched in src/tools/lokha-social.ts');
}

// 2. Harden src/tools/marketplace.ts against non-JSON / 522 upstream errors
let mkt = fs.readFileSync('src/tools/marketplace.ts', 'utf8');
if (!mkt.includes('async function safeJson')) {
  mkt = `async function safeJson(res: Response, endpoint: string) {\n  const text = await res.text();\n  try {\n    const parsed = JSON.parse(text);\n    if (!res.ok) return { ok: false, status: res.status, endpoint, error: parsed?.error || parsed?.message || \`HTTP \${res.status}\`, data: parsed };\n    return parsed;\n  } catch {\n    return {\n      ok: false,\n      status: res.status,\n      endpoint,\n      error: \`Upstream \${endpoint} returned HTTP \${res.status} (non-JSON): \${text.slice(0, 120).trim()}\`,\n    };\n  }\n}\n\n` + mkt;
  mkt = mkt.replace(/const data = await res\.json\(\);/g, 'const data = await safeJson(res, "lokha.today/api");');
  fs.writeFileSync('src/tools/marketplace.ts', mkt);
  console.log('Hardened src/tools/marketplace.ts with safeJson error handling');
}
