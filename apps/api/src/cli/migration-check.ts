import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import { createPool } from '../db/client';
import { verifyDatabaseIdentity } from '../db/guards';
import { createDatabase } from '../db/sql';
import { checkPatients, mappingSchema, renderReports } from '../migration/check';

import { fail } from './owner-db';

/**
 * `hosctl migration-check <patients.csv> <mapping.json>`: validates a patient export without
 * importing anything. Connects as the read-mostly application role and only runs SELECTs.
 * Usage (direct): migration-check.js <csv> <mapping.json> <output folder>
 */
try {
  const [csvPath, mappingPath, outDir] = process.argv.slice(2);
  if (!csvPath || !mappingPath || !outDir)
    throw new Error('usage: migration-check <patients.csv> <mapping.json> <output folder>');
  const mapping = mappingSchema.parse(JSON.parse(readFileSync(mappingPath, 'utf8')));
  const url = process.env.DATABASE_URL ?? '';
  const pool = createPool(url, 2);
  try {
    await verifyDatabaseIdentity(pool, {
      expectedUser: 'hos_app',
      allowedDatabases: (process.env.DATABASE_ALLOWED_NAMES ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    });
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const rec = await checkPatients(
      createDatabase(pool),
      readFileSync(csvPath, 'utf8'),
      mapping,
      today,
    );
    const { csv, summary } = renderReports(rec, basename(csvPath), new Date().toISOString());
    mkdirSync(outDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(outDir, 'reconciliation.md'), summary, { mode: 0o600 });
    writeFileSync(join(outDir, 'rows.csv'), csv, { mode: 0o600 });
    process.stdout.write(
      `Checked ${String(rec.sourceRows)} rows: ${String(rec.ready)} ready, ${String(rec.needsReview)} need review, ${String(rec.rejected)} rejected.\n` +
        `Nothing was imported. Reports: ${outDir}\n`,
    );
    if (rec.missingColumns.length > 0)
      process.stdout.write(`Missing columns: ${rec.missingColumns.join(', ')}\n`);
  } finally {
    await pool.end();
  }
} catch (error) {
  fail(error);
}
