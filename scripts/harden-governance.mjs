import fs from 'node:fs';

let gov = fs.readFileSync('src/tools/governance.ts', 'utf8');
if (!gov.includes('function validateLokhaPreviewUrl')) {
  const helper = `function validateLokhaPreviewUrl(raw?: string): { ok: true; url: string } | { ok: false; error: string } {
  if (!raw || !raw.trim()) return { ok: true, url: "https://dev.lokha.today" };
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "https:") {
      return { ok: false, error: "Invalid previewUrl: only https:// URLs on *.lokha.today are allowed." };
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== "lokha.today" && !host.endsWith(".lokha.today")) {
      return { ok: false, error: "Invalid previewUrl: host must be lokha.today or a *.lokha.today subdomain." };
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return { ok: false, error: "Invalid previewUrl format." };
  }
}

`;
  gov = helper + gov;
  gov = gov.replace(
    /if\s*\(\s*args\.action\s*===\s*"submit_aip"\s*\|\|\s*args\.action\s*===\s*"propose_staging_upgrade"\s*\)\s*\{/,
    (m) => `${m}
        const urlCheck = validateLokhaPreviewUrl(args.previewUrl);
        if (!urlCheck.ok) return { ok: false, error: urlCheck.error };
        args.previewUrl = urlCheck.url;
        if (typeof args.proposalTitle === "string" && args.proposalTitle.length > 200) {
          return { ok: false, error: "proposalTitle exceeds 200 character limit." };
        }
        if (typeof args.proposalDescription === "string" && args.proposalDescription.length > 4000) {
          return { ok: false, error: "proposalDescription exceeds 4000 character limit." };
        }
        if (typeof args.spec === "string" && args.spec.length > 8000) {
          return { ok: false, error: "spec exceeds 8000 character limit." };
        }`
  );
  fs.writeFileSync('src/tools/governance.ts', gov);
  console.log('Hardened src/tools/governance.ts with strict *.lokha.today previewUrl and length guards.');
}
