import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);
const secretPatterns = [
  ['Cloudflare API token', /\b(?:cfut_|v1\.0-)[A-Za-z0-9_-]{24,}\b/],
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
];
const findings = [];
for (const file of files) {
  if (/\.(?:png|jpe?g|gif|webp|ico|woff2?|zip)$/i.test(file)) continue;
  let content;
  try { content = readFileSync(file, 'utf8'); } catch { continue; }
  for (const [label, pattern] of secretPatterns) if (pattern.test(content)) findings.push(`${file}: possible ${label}`);
}
if (findings.length) {
  console.error(`Secret scan failed:\n${findings.join('\n')}`);
  process.exit(1);
}
console.log(`Secret scan passed (${files.length} tracked files checked).`);
