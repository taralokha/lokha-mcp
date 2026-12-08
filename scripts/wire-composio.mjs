import fs from 'node:fs';

// 1. Add COMPOSIO_API_KEY to src/types.ts
let types = fs.readFileSync('src/types.ts', 'utf8');
if (!types.includes('COMPOSIO_API_KEY')) {
  types = types.replace(
    'CREEM_API_KEY?: string;',
    'CREEM_API_KEY?: string;\n  COMPOSIO_API_KEY?: string;'
  );
  fs.writeFileSync('src/types.ts', types);
}

// 2. Register composioTools in src/tools/index.ts
let idx = fs.readFileSync('src/tools/index.ts', 'utf8');
if (!idx.includes('composioTools')) {
  idx = idx.replace(
    'import { creemTools } from "./creem";',
    'import { creemTools } from "./creem";\nimport { composioTools } from "./composio";'
  );
  idx = idx.replace(
    '...creemTools,',
    '...creemTools,\n  ...composioTools,'
  );
  fs.writeFileSync('src/tools/index.ts', idx);
}
console.log('Wired composioTools into src/types.ts and src/tools/index.ts.');
