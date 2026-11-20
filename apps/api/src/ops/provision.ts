import pg from 'pg';

/**
 * Creates (or re-verifies) one HospitalOS database and the two least-privilege roles, connected as
 * the cluster superuser. Same rules as docker/postgres/init/01-roles-and-databases.sql:
 *
 * - nothing exists yet: create hos_owner, hos_app and the database, then apply privileges;
 * - everything exists: change nothing except re-applying the same privileges;
 * - only part exists, or a reference-named (hms_*) database is present: stop, change nothing.
 *
 * Passwords are sent as bound values inside a DO block built with format(), never interpolated
 * into SQL text by JavaScript, and never logged. Existing role passwords are never changed.
 */
export type ProvisionInput = Readonly<{
  superuserUrl: string;
  database: string;
  ownerPassword: string;
  appPassword: string;
}>;

export type ProvisionResult = 'created' | 'verified';

const DATABASE = /^hospitalos_(demo|prod|dev|test)$/;

export class ProvisionError extends Error {
  override name = 'ProvisionError';
}

async function withClient<T>(url: string, work: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

function databaseUrl(superuserUrl: string, database: string): string {
  const url = new URL(superuserUrl);
  url.pathname = `/${database}`;
  return url.toString();
}

/**
 * Role creation passes the passwords as transaction-local settings (`set_config` with bound
 * parameters), and PostgreSQL's own format(%L) quotes them inside the DO block.
 */
export async function provision(input: ProvisionInput): Promise<ProvisionResult> {
  if (!DATABASE.test(input.database)) {
    throw new ProvisionError(`refusing to provision ${input.database}: not a hospitalos_* name`);
  }
  return withClient(input.superuserUrl, async (c) => {
    const { rows } = await c.query<{ roles: number; dbs: number; reference: number }>(
      `select
         (select count(*)::int from pg_roles where rolname in ('hos_owner','hos_app')) as roles,
         (select count(*)::int from pg_database where datname = $1) as dbs,
         (select count(*)::int from pg_database where datname like 'hms\\_%') as reference`,
      [input.database],
    );
    const s = rows[0];
    if (!s) throw new ProvisionError('could not read the cluster state');
    if (s.reference > 0) {
      throw new ProvisionError(
        'a reference-named (hms_*) database exists in this cluster; nothing was changed',
      );
    }
    const fresh = s.roles === 0 && s.dbs === 0;
    const complete = s.roles === 2 && s.dbs === 1;
    // A second database for the same roles (demo and prod on one machine) is allowed.
    const newDatabase = s.roles === 2 && s.dbs === 0;
    if (!fresh && !complete && !newDatabase) {
      throw new ProvisionError(
        'partial initialization found (some HospitalOS roles or databases exist and others do not); nothing was changed',
      );
    }

    if (fresh) {
      await c.query('begin');
      try {
        await c.query(
          `select set_config('hos.owner_pw', $1, true), set_config('hos.app_pw', $2, true)`,
          [input.ownerPassword, input.appPassword],
        );
        await c.query(
          `do $$ begin
             execute format('create role hos_owner login password %L nosuperuser nocreatedb nocreaterole noreplication nobypassrls', current_setting('hos.owner_pw'));
             execute format('create role hos_app login password %L nosuperuser nocreatedb nocreaterole noreplication nobypassrls noinherit', current_setting('hos.app_pw'));
           end $$`,
        );
        await c.query('commit');
      } catch (error) {
        await c.query('rollback');
        throw error;
      }
    }
    if (fresh || newDatabase) {
      // CREATE DATABASE cannot run inside a transaction; the name is validated above.
      await c.query(
        `create database ${input.database} owner hos_owner encoding 'UTF8' template template0`,
      );
    }

    // Verify identities before granting anything.
    const bad = await c.query<{ elevated: number; foreign: number }>(
      `select
         (select count(*)::int from pg_roles where rolname in ('hos_owner','hos_app')
            and (rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls)) as elevated,
         (select count(*)::int from pg_database d join pg_roles r on r.oid = d.datdba
           where d.datname = $1 and r.rolname <> 'hos_owner') as foreign`,
      [input.database],
    );
    if ((bad.rows[0]?.elevated ?? 1) > 0) {
      throw new ProvisionError(
        'hos_owner or hos_app has elevated attributes; refusing to continue',
      );
    }
    if ((bad.rows[0]?.foreign ?? 1) > 0) {
      throw new ProvisionError(`${input.database} is not owned by hos_owner; refusing to continue`);
    }

    await c.query('revoke connect on database postgres from public');
    await c.query(`revoke all on database ${input.database} from public`);
    await c.query(`grant connect on database ${input.database} to hos_app`);

    await withClient(databaseUrl(input.superuserUrl, input.database), async (d) => {
      await d.query('alter schema public owner to hos_owner');
      await d.query('revoke all on schema public from public');
      await d.query('grant usage on schema public to hos_app');
      await d.query(
        'alter default privileges for role hos_owner in schema public grant select, insert, update on tables to hos_app',
      );
      await d.query(
        'alter default privileges for role hos_owner in schema public grant usage, select on sequences to hos_app',
      );
    });
    return fresh || newDatabase ? 'created' : 'verified';
  });
}
