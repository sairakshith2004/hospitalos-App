import {
  departmentListSchema,
  ROLE_CODES,
  ROLE_NAMES,
  staffListSchema,
  staffSummarySchema,
  type RoleCode,
  type StaffSummary,
} from '@hospitalos/contracts';
import { useMemo, useState, type SyntheticEvent } from 'react';

import { api, ApiError, messageOf } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useApi } from '../../lib/useApi';
import { usePermissions, useUser } from '../../session/session';
import {
  Badge,
  Button,
  Card,
  ErrorBanner,
  Notice,
  PageHeader,
  SelectInput,
  Spinner,
  StatusBadge,
  TextInput,
  Toolbar,
} from '../../ui/core';
import { ConfirmDialog, Modal } from '../../ui/dialog';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

/** Staff accounts: create (temporary password), roles, activation. Every change is audited. */
export default function Staff() {
  const { can } = usePermissions();
  const me = useUser();
  const toast = useToast();
  const list = useApi((signal) => api('/admin/staff', staffListSchema, { signal }), []);
  const [filter, setFilter] = useState('');
  const [creating, setCreating] = useState(false);
  const [roles, setRoles] = useState<StaffSummary | null>(null);
  const [status, setStatus] = useState<StaffSummary | null>(null);
  const rows = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return (list.data?.items ?? []).filter(
      (s) =>
        !f ||
        `${s.fullName} ${s.username} ${s.employeeNo} ${s.departmentCode}`.toLowerCase().includes(f),
    );
  }, [list.data, filter]);

  return (
    <>
      <PageHeader
        title="Staff accounts"
        subtitle="Accounts, roles and access. Changes take effect at the user's next request."
        actions={
          can('user:create') ? (
            <Button
              variant="primary"
              onClick={() => {
                setCreating(true);
              }}
            >
              New staff account
            </Button>
          ) : undefined
        }
      />
      <Card>
        <Toolbar>
          <TextInput
            label="Filter"
            placeholder="Name, username, employee no. or department"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
            }}
          />
        </Toolbar>
        {list.state === 'error' ? (
          <ErrorBanner message={list.error} onRetry={list.reload} />
        ) : list.data === undefined ? (
          <Spinner />
        ) : (
          <DataTable
            rows={rows}
            rowKey={(s) => s.id}
            empty="No staff accounts match."
            columns={[
              {
                key: 'name',
                header: 'Name',
                render: (s) => (
                  <>
                    {s.fullName}
                    {s.id === me.id ? (
                      <>
                        {' '}
                        <Badge tone="info">You</Badge>
                      </>
                    ) : null}
                  </>
                ),
                sortValue: (s) => s.fullName,
              },
              {
                key: 'user',
                header: 'Username',
                render: (s) => <span className="mono">{s.username}</span>,
              },
              { key: 'emp', header: 'Employee no.', render: (s) => s.employeeNo },
              {
                key: 'dept',
                header: 'Department',
                render: (s) => s.departmentCode,
                sortValue: (s) => s.departmentCode,
              },
              { key: 'des', header: 'Designation', render: (s) => s.designation },
              {
                key: 'roles',
                header: 'Roles',
                render: (s) =>
                  s.roles.length ? (
                    s.roles.map((r) => ROLE_NAMES[r]).join(', ')
                  ) : (
                    <span className="muted">No role</span>
                  ),
              },
              {
                key: 'status',
                header: 'Status',
                render: (s) => (
                  <>
                    {<StatusBadge status={s.status} />}
                    {s.mustChangePassword ? (
                      <>
                        {' '}
                        <Badge tone="warning">Temporary password</Badge>
                      </>
                    ) : null}
                  </>
                ),
              },
              {
                key: 'created',
                header: 'Created',
                render: (s) => formatDate(s.createdAt),
                sortValue: (s) => s.createdAt,
              },
              {
                key: 'act',
                header: 'Actions',
                render: (s) => (
                  <div className="row-actions">
                    {can('user_role:assign') ? (
                      <Button
                        onClick={() => {
                          setRoles(s);
                        }}
                      >
                        Roles
                      </Button>
                    ) : null}
                    {can('user:manage') && s.id !== me.id ? (
                      <Button
                        variant="ghost"
                        onClick={() => {
                          setStatus(s);
                        }}
                      >
                        {s.status === 'active' ? 'Disable' : 'Enable'}
                      </Button>
                    ) : null}
                  </div>
                ),
              },
            ]}
          />
        )}
      </Card>
      <CreateStaff
        open={creating}
        onClose={() => {
          setCreating(false);
        }}
        onCreated={(s) => {
          toast.success(
            `Account ${s.username} created. Give the temporary password to ${s.fullName} in person.`,
          );
          list.reload();
        }}
      />
      <RolesDialog
        staff={roles}
        onClose={() => {
          setRoles(null);
        }}
        onChanged={(s) => {
          setRoles(s);
          list.reload();
        }}
      />
      <ConfirmDialog
        open={status !== null}
        title={status?.status === 'active' ? 'Disable account' : 'Enable account'}
        message={
          status
            ? `${status.fullName} (${status.username}). ${status.status === 'active' ? 'They are signed out everywhere immediately.' : 'They can sign in again.'}`
            : ''
        }
        confirmLabel={status?.status === 'active' ? 'Disable' : 'Enable'}
        danger={status?.status === 'active'}
        requireReason
        onConfirm={async (reason) => {
          if (!status) return;
          await api(`/admin/users/${status.id}/status`, staffSummarySchema, {
            method: 'POST',
            body: { status: status.status === 'active' ? 'disabled' : 'active', reason },
          });
          toast.success('Account updated.');
          list.reload();
        }}
        onClose={() => {
          setStatus(null);
        }}
      />
    </>
  );
}

