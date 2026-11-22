// Generates docs/ROLE-PERMISSION-REPORT.md from the canonical permission catalogue and the browser
// route table (the same sources the server and the menu use). Run: npx tsx scripts/role-report.ts
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  PERMISSIONS,
  ROLE_CODES,
  ROLE_NAMES,
  ROLE_PERMISSIONS,
} from '../packages/contracts/src/index';
import { ROUTES } from '../apps/web/src/routes';

const lines: string[] = [
  '# Role and permission report',
  '',
  `Generated from \`packages/contracts\` (${String(ROLE_CODES.length)} roles, ${String(PERMISSIONS.length)} permissions) and the browser route table. The server`,
  'enforces every permission on every request; the menu only mirrors it. Evidence: the 11-role ×',
  'endpoint matrix and cross-user tests in `apps/api/test/db/`, and the browser role test.',
  '',
  '## Screens available to each role',
  '',
];
for (const role of ROLE_CODES) {
  const held = new Set<string>(ROLE_PERMISSIONS[role]);
  const screens = ROUTES.filter(
    (r) => r.nav && (r.any.length === 0 || r.any.some((p) => held.has(p))),
  ).map((r) => `${r.nav?.section ?? ''} › ${r.nav?.label ?? ''}`);
  lines.push(
    `### ${ROLE_NAMES[role]} (\`${role}\`) — ${String(held.size)} permissions`,
    '',
    screens.map((s) => `- ${s}`).join('\n'),
    '',
  );
}
lines.push(
  '## Permission matrix',
  '',
  `| Permission | ${ROLE_CODES.join(' | ')} |`,
  `|---|${ROLE_CODES.map(() => '---').join('|')}|`,
);
for (const p of PERMISSIONS)
  lines.push(
    `| \`${p}\` | ${ROLE_CODES.map((r) => (ROLE_PERMISSIONS[r].includes(p) ? '✓' : '')).join(' | ')} |`,
  );
lines.push(
  '',
  '## Permissions without a screen in this release',
  '',
  '`meeting:create` (no video infrastructure), `break_glass:use` / `break_glass:review`, `day_close:run`, `dispense:return`. Shown as "planned" on the dashboard.',
  '',
);
writeFileSync(
  fileURLToPath(new URL('../docs/ROLE-PERMISSION-REPORT.md', import.meta.url)),
  lines.join('\n'),
);
console.log('docs/ROLE-PERMISSION-REPORT.md written');
