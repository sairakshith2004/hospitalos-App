import {
  PERMISSIONS,
  ROLE_CODES,
  ROLE_NAMES,
  ROLE_PERMISSIONS,
  type Permission,
} from '@hospitalos/contracts';

import { Card, Notice, PageHeader } from '../../ui/core';

/**
 * The canonical role → permission matrix (11 roles × 88 permissions). It is defined once in the
 * shared contracts and enforced by the server; it is deliberately not editable at run time.
 */
export default function Roles() {
  const groups = new Map<string, Permission[]>();
  for (const p of PERMISSIONS) {
    const [area = p] = p.split(':');
    groups.set(area, [...(groups.get(area) ?? []), p]);
  }
  return (
    <>
      <PageHeader
        title="Roles and permissions"
        subtitle={`${String(ROLE_CODES.length)} roles · ${String(PERMISSIONS.length)} permissions`}
      />
      <Notice>
        Roles are fixed by the HospitalOS permission model and enforced by the server on every
        request. Give people access by assigning roles on the Staff accounts page.
      </Notice>
      <Card>
        <div className="table-wrap">
          <table className="table matrix">
            <thead>
              <tr>
                <th scope="col">Permission</th>
                {ROLE_CODES.map((r) => (
                  <th key={r} scope="col" title={ROLE_NAMES[r]}>
                    {r}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...groups.entries()].flatMap(([area, perms]) => [
                <tr key={`h-${area}`}>
                  <th
                    scope="rowgroup"
                    colSpan={ROLE_CODES.length + 1}
                    style={{ textAlign: 'left' }}
                  >
                    {area.replace(/_/g, ' ')}
                  </th>
                </tr>,
                ...perms.map((p) => (
                  <tr key={p}>
                    <td className="mono">{p}</td>
                    {ROLE_CODES.map((r) => (
                      <td key={r}>
                        {ROLE_PERMISSIONS[r].includes(p) ? (
                          <span className="check" aria-label="granted">
                            ✓
                          </span>
                        ) : (
                          <span className="sr-only">not granted</span>
                        )}
                      </td>
                    ))}
                  </tr>
                )),
              ])}
            </tbody>
          </table>
        </div>
        <p className="muted">{ROLE_CODES.map((r) => `${r} = ${ROLE_NAMES[r]}`).join(' · ')}</p>
      </Card>
    </>
  );
}
