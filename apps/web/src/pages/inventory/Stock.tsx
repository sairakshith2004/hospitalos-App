import {
  BASE_UNITS,
  DOSAGE_FORMS,
  stockItemListSchema,
  stockItemSchema,
} from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';

import { api, ApiError, messageOf } from '../../lib/api';
import { formatDate, formatCount, humanize } from '../../lib/format';
import { useRouter } from '../../lib/router';
import { useApi } from '../../lib/useApi';
import { usePermissions } from '../../session/session';
import {
  Badge,
  Button,
  Card,
  Checkbox,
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

/** Stock across the store and the pharmacy: usable quantity, low-stock and expiry alerts. */
export default function Stock() {
  const { can } = usePermissions();
  const { navigate } = useRouter();
  const toast = useToast();
  const [lowOnly, setLowOnly] = useState(false);
  const [creating, setCreating] = useState(false);
  const list = useApi(
    (s) =>
      api('/stock-items', stockItemListSchema, {
        query: { low: lowOnly ? 'true' : undefined },
        signal: s,
      }),
    [lowOnly],
  );
  const low = (list.data?.items ?? []).filter((i) => i.lowStock).length;
  return (
    <>
      <PageHeader
        title="Stock"
        subtitle={
          list.data
            ? `${String(list.data.items.length)} items · ${String(low)} at or below reorder level`
            : undefined
        }
        actions={
          can('medicine:catalog_manage') ? (
            <Button
              variant="primary"
              onClick={() => {
                setCreating(true);
              }}
            >
              New item
            </Button>
          ) : undefined
        }
      />
      <Card>
        <Toolbar>
          <Checkbox
            label="Only items at or below reorder level"
            checked={lowOnly}
            onChange={(e) => {
              setLowOnly(e.target.checked);
            }}
          />
        </Toolbar>
        {list.state === 'error' ? (
          <ErrorBanner message={list.error} onRetry={list.reload} />
        ) : list.data === undefined ? (
          <Spinner />
        ) : (
          <DataTable
            caption="Stock items"
            searchLabel="Filter by name or SKU"
            searchText={(i) => `${i.name} ${i.sku}`}
            rows={list.data.items}
            rowKey={(i) => i.id}
            empty="No items."
            onRowClick={(i) => {
              navigate(`/inventory/stock/${i.id}`);
            }}
            columns={[
              {
                key: 'sku',
                header: 'SKU',
                render: (i) => <span className="mono">{i.sku}</span>,
                sortValue: (i) => i.sku,
              },
              { key: 'n', header: 'Item', render: (i) => i.name, sortValue: (i) => i.name },
              { key: 'k', header: 'Kind', render: (i) => humanize(i.kind) },
              {
                key: 'q',
                header: 'Usable',
                align: 'right',
                render: (i) => `${formatCount(i.usableQty)} ${i.baseUnit}`,
                sortValue: (i) => i.usableQty,
              },
              {
                key: 'r',
                header: 'Reorder at',
                align: 'right',
                render: (i) => formatCount(i.reorderLevel),
              },
              {
                key: 'loc',
                header: 'Where',
                render: (i) =>
                  i.byLocation.map((l) => `${l.locationName} ${String(l.qty)}`).join(' · ') || '—',
              },
              {
                key: 'e',
                header: 'Nearest expiry',
                render: (i) => formatDate(i.nearestExpiry),
                sortValue: (i) => i.nearestExpiry ?? '9999',
              },
              {
                key: 'f',
                header: 'Alerts',
                render: (i) => (
                  <>
                    {i.lowStock ? <Badge tone="warning">Low stock</Badge> : null}{' '}
                    {i.expiredQty > 0 ? <Badge tone="danger">{i.expiredQty} expired</Badge> : null}{' '}
                    {!i.active ? <StatusBadge status="disabled" label="Inactive" /> : null}
                  </>
                ),
              },
            ]}
          />
        )}
      </Card>
      <NewItemDialog
        open={creating}
        onClose={() => {
          setCreating(false);
        }}
        onCreated={(id) => {
          toast.success('Item added to the catalogue.');
          navigate(`/inventory/stock/${id}`);
        }}
      />
    </>
  );
}

function NewItemDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const [v, setV] = useState({
    sku: '',
    name: '',
    kind: 'general',
    baseUnit: 'piece',
    reorderLevel: '10',
    dosageForm: 'tablet',
    route: 'oral',
    packSize: '',
    ingredient: '',
    strength: '',
    strengthUnit: 'mg',
    rxOnly: true,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => {
    setV({ ...v, [k]: e.target.value });
  };
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setErrors({});
    try {
      const item = await api('/stock-items', stockItemSchema, {
        method: 'POST',
        body: {
          sku: v.sku.trim(),
          name: v.name.trim(),
          kind: v.kind,
          baseUnit: v.baseUnit,
          reorderLevel: Number(v.reorderLevel),
          ...(v.kind === 'medicine'
            ? {
                medicine: {
                  dosageForm: v.dosageForm,
                  route: v.route,
                  rxOnly: v.rxOnly,
                  ingredient: v.ingredient.trim(),
                  strength: Number(v.strength),
                  strengthUnit: v.strengthUnit,
                  ...(v.packSize.trim() ? { packSize: v.packSize.trim() } : {}),
                },
              }
            : {}),
        },
      });
      onCreated(item.id);
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        const fe: Record<string, string> = {};
        for (const f of err.fields) fe[f.path.split('.').pop() ?? f.path] = f.message;
        setErrors(fe);
      }
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} title="New stock item" onClose={onClose} wide>
      <form onSubmit={(e) => void submit(e)} className="stack">
        <div className="form-grid">
          <TextInput
            label="SKU"
            required
            value={v.sku}
            onChange={set('sku')}
            error={errors.sku}
            hint="e.g. MED-AMX-250 or GEN-GLOVE-M"
          />
          <TextInput
            label="Name (brand for medicines)"
            required
            value={v.name}
            onChange={set('name')}
            error={errors.name}
          />
          <SelectInput
            label="Kind"
            value={v.kind}
            onChange={set('kind')}
            options={[
              { value: 'general', label: 'General / consumable' },
              { value: 'medicine', label: 'Medicine' },
            ]}
          />
          <SelectInput
            label="Unit"
            value={v.baseUnit}
            onChange={set('baseUnit')}
            options={BASE_UNITS.map((u) => ({ value: u, label: u }))}
          />
          <TextInput
            label="Reorder level"
            type="number"
            min={0}
            value={v.reorderLevel}
            onChange={set('reorderLevel')}
          />
        </div>
        {v.kind === 'medicine' ? (
          <div className="form-grid">
            <SelectInput
              label="Dosage form"
              value={v.dosageForm}
              onChange={set('dosageForm')}
              options={DOSAGE_FORMS.map((f) => ({ value: f, label: f }))}
            />
            <SelectInput
              label="Route"
              value={v.route}
              onChange={set('route')}
              options={[
                'oral',
                'topical',
                'iv',
                'im',
                'sc',
                'inhalation',
                'ophthalmic',
                'otic',
                'nasal',
              ].map((r) => ({ value: r, label: r }))}
            />
            <TextInput
              label="Active ingredient (generic)"
              required
              value={v.ingredient}
              onChange={set('ingredient')}
              error={errors.ingredient}
            />
            <TextInput
              label="Strength"
              type="number"
              step="any"
              required
              value={v.strength}
              onChange={set('strength')}
              error={errors.strength}
            />
            <SelectInput
              label="Strength unit"
              value={v.strengthUnit}
              onChange={set('strengthUnit')}
              options={['mg', 'g', 'mcg', 'ml', 'IU', '%', 'mg/ml', 'mg/5ml'].map((u) => ({
                value: u,
                label: u,
              }))}
            />
            <TextInput label="Pack size" value={v.packSize} onChange={set('packSize')} />
            <Checkbox
              label="Prescription only"
              checked={v.rxOnly}
              onChange={(e) => {
                setV({ ...v, rxOnly: e.target.checked });
              }}
            />
          </div>
        ) : null}
        {error ? <ErrorBanner message={error} /> : null}
        <div className="modal-footer">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Add item
          </Button>
        </div>
      </form>
    </Modal>
  );
}
