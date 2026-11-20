import {
  CAMPAIGN_CHANNELS,
  campaignActivityListSchema,
  campaignListSchema,
  campaignSchema,
  type campaignSchema as CS,
  marketingSummarySchema,
} from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';
import type { z } from 'zod';

import { api, messageOf } from '../../lib/api';
import {
  addDays,
  formatDate,
  formatPaise,
  hospitalToday,
  humanize,
  parseRupeesToPaise,
} from '../../lib/format';
import { useApi } from '../../lib/useApi';
import { usePermissions } from '../../session/session';
import {
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  PageHeader,
  SelectInput,
  Spinner,
  StatusBadge,
  TextArea,
  TextInput,
  Toolbar,
} from '../../ui/core';
import { Modal } from '../../ui/dialog';
import { MetricCard, MetricGrid } from '../../ui/metric';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

type Campaign = z.infer<typeof CS>;

export default function Campaigns() {
  const { can } = usePermissions();
  const toast = useToast();
  const list = useApi((s) => api('/campaigns', campaignListSchema, { signal: s }), []);
  const [editing, setEditing] = useState<Campaign | 'new' | null>(null);
  const [selected, setSelected] = useState<Campaign | null>(null);
  return (
    <>
      <PageHeader
        title="Campaigns & outreach"
        subtitle="Records of outreach work. No messages are sent from HospitalOS."
        actions={
          can('campaign:manage') ? (
            <Button
              variant="primary"
              onClick={() => {
                setEditing('new');
              }}
            >
              New campaign
            </Button>
          ) : undefined
        }
      />
      {can('report:marketing') ? <MarketingSummary /> : null}
      <div className="grid-2">
        <Card title="Campaigns">
          {list.state === 'error' ? (
            <ErrorBanner message={list.error} onRetry={list.reload} />
          ) : list.data === undefined ? (
            <Spinner />
          ) : (
            <DataTable
              rows={list.data.items}
              rowKey={(c) => c.id}
              empty="No campaigns."
              onRowClick={setSelected}
              columns={[
                { key: 'n', header: 'Campaign', render: (c) => c.name, sortValue: (c) => c.name },
                { key: 'ch', header: 'Channel', render: (c) => humanize(c.channel) },
                {
                  key: 'd',
                  header: 'Dates',
                  render: (c) => `${formatDate(c.startDate)} – ${formatDate(c.endDate)}`,
                },
                {
                  key: 'e',
                  header: 'Enquiries',
                  align: 'right',
                  render: (c) => `${String(c.enquiries)} (${String(c.converted)} converted)`,
                },
                {
                  key: 'sp',
                  header: 'Spent / budget',
                  align: 'right',
                  render: (c) =>
                    `${formatPaise(c.spentPaise)}${c.budgetPaise !== null ? ` / ${formatPaise(c.budgetPaise)}` : ''}`,
                },
                {
                  key: 's',
                  header: 'Status',
                  render: (c) => (
                    <StatusBadge
                      status={
                        c.status === 'planned'
                          ? 'pending'
                          : c.status === 'active'
                            ? 'active'
                            : c.status
                      }
                      label={humanize(c.status)}
                    />
                  ),
                },
              ]}
            />
          )}
        </Card>
        {selected ? (
          <Activities
            campaign={selected}
            onEdit={() => {
              setEditing(selected);
            }}
            onChanged={list.reload}
          />
        ) : (
          <Card>
            <EmptyState title="Select a campaign to see its activities." />
          </Card>
        )}
      </div>
      <CampaignDialog
        value={editing}
        onClose={() => {
          setEditing(null);
        }}
        onSaved={(c) => {
          toast.success('Campaign saved.');
          setSelected(c);
          list.reload();
        }}
      />
    </>
  );
}

