import { sql, type SQL } from 'drizzle-orm';

import { run, type Executor } from '../../db/sql';
import { AppError } from '../../lib/errors';

/** Display name of a user id column (employees.full_name), for lists and audit-friendly output. */
export function staffName(userIdColumn: SQL): SQL {
  return sql`(select e.full_name from users u join employees e on e.id = u.employee_id where u.id = ${userIdColumn})`;
}

export const invalidState = (message: string) => new AppError(422, 'INVALID_STATE', message);
export const forbidden = (message = 'You do not have access to this.') =>
  new AppError(403, 'FORBIDDEN', message);
export const conflict = (message: string) => new AppError(409, 'CONFLICT', message);
export const unprocessable = (message: string) => new AppError(422, 'UNPROCESSABLE', message);

/** Separation of duties: the person deciding is never the person who asked. */
export function assertDifferentPerson(requestedBy: string, actorId: string, what: string): void {
  if (requestedBy === actorId) {
    throw forbidden(`A different person must decide on ${what} you requested.`);
  }
}

/** One in-app notification for a user (never contains clinical details beyond a short title). */
export async function notify(
  tx: Executor,
  userId: string,
  kind: string,
  title: string,
  link: string | null = null,
): Promise<void> {
  await run(
    tx,
    sql`insert into notifications (user_id, kind, title, link) values (${userId}, ${kind}, ${title.slice(0, 200)}, ${link})`,
  );
}

/** Notifies every active user holding a permission (e.g. approvers), except one user. */
export async function notifyHolders(
  tx: Executor,
  permission: string,
  kind: string,
  title: string,
  link: string | null,
  exceptUserId: string,
): Promise<void> {
  await run(
    tx,
    sql`insert into notifications (user_id, kind, title, link)
        select distinct u.id, ${kind}, ${title.slice(0, 200)}, ${link}
          from users u
          join user_roles ur on ur.user_id = u.id
          join role_permissions rp on rp.role_id = ur.role_id
          join permissions p on p.id = rp.permission_id
         where p.code = ${permission} and u.status = 'active' and u.id <> ${exceptUserId}`,
  );
}
