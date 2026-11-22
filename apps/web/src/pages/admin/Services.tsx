import { departmentListSchema, serviceListSchema, type serviceSchema } from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';
import { z } from 'zod';

import { api, messageOf } from '../../lib/api';
import { formatPaise, humanize, parseRupeesToPaise } from '../../lib/format';
import { useApi } from '../../lib/useApi';
import {
  Button,
  Card,
  ErrorBanner,
  PageHeader,
  SelectInput,
  Spinner,
  StatusBadge,
  TextInput,
  Toolbar,
} from '../../ui/core';
import { Modal } from '../../ui/dialog';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

type Service = z.infer<typeof serviceSchema>;

/** Service catalogue and prices (consultations, tests, procedures). Price changes are audited. */
export default function Services() {
  const toast = useToast();
  const list = useApi((signal) => api('/services', serviceListSchema, { signal }), []);
  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState<Service | null>(null);
  const [creating, setCreating] = useState(false);
  const rows = (list.data?.items ?? []).filter(
    (s) => !filter || `${s.code} ${s.name}`.toLowerCase().includes(filter.toLowerCase()),
  );
  return (
    <>
      <PageHeader
        title="Service catalogue"
        subtitle="Prices apply to charges created after the change. Laboratory tests are added on the Laboratory tests page."
        actions={
          <Button
            variant="primary"
            onClick={() => {
              setCreating(true);
            }}
          >
            New service
          </Button>
        }
      />
      <NewServiceDialog
        open={creating}
        onClose={() => {
          setCreating(false);
        }}
        onSaved={() => {
          toast.success('Service added.');
          list.reload();
        }}
      />
      <Card>
        <Toolbar>
          <TextInput
            label="Filter"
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
            empty="No services."
            columns={[
              {
                key: 'c',
                header: 'Code',
                render: (s) => <span className="mono">{s.code}</span>,
                sortValue: (s) => s.code,
              },
              { key: 'n', header: 'Service', render: (s) => s.name, sortValue: (s) => s.name },
              {
                key: 'k',
                header: 'Kind',
                render: (s) => humanize(s.kind),
                sortValue: (s) => s.kind,
              },
              { key: 'd', header: 'Department', render: (s) => s.departmentCode ?? '—' },
              {
                key: 'p',
                header: 'Price',
                align: 'right',
                render: (s) => formatPaise(s.pricePaise),
                sortValue: (s) => s.pricePaise,
              },
              {
                key: 'a',
                header: 'Status',
                render: (s) => <StatusBadge status={s.active ? 'active' : 'disabled'} />,
              },
              {
                key: 'x',
                header: '',
                render: (s) => (
                  <Button
                    onClick={() => {
                      setEditing(s);
                    }}
                  >
                    Change price
                  </Button>
                ),
              },
            ]}
          />
        )}
      </Card>
      <PriceDialog
        service={editing}
        onClose={() => {
          setEditing(null);
        }}
        onSaved={() => {
          toast.success('Price updated.');
          list.reload();
        }}
      />
    </>
  );
}

function PriceDialog({
  service,
  onClose,
  onSaved,
}: {
  service: Service | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (!service) return;
    const paise = parseRupeesToPaise(amount);
    if (paise === null) {
      setError('Enter the price in rupees.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api(`/services/${service.id}/price`, z.undefined(), {
        method: 'PUT',
        body: { pricePaise: paise, reason: reason.trim() },
      });
      setAmount('');
      setReason('');
      onSaved();
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={service !== null} title={`Price — ${service?.name ?? ''}`} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="stack">
        <p>Current price: {service ? formatPaise(service.pricePaise) : ''}</p>
        <TextInput
          label="New price (₹)"
          inputMode="decimal"
          required
          value={amount}
          onChange={(e) => {
            setAmount(e.target.value);
          }}
        />
        <TextInput
          label="Reason (kept in the audit trail)"
          required
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
          }}
        />
        {error ? <ErrorBanner message={error} /> : null}
        <div className="modal-footer">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Save price
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function NewServiceDialog({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const departments = useApi(
    (signal) => api('/departments', departmentListSchema, { signal }),
    [],
    open,
  );
  const [v, setV] = useState({
    code: '',
    name: '',
    kind: 'procedure',
    departmentCode: '',
    price: '',
    reason: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => {
    setV({ ...v, [k]: e.target.value });
  };
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    const price = parseRupeesToPaise(v.price);
    if (price === null) {
      setError('Enter the approved rate in rupees.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api('/services', z.object({ id: z.string() }), {
        method: 'POST',
        body: {
          code: v.code.trim(),
          name: v.name.trim(),
          kind: v.kind,
          pricePaise: price,
          reason: v.reason.trim(),
          ...(v.departmentCode ? { departmentCode: v.departmentCode } : {}),
        },
      });
      setV({ code: '', name: '', kind: 'procedure', departmentCode: '', price: '', reason: '' });
      onSaved();
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} title="New service" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="stack">
        <div className="form-grid">
          <TextInput
            label="Code"
            required
            hint="e.g. PROC-DRESSING"
            value={v.code}
            onChange={set('code')}
          />
          <TextInput label="Name" required value={v.name} onChange={set('name')} />
          <SelectInput
            label="Kind"
            value={v.kind}
            onChange={set('kind')}
            options={[
              { value: 'procedure', label: 'Procedure' },
              { value: 'consultation', label: 'Consultation' },
              { value: 'other', label: 'Other' },
            ]}
          />
          <SelectInput
            label="Department"
            placeholder="None"
            value={v.departmentCode}
            onChange={set('departmentCode')}
            options={(departments.data?.items ?? []).map((d) => ({ value: d.code, label: d.name }))}
          />
          <TextInput
            label="Rate (₹)"
            required
            inputMode="decimal"
            value={v.price}
            onChange={set('price')}
          />
        </div>
        <TextInput
          label="Reason (audited)"
          required
          minLength={3}
          value={v.reason}
          onChange={set('reason')}
        />
        {error ? <ErrorBanner message={error} /> : null}
        <div className="modal-footer">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Add service
          </Button>
        </div>
      </form>
    </Modal>
  );
}