function MarketingSummary() {
  const today = hospitalToday();
  const [from, setFrom] = useState(addDays(today, -29));
  const [to, setTo] = useState(today);
  const s = useApi(
    (sig) =>
      api('/reports/marketing', marketingSummarySchema, { query: { from, to }, signal: sig }),
    [from, to],
  );
  return (
    <Card title="Performance">
      <Toolbar>
        <TextInput
          label="From"
          type="date"
          value={from}
          onChange={(e) => {
            setFrom(e.target.value);
          }}
        />
        <TextInput
          label="To"
          type="date"
          value={to}
          onChange={(e) => {
            setTo(e.target.value);
          }}
        />
      </Toolbar>
      {s.state === 'error' ? (
        <ErrorBanner message={s.error} />
      ) : s.data === undefined ? (
        <Spinner />
      ) : (
        <>
          <MetricGrid>
            <MetricCard label="Enquiries" value={s.data.enquiries} />
            <MetricCard
              label="Converted to patients"
              value={s.data.converted}
              hint={
                s.data.enquiries > 0
                  ? `${String(Math.round((s.data.converted * 100) / s.data.enquiries))}% conversion`
                  : null
              }
            />
          </MetricGrid>
          <div className="grid-2">
            <DataTable
              rows={s.data.bySource}
              rowKey={(r) => r.source}
              empty="No enquiries in range."
              columns={[
                { key: 's', header: 'Source', render: (r) => humanize(r.source) },
                { key: 'e', header: 'Enquiries', align: 'right', render: (r) => r.enquiries },
                { key: 'c', header: 'Converted', align: 'right', render: (r) => r.converted },
              ]}
            />
            <DataTable
              rows={s.data.referrers}
              rowKey={(r) => r.referrer}
              empty="No referrals in range."
              columns={[
                { key: 'r', header: 'Referrer', render: (r) => r.referrer },
                { key: 'e', header: 'Enquiries', align: 'right', render: (r) => r.enquiries },
                { key: 'c', header: 'Converted', align: 'right', render: (r) => r.converted },
              ]}
            />
          </div>
        </>
      )}
    </Card>
  );
}

function Activities({
  campaign,
  onEdit,
  onChanged,
}: {
  campaign: Campaign;
  onEdit: () => void;
  onChanged: () => void;
}) {
  const { can } = usePermissions();
  const toast = useToast();
  const list = useApi(
    (s) => api(`/campaigns/${campaign.id}/activities`, campaignActivityListSchema, { signal: s }),
    [campaign.id],
  );
  const [v, setV] = useState({
    activityDate: hospitalToday(),
    kind: '',
    notes: '',
    reached: '',
    cost: '',
  });
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    const cost = v.cost ? parseRupeesToPaise(v.cost) : 0;
    if (cost === null) {
      setError('Enter the cost in rupees.');
      return;
    }
    setError(null);
    try {
      await api(`/campaigns/${campaign.id}/activities`, campaignActivityListSchema, {
        method: 'POST',
        body: {
          activityDate: v.activityDate,
          kind: v.kind.trim(),
          peopleReached: Number(v.reached || 0),
          costPaise: cost,
          ...(v.notes ? { notes: v.notes } : {}),
        },
      });
      setV({ ...v, kind: '', notes: '', reached: '', cost: '' });
      toast.success('Activity logged.');
      list.reload();
      onChanged();
    } catch (err) {
      setError(messageOf(err));
    }
  };
  return (
    <Card
      title={campaign.name}
      actions={can('campaign:manage') ? <Button onClick={onEdit}>Edit</Button> : undefined}
    >
      {campaign.description ? <p>{campaign.description}</p> : null}
      {list.data ? (
        <DataTable
          rows={list.data.items}
          rowKey={(a) => a.id}
          empty="No activities logged."
          pageSize={10}
          columns={[
            { key: 'd', header: 'Date', render: (a) => formatDate(a.activityDate) },
            {
              key: 'k',
              header: 'Activity',
              render: (a) => `${a.kind}${a.notes ? ` — ${a.notes}` : ''}`,
            },
            { key: 'r', header: 'Reached', align: 'right', render: (a) => a.peopleReached },
            { key: 'c', header: 'Cost', align: 'right', render: (a) => formatPaise(a.costPaise) },
          ]}
        />
      ) : (
        <Spinner />
      )}
      {can('campaign:manage') ? (
        <form onSubmit={(e) => void submit(e)} className="stack">
          <div className="form-grid">
            <TextInput
              label="Date"
              type="date"
              required
              value={v.activityDate}
              onChange={(e) => {
                setV({ ...v, activityDate: e.target.value });
              }}
            />
            <TextInput
              label="Activity"
              required
              placeholder="e.g. Health camp at school"
              value={v.kind}
              onChange={(e) => {
                setV({ ...v, kind: e.target.value });
              }}
            />
            <TextInput
              label="People reached"
              type="number"
              min={0}
              value={v.reached}
              onChange={(e) => {
                setV({ ...v, reached: e.target.value });
              }}
            />
            <TextInput
              label="Cost (₹)"
              inputMode="decimal"
              value={v.cost}
              onChange={(e) => {
                setV({ ...v, cost: e.target.value });
              }}
            />
          </div>
          <TextInput
            label="Notes"
            value={v.notes}
            onChange={(e) => {
              setV({ ...v, notes: e.target.value });
            }}
          />
          {error ? <ErrorBanner message={error} /> : null}
          <div>
            <Button type="submit" variant="primary" disabled={v.kind.trim().length < 2}>
              Log activity
            </Button>
          </div>
        </form>
      ) : null}
    </Card>
  );
}

