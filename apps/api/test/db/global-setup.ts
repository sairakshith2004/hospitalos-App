import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createPool } from '../../src/db/client';
import { createDatabase } from '../../src/db/sql';
import { seedCatalogue } from '../../src/seed/catalogue';
import { seedAccessModel, seedBaseDepartments } from '../../src/seed/reference';

/**
 * Runs once before the database tests: seeds the reference access model into hospitalos_test
 * (idempotent), as `npm run db:seed:test` would. Migrations are applied beforehand by
 * `npm run db:migrate:test`.
 */
export default async function setup(): Promise<void> {
  const envFile = fileURLToPath(new URL('../../../../.env', import.meta.url));
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const url = process.env.TEST_MIGRATION_DATABASE_URL;
  if (!url || !new URL(url).pathname.endsWith('/hospitalos_test')) {
    throw new Error('TEST_MIGRATION_DATABASE_URL must point at hospitalos_test');
  }
  const pool = createPool(url, 1);
  try {
    const db = createDatabase(pool);
    await seedAccessModel(db);
    await seedBaseDepartments(db);
    await seedCatalogue(db, 'test');
    // Repeated runs consume the synthetic stock in hospitalos_test. Top each seeded batch back up
    // to its opening quantity through a ledgered receipt (movements stay append-only), so tests do
    // not depend on how many times they have run before.
    await pool.query(`
      with low as (
        select b.id, m.qty - b.qty_on_hand as topup, m.qty as opening
        from stock_batches b
        join stock_movements m on m.batch_id = b.id and m.ref_type = 'seed' and m.kind = 'receipt'
        where b.qty_on_hand < m.qty
        for update of b
      ), restocked as (
        update stock_batches b set qty_on_hand = low.opening from low where b.id = low.id
        returning b.id
      )
      insert into stock_movements (batch_id, kind, qty, balance_after, reason, ref_type, actor_label)
      select low.id, 'receipt', low.topup, low.opening, 'Synthetic test restock', 'test-restock', 'test:global-setup'
      from low join restocked r on r.id = low.id`);
  } finally {
    await pool.end();
  }
}
