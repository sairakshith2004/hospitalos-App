import {
  supplierListSchema,
  supplierSchema,
  type supplierSchema as SupplierSchemaType,
} from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';
import type { z } from 'zod';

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
import { Modal } from '../../ui/dialog';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

type Supplier = z.infer<typeof SupplierSchemaType>;

export default function Suppliers() {
  const { can } = usePermissions();
  const toast = useToast();
  const list = useApi((s) => api('/suppliers', supplierListSchema, { signal: s }), []);
  const [editing, setEditing] = useState<Supplier | 'new' | null>(null);
  return (
    <>
      <PageHeader
        title="Suppliers"
        actions={
          can('supplier:manage') ? (
            <Button
              variant="primary"
              onClick={() => {
                setEditing('new');
              }}
            >
              New supplier
            </Button>
          ) : undefined
        }
      />
      <Card>
        {list.state === 'error' ? (
          <ErrorBanner message={list.error} onRetry={list.reload} />
        ) : list.data === undefined ? (
          <Spinner />
        ) : (
          <DataTable
            caption="Suppliers"
            searchText={(s) => `${s.name} ${s.contactPerson ?? ''} ${s.gstin ?? ''}`}
            rows={list.data.items}
            rowKey={(s) => s.id}
            empty="No suppliers yet."
            onRowClick={can('supplier:manage') ? setEditing : undefined}
            columns={[
              { key: 'n', header: 'Supplier', render: (s) => s.name, sortValue: (s) => s.name },
              { key: 'c', header: 'Contact', render: (s) => s.contactPerson ?? '—' },
              { key: 'p', header: 'Phone', render: (s) => s.phone ?? '—' },
              { key: 'e', header: 'Email', render: (s) => s.email ?? '—' },
              {
                key: 'g',
                header: 'GSTIN',
                render: (s) => (s.gstin ? <span className="mono">{s.gstin}</span> : '—'),
              },
              {
                key: 's',
                header: 'Status',
                render: (s) => <StatusBadge status={s.active ? 'active' : 'disabled'} />,
              },
            ]}
          />
        )}
      </Card>
      <SupplierDialog
        value={editing}
        onClose={() => {
          setEditing(null);
        }}
        onSaved={() => {
          toast.success('Supplier saved.');
          list.reload();
        }}
      />
    </>
  );
}

function SupplierDialog({
  value,
  onClose,
  onSaved,
}: {
  value: Supplier | 'new' | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const initial = value && value !== 'new' ? value : null;
  const [v, setV] = useState({
    name: '',
    contactPerson: '',
    phone: '',
    email: '',
    gstin: '',
    address: '',
    active: true,
  });
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const key = initial?.id ?? (value === 'new' ? 'new' : null);
  if (key !== loadedFor) {
    setLoadedFor(key);
    setV({
      name: initial?.name ?? '',
      contactPerson: initial?.contactPerson ?? '',
      phone: initial?.phone ?? '',
      email: initial?.email ?? '',
      gstin: initial?.gstin ?? '',
      address: initial?.address ?? '',
      active: initial?.active ?? true,
    });
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set =
    (k: 'name' | 'contactPerson' | 'phone' | 'email' | 'gstin' | 'address') =>
    (e: { target: { value: string } }) => {
      setV({ ...v, [k]: e.target.value });
    };
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body = {
      name: v.name.trim(),
      active: v.active,
      ...Object.fromEntries(
        (['contactPerson', 'phone', 'email', 'gstin', 'address'] as const)
          .filter((k) => v[k].trim() !== '')
          .map((k) => [k, v[k].trim()]),
      ),
    };
    try {
      await api(initial ? `/suppliers/${initial.id}` : '/suppliers', supplierSchema, {
        method: initial ? 'PUT' : 'POST',
        body,
      });
      onSaved();
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={value !== null}
      title={initial ? `Supplier — ${initial.name}` : 'New supplier'}
      onClose={onClose}
    >
      <form onSubmit={(e) => void submit(e)} className="stack">
        <div className="form-grid">
          <TextInput label="Name" required value={v.name} onChange={set('name')} />
          <TextInput
            label="Contact person"
            value={v.contactPerson}
            onChange={set('contactPerson')}
          />
          <TextInput label="Phone" value={v.phone} onChange={set('phone')} />
          <TextInput label="Email" type="email" value={v.email} onChange={set('email')} />
          <TextInput label="GSTIN" value={v.gstin} onChange={set('gstin')} hint="15 characters" />
        </div>
        <TextInput label="Address" value={v.address} onChange={set('address')} />
        <Checkbox
          label="Active (available for new orders)"
          checked={v.active}
          onChange={(e) => {
            setV({ ...v, active: e.target.checked });
          }}
        />
        {error ? <ErrorBanner message={error} /> : null}
        <div className="modal-footer">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
