// Fails if any shipped (production) dependency uses a copyleft license (Edital: no GPL/AGPL/LGPL).
// Prints the list of third-party components and licenses for the README.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
const copyleft = /\b(A?GPL|LGPL|EUPL|MPL|CDDL|EPL|OSL|SSPL)\b/i;

const rows = [];
let bad = 0;
for (const [path, meta] of Object.entries(lock.packages)) {
  if (!path || meta.dev) continue;
  const name = path.replace(/^.*node_modules\//, '');
  let license = meta.license;
  if (!license && existsSync(join(root, path, 'package.json'))) {
    license = JSON.parse(readFileSync(join(root, path, 'package.json'), 'utf8')).license;
  }
  license ??= 'DESCONHECIDA';
  if (copyleft.test(license) || license === 'DESCONHECIDA') bad++;
  rows.push(`${name}@${meta.version}  ${license}`);
}
console.log(rows.sort().join('\n'));
if (bad) {
  console.error(`\n${bad} dependência(s) com licença copyleft ou desconhecida.`);
  process.exit(1);
}
console.log(`\n${rows.length} dependências de produção, nenhuma copyleft.`);