function CampaignDialog({
  value,
  onClose,
  onSaved,
}: {
  value: Campaign | 'new' | null;
  onClose: () => void;
  onSaved: (c: Campaign) => void;
}) {
  const init = value && value !== 'new' ? value : null;
  const key = init?.id ?? (value === 'new' ? 'new' : null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [v, setV] = useState({
    name: '',
    channel: 'health_camp',
    status: 'planned',
    startDate: '',
    endDate: '',
    budget: '',
    description: '',
  });
  if (key !== loaded) {
    setLoaded(key);
    setV({
      name: init?.name ?? '',
      channel: init?.channel ?? 'health_camp',
      status: init?.status ?? 'planned',
      startDate: init?.startDate ?? '',
      endDate: init?.endDate ?? '',
      budget: init?.budgetPaise != null ? String(Math.trunc(init.budgetPaise / 100)) : '',
      description: init?.description ?? '',
    });
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    const budget = v.budget ? parseRupeesToPaise(v.budget) : undefined;
    if (budget === null) {
      setError('Enter the budget in rupees.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const c = await api(init ? `/campaigns/${init.id}` : '/campaigns', campaignSchema, {
        method: init ? 'PUT' : 'POST',
        body: {
          name: v.name.trim(),
          channel: v.channel,
          status: v.status,
          ...(v.startDate ? { startDate: v.startDate } : {}),
          ...(v.endDate ? { endDate: v.endDate } : {}),
          ...(budget !== undefined ? { budgetPaise: budget } : {}),
          ...(v.description ? { description: v.description } : {}),
        },
      });
      onSaved(c);
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={value !== null} title={init ? 'Edit campaign' : 'New campaign'} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="stack">
        <div className="form-grid">
          <TextInput
            label="Name"
            required
            value={v.name}
            onChange={(e) => {
              setV({ ...v, name: e.target.value });
            }}
          />
          <SelectInput
            label="Channel"
            value={v.channel}
            onChange={(e) => {
              setV({ ...v, channel: e.target.value });
            }}
            options={CAMPAIGN_CHANNELS.map((c) => ({ value: c, label: humanize(c) }))}
          />
          <SelectInput
            label="Status"
            value={v.status}
            onChange={(e) => {
              setV({ ...v, status: e.target.value });
            }}
            options={['planned', 'active', 'completed', 'cancelled'].map((s) => ({
              value: s,
              label: humanize(s),
            }))}
          />
          <TextInput
            label="Budget (₹)"
            inputMode="decimal"
            value={v.budget}
            onChange={(e) => {
              setV({ ...v, budget: e.target.value });
            }}
          />
          <TextInput
            label="Start"
            type="date"
            value={v.startDate}
            onChange={(e) => {
              setV({ ...v, startDate: e.target.value });
            }}
          />
          <TextInput
            label="End"
            type="date"
            value={v.endDate}
            onChange={(e) => {
              setV({ ...v, endDate: e.target.value });
            }}
          />
        </div>
        <TextArea
          label="Description"
          value={v.description}
          onChange={(e) => {
            setV({ ...v, description: e.target.value });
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
