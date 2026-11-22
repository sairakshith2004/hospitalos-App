import { labTestListSchema } from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';
import { z } from 'zod';

import { api, messageOf } from '../../lib/api';
import { formatPaise, parseRupeesToPaise } from '../../lib/format';
import { useApi } from '../../lib/useApi';
import { usePermissions } from '../../session/session';
import {
  Button,
  Card,
  ErrorBanner,
  PageHeader,
  SelectInput,
  Spinner,
  TextInput,
} from '../../ui/core';
import { Modal } from '../../ui/dialog';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

type Param = { name: string; unit: string; low: string; high: string; text: string };
const emptyParam: Param = { name: '', unit: '', low: '', high: '', text: '' };

/** The laboratory catalogue: tests, their sample type, rate and result parameters (approved values only). */
export default function LabTests() {
  const { can } = usePermissions();
  const toast = useToast();
  const list = useApi((s) => api('/lab-tests', labTestListSchema, { signal: s }), []);
  const [open, setOpen] = useState(false);
  return (
    <>
      <PageHeader
        title="Laboratory tests"
        subtitle="Tests doctors can order, with reference ranges approved by the laboratory head."
        actions={
          can('operational_settings:manage') && can('price:manage') ? (
            <Button
              variant="primary"
              onClick={() => {
                setOpen(true);
              }}
            >
              New test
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
            caption="Laboratory tests"
            searchText={(t) => `${t.code} ${t.name}`}
            rows={list.data.items}
            rowKey={(t) => t.id}
            empty="No tests yet. Add the hospital's approved test list."
            columns={[
              {
                key: 'c',
                header: 'Code',
                render: (t) => <span className="mono">{t.code}</span>,
                sortValue: (t) => t.code,
              },
              { key: 'n', header: 'Test', render: (t) => t.name, sortValue: (t) => t.name },
              { key: 's', header: 'Sample', render: (t) => t.sampleType },
              { key: 'h', header: 'Turnaround', render: (t) => `${String(t.turnaroundHours)} h` },
              {
                key: 'p',
                header: 'Rate',
                align: 'right',
                render: (t) => formatPaise(t.pricePaise),
              },
              {
                key: 'r',
                header: 'Parameters (reference)',
                render: (t) =>
                  t.parameters
                    .map(
                      (p) =>
                        `${p.name}${p.unit ? ` (${p.unit})` : ''}${p.refLow !== null || p.refHigh !== null ? ` ${String(p.refLow ?? '')}–${String(p.refHigh ?? '')}` : p.refText ? ` ${p.refText}` : ''}`,
                    )
                    .join('; '),
              },
            ]}
          />
        )}
      </Card>
      <NewTest
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        onSaved={() => {
          toast.success('Test added. Doctors can order it now.');
          list.reload();
        }}
      />
    </>
  );
}

function NewTest({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [v, setV] = useState({
    code: '',
    name: '',
    sampleType: 'blood',
    hours: '24',
    price: '',
    reason: '',
  });
  const [params, setParams] = useState<Param[]>([{ ...emptyParam }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const setP = (i: number, patch: Partial<Param>) => {
    setParams((ps) => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  };
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    const price = parseRupeesToPaise(v.price);
    if (price === null) {
      setError('Enter the approved rate in rupees.');
      return;
    }
    const num = (s: string) => (s.trim() === '' ? undefined : Number(s));
    if (
      params.some((p) =>
        [p.low, p.high].some((x) => x.trim() !== '' && !Number.isFinite(Number(x))),
      )
    ) {
      setError('Reference limits must be numbers.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api('/lab-tests', z.object({ id: z.string() }), {
        method: 'POST',
        body: {
          code: v.code.trim(),
          name: v.name.trim(),
          sampleType: v.sampleType,
          turnaroundHours: Number(v.hours),
          pricePaise: price,
          reason: v.reason.trim(),
          parameters: params
            .filter((p) => p.name.trim() !== '')
            .map((p) => ({
              name: p.name.trim(),
              ...(p.unit.trim() ? { unit: p.unit.trim() } : {}),
              ...(num(p.low) !== undefined ? { refLow: num(p.low) } : {}),
              ...(num(p.high) !== undefined ? { refHigh: num(p.high) } : {}),
              ...(p.text.trim() ? { refText: p.text.trim() } : {}),
            })),
        },
      });
      setV({ code: '', name: '', sampleType: 'blood', hours: '24', price: '', reason: '' });
      setParams([{ ...emptyParam }]);
      onSaved();
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => {
    setV({ ...v, [k]: e.target.value });
  };
  return (
    <Modal open={open} title="New laboratory test" onClose={onClose} wide>
      <form onSubmit={(e) => void submit(e)} className="stack">
        <div className="form-grid">
          <TextInput label="Code" required hint="e.g. CBC" value={v.code} onChange={set('code')} />
          <TextInput label="Name" required value={v.name} onChange={set('name')} />
          <SelectInput
            label="Sample"
            value={v.sampleType}
            onChange={set('sampleType')}
            options={['blood', 'serum', 'plasma', 'urine', 'stool', 'swab', 'other'].map((s) => ({
              value: s,
              label: s,
            }))}
          />
          <TextInput
            label="Turnaround (hours)"
            type="number"
            min={1}
            max={720}
            value={v.hours}
            onChange={set('hours')}
          />
          <TextInput
            label="Rate (₹)"
            required
            inputMode="decimal"
            value={v.price}
            onChange={set('price')}
          />
        </div>
        <h3>Result parameters</h3>
        {params.map((p, i) => (
          <div key={String(i)} className="form-grid form-grid-4">
            <TextInput
              label={`Parameter ${String(i + 1)}`}
              value={p.name}
              onChange={(e) => {
                setP(i, { name: e.target.value });
              }}
            />
            <TextInput
              label="Unit"
              value={p.unit}
              onChange={(e) => {
                setP(i, { unit: e.target.value });
              }}
            />
            <TextInput
              label="Low"
              inputMode="decimal"
              value={p.low}
              onChange={(e) => {
                setP(i, { low: e.target.value });
              }}
            />
            <TextInput
              label="High"
              inputMode="decimal"
              value={p.high}
              onChange={(e) => {
                setP(i, { high: e.target.value });
              }}
            />
            <TextInput
              label="Or text reference"
              value={p.text}
              onChange={(e) => {
                setP(i, { text: e.target.value });
              }}
            />
          </div>
        ))}
        <div>
          <Button
            onClick={() => {
              setParams((ps) => [...ps, { ...emptyParam }]);
            }}
          >
            Add parameter
          </Button>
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
          <Button
            type="submit"
            variant="primary"
            busy={busy}
            disabled={!params.some((p) => p.name.trim())}
          >
            Add test
          </Button>
        </div>
      </form>
    </Modal>
  );
}