function CreateStaff({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (s: StaffSummary) => void;
}) {
  const departments = useApi(
    (signal) => api('/departments', departmentListSchema, { signal }),
    [],
    open,
  );
  const empty = {
    fullName: '',
    employeeNo: '',
    departmentCode: '',
    designation: '',
    username: '',
    email: '',
    temporaryPassword: '',
  };
  const [v, setV] = useState(empty);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof empty) => (e: { target: { value: string } }) => {
    setV({ ...v, [k]: e.target.value });
  };
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setErrors({});
    try {
      const { email, ...rest } = v;
      const s = await api('/admin/staff', staffSummarySchema, {
        method: 'POST',
        body: { ...rest, ...(email.trim() ? { email: email.trim() } : {}) },
      });
      setV(empty);
      onCreated(s);
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        const fe: Record<string, string> = {};
        for (const f of err.fields) fe[f.path] = f.message;
        setErrors(fe);
      }
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} title="New staff account" onClose={onClose} wide>
      <form onSubmit={(e) => void submit(e)} className="stack">
        <div className="form-grid">
          <TextInput
            label="Full name"
            required
            value={v.fullName}
            onChange={set('fullName')}
            error={errors.fullName}
          />
          <TextInput
            label="Employee number"
            required
            value={v.employeeNo}
            onChange={set('employeeNo')}
            error={errors.employeeNo}
            hint="Capital letters, digits or dashes"
          />
          <SelectInput
            label="Department"
            required
            placeholder="Select…"
            value={v.departmentCode}
            onChange={set('departmentCode')}
            error={errors.departmentCode}
            options={(departments.data?.items ?? []).map((d) => ({ value: d.code, label: d.name }))}
          />
          <TextInput
            label="Designation"
            required
            value={v.designation}
            onChange={set('designation')}
            error={errors.designation}
          />
          <TextInput
            label="Username"
            required
            autoComplete="off"
            value={v.username}
            onChange={set('username')}
            error={errors.username}
          />
          <TextInput
            label="Email (optional)"
            type="email"
            value={v.email}
            onChange={set('email')}
            error={errors.email}
          />
          <TextInput
            label="Temporary password"
            type="password"
            autoComplete="new-password"
            required
            minLength={12}
            value={v.temporaryPassword}
            onChange={set('temporaryPassword')}
            error={errors.temporaryPassword}
            hint="At least 12 characters. They must change it at first sign-in."
          />
        </div>
        <Notice>
          Roles are granted after the account exists (Roles button), so each grant is recorded with
          its reason.
        </Notice>
        {error ? <ErrorBanner message={error} /> : null}
        <div className="modal-footer">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Create account
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function RolesDialog({
  staff,
  onClose,
  onChanged,
}: {
  staff: StaffSummary | null;
  onClose: () => void;
  onChanged: (s: StaffSummary) => void;
}) {
  const [role, setRole] = useState<RoleCode | ''>('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = async (kind: 'grant' | 'revoke', code: RoleCode) => {
    if (!staff) return;
    if (reason.trim().length < 3) {
      setError('Give a reason (at least 3 characters) before changing roles.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const s = await api(`/admin/users/${staff.id}/roles/${kind}`, staffSummarySchema, {
        method: 'POST',
        body: { role: code, reason: reason.trim() },
      });
      setRole('');
      onChanged(s);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={staff !== null} title={`Roles — ${staff?.fullName ?? ''}`} onClose={onClose}>
      {staff ? (
        <div className="stack">
          <TextInput
            label="Reason for the change (kept in the audit trail)"
            required
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
            }}
          />
          <ul className="plain-list">
            {staff.roles.length === 0 ? (
              <li className="muted">No roles.</li>
            ) : (
              staff.roles.map((r) => (
                <li key={r} className="row-between">
                  {ROLE_NAMES[r]}{' '}
                  <Button variant="ghost" busy={busy} onClick={() => void change('revoke', r)}>
                    Revoke
                  </Button>
                </li>
              ))
            )}
          </ul>
          <div className="toolbar">
            <SelectInput
              label="Grant role"
              placeholder="Select a role…"
              value={role}
              onChange={(e) => {
                const c = ROLE_CODES.find((x) => x === e.target.value);
                setRole(c ?? '');
              }}
              options={ROLE_CODES.filter((r) => !staff.roles.includes(r)).map((r) => ({
                value: r,
                label: ROLE_NAMES[r],
              }))}
            />
            <Button
              variant="primary"
              busy={busy}
              disabled={role === ''}
              onClick={() => {
                if (role !== '') void change('grant', role);
              }}
            >
              Grant
            </Button>
          </div>
          {error ? <ErrorBanner message={error} /> : null}
        </div>
      ) : null}
    </Modal>
  );
}
