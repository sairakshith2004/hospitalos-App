import { adminDepartmentListSchema } from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';

import { api, messageOf } from '../../lib/api';
import { useApi } from '../../lib/useApi';
import { usePermissions } from '../../session/session';
import {
  Button,
  Card,
  Checkbox,
  ErrorBanner,
  PageHeader,
  Spinner,
  StatusBadge,
  TextInput,
} from '../../ui/core';
import { ConfirmDialog } from '../../ui/dialog';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

export default function Departments() {
  const { can } = usePermissions();
  const toast = useToast();
  const list = useApi(
    (s) => api('/admin/departments', adminDepartmentListSchema, { signal: s }),
    [],
  );
  const [v, setV] = useState({ code: '', name: '', isClinical: true });
  const [error, setError] = useState<string | null>(null);
  const [toggle, setToggle] = useState<{ id: string; name: string; active: boolean } | null>(null);
  const create = async (e: SyntheticEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/admin/departments', adminDepartmentListSchema, {
        method: 'POST',
        body: { code: v.code.trim(), name: v.name.trim(), isClinical: v.isClinical },
      });
      setV({ code: '', name: '', isClinical: true });
      toast.success('Department created.');
      list.reload();
    } catch (err) {
      setError(messageOf(err));
    }
  };
  return (
    <>
      <PageHeader title="Departments" />
      <div className="grid-2">
        <Card>
          {list.state === 'error' ? (
            <ErrorBanner message={list.error} />
          ) : list.data === undefined ? (
            <Spinner />
          ) : (
            <DataTable
              rows={list.data.items}
              rowKey={(d) => d.id}
              columns={[
                { key: 'c', header: 'Code', render: (d) => <span className="mono">{d.code}</span> },
                { key: 'n', header: 'Name', render: (d) => d.name, sortValue: (d) => d.name },
                {
                  key: 'k',
                  header: 'Kind',
                  render: (d) => (d.isClinical ? 'Clinical' : 'Support'),
                },
                { key: 's', header: 'Staff', align: 'right', render: (d) => d.staff },
                {
                  key: 'a',
                  header: 'Status',
                  render: (d) => <StatusBadge status={d.active ? 'active' : 'disabled'} />,
                },
                ...(can('department:manage')
                  ? [
                      {
                        key: 'x',
                        header: '',
                        render: (d: { id: string; name: string; active: boolean }) => (
                          <Button
                            variant="ghost"
                            onClick={() => {
                              setToggle(d);
                            }}
                          >
                            {d.active ? 'Deactivate' : 'Activate'}
                          </Button>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
          )}
        </Card>
        {can('department:manage') ? (
          <Card title="New department">
            <form onSubmit={(e) => void create(e)} className="stack">
              <TextInput
                label="Code"
                required
                hint="2–20 capital letters, digits, _ or -"
                value={v.code}
                onChange={(e) => {
                  setV({ ...v, code: e.target.value });
                }}
              />
              <TextInput
                label="Name"
                required
                value={v.name}
                onChange={(e) => {
                  setV({ ...v, name: e.target.value });
                }}
              />
              <Checkbox
                label="Clinical department (patients can be booked)"
                checked={v.isClinical}
                onChange={(e) => {
                  setV({ ...v, isClinical: e.target.checked });
                }}
              />
              {error ? <ErrorBanner message={error} /> : null}
              <Button type="submit" variant="primary">
                Create
              </Button>
            </form>
          </Card>
        ) : null}
      </div>
      <ConfirmDialog
        open={toggle !== null}
        title={toggle?.active ? 'Deactivate department' : 'Activate department'}
        message={toggle?.name ?? ''}
        confirmLabel={toggle?.active ? 'Deactivate' : 'Activate'}
        danger={toggle?.active === true}
        requireReason
        onConfirm={async (reason) => {
          await api(`/admin/departments/${toggle?.id ?? ''}`, adminDepartmentListSchema, {
            method: 'PATCH',
            body: { active: !(toggle?.active ?? false), reason },
          });
          toast.success('Saved.');
          list.reload();
        }}
        onClose={() => {
          setToggle(null);
        }}
      />
    </>
  );
}
