import fs from 'node:fs';

const file = 'src/auth.ts';
let src = fs.readFileSync(file, 'utf8');
const updated = src.replace(
  'memberKey: tokenCandidate,',
  'memberKey: env.LOKHA_API_KEY || tokenCandidate,'
);
if (updated !== src) {
  fs.writeFileSync(file, updated);
  console.log('Fixed OAuth owner memberKey to use env.LOKHA_API_KEY for upstream lokha.today API calls.');
} else {
  console.log('No change needed in src/auth.ts.');
}
