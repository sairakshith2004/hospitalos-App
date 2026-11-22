import { dashboardSchema, ROLE_NAMES, type Permission } from '@hospitalos/contracts';

import { api } from '../lib/api';
import { formatDate } from '../lib/format';
import { Link } from '../lib/router';
import { useApi } from '../lib/useApi';
import { usePermissions, useUser } from '../session/session';
import { Card, EmptyState, ErrorBanner, PageHeader, Spinner } from '../ui/core';
import { Icon } from '../ui/icons';
import { MetricCard, MetricGrid } from '../ui/metric';

/** Where each server figure leads (only links to screens the user can open are shown). */
const METRIC_LINKS: Record<string, { to: string; any: readonly Permission[] }> = {
  appointments_today: { to: '/appointments', any: ['appointment:read_all'] },
  arrived_today: { to: '/queue', any: ['queue:read'] },
  waiting_now: { to: '/queue', any: ['queue:read'] },
  new_patients_today: { to: '/patients', any: ['patient:read_demographics'] },
  my_appointments_today: { to: '/queue', any: ['queue:read'] },
  my_queue: { to: '/queue', any: ['queue:read'] },
  my_sessions_today: { to: '/nurse-assignments', any: ['vitals:record'] },
  my_patients_waiting: { to: '/queue', any: ['queue:read'] },
  rx_waiting: { to: '/pharmacy', any: ['prescription:dispense'] },
  low_stock_items: {
    to: '/inventory/stock',
    any: ['medicine:catalog_manage', 'stock:adjust_pharmacy', 'stock:adjust_store'],
  },
  expiring_batches: {
    to: '/inventory/stock',
    any: ['medicine:catalog_manage', 'stock:adjust_pharmacy', 'stock:adjust_store'],
  },
  samples_pending: { to: '/lab', any: ['lab:process'] },
  tests_in_process: { to: '/lab', any: ['lab:process'] },
  awaiting_verification: { to: '/lab', any: ['lab_result:verify'] },
  draft_invoices: { to: '/billing', any: ['invoice:read'] },
  outstanding: { to: '/billing', any: ['invoice:read'] },
  active_staff: { to: '/admin/staff', any: ['user:create', 'user:manage', 'user_role:assign'] },
  audit_events_today: { to: '/admin/audit', any: ['audit:read'] },
  po_awaiting_approval: { to: '/inventory/purchase-orders', any: ['po:create', 'po:approve'] },
  po_to_receive: { to: '/inventory/purchase-orders', any: ['goods_receipt:create', 'po:approve'] },
  equipment_maintenance_overdue: {
    to: '/inventory/equipment',
    any: ['equipment:manage', 'maintenance:log'],
  },
  transfers_in_transit: {
    to: '/inventory/transfers',
    any: [
      'stock_transfer:receive_pharmacy',
      'stock_transfer:receive_store',
      'stock_transfer:dispatch_pharmacy',
      'stock_transfer:dispatch_store',
    ],
  },
  leave_pending: { to: '/hr/leave', any: ['leave:approve'] },
  attendance_missing_today: { to: '/hr/attendance', any: ['attendance:manage'] },
  enquiries_new: { to: '/marketing/enquiries', any: ['enquiry:manage'] },
  campaigns_active: { to: '/marketing/campaigns', any: ['campaign:manage', 'report:marketing'] },
  enquiries_converted_month: { to: '/marketing/enquiries', any: ['enquiry:manage'] },
};

const TASK_LINKS: Record<string, string> = {
  follow_ups_due: '/follow-ups',
  my_follow_ups: '/follow-ups',
  open_corrections: '/billing/corrections',
  discounts_pending: '/finance/approvals',
  refunds_pending: '/finance/approvals',
  expenses_pending: '/finance/expenses',
  my_open_tasks: '/inbox/tasks',
  unread_messages: '/inbox/messages',
};

const QUICK_ACTIONS: readonly {
  label: string;
  to: string;
  icon: string;
  any: readonly Permission[];
}[] = [
  { label: 'Register patient', to: '/patients/new', icon: 'users', any: ['patient:create'] },
  {
    label: 'Book appointment',
    to: '/appointments/new',
    icon: 'calendar',
    any: ['appointment:book'],
  },
  { label: 'Patient queue', to: '/queue', icon: 'queue', any: ['queue:read'] },
  { label: 'Dispense', to: '/pharmacy', icon: 'pill', any: ['prescription:dispense'] },
  {
    label: 'Lab worklist',
    to: '/lab',
    icon: 'flask',
    any: ['lab:process', 'lab_result:enter', 'lab_result:verify'],
  },
  { label: 'Invoices', to: '/billing', icon: 'receipt', any: ['invoice:read'] },
];

/** Shown honestly so nobody mistakes a missing screen for a hidden one. */
const PLANNED = [
  'Video meetings between staff',
  'Break-glass emergency access to restricted records',
  'Day close (end-of-day financial lock)',
  'Pharmacy returns of dispensed medicines',
  'Email and SMS messages to patients',
];

export default function Dashboard() {
  const user = useUser();
  const { canAny } = usePermissions();
  const data = useApi((signal) => api('/dashboard', dashboardSchema, { signal }), []);
  const actions = QUICK_ACTIONS.filter((a) => canAny(a.any));

  return (
    <>
      <PageHeader
        title={`Good ${greeting()}, ${user.fullName.split(' ')[0] ?? user.fullName}`}
        subtitle={
          <>
            {user.roles.map((r) => ROLE_NAMES[r]).join(', ')} · {user.designation}
            {data.data ? ` · ${formatDate(data.data.date)}` : ''}
          </>
        }
      />
      {data.state === 'error' ? <ErrorBanner message={data.error} onRetry={data.reload} /> : null}
      {data.data === undefined && data.state === 'loading' ? <Spinner /> : null}
      {data.data ? (
        <>
          {data.data.metrics.length > 0 ? (
            <MetricGrid>
              {data.data.metrics.map((m) => {
                const link = METRIC_LINKS[m.key];
                return (
                  <MetricCard
                    key={m.key}
                    label={m.label}
                    value={m.value}
                    unit={m.unit}
                    hint={m.hint}
                    to={link && canAny(link.any) ? link.to : undefined}
                  />
                );
              })}
            </MetricGrid>
          ) : (
            <EmptyState title="No figures for your role yet">
              Use the menu to open the screens available to you.
            </EmptyState>
          )}
          <div className="grid-2">
            {data.data.tasks.length > 0 ? (
              <Card title="Needs attention">
                <ul className="task-list">
                  {data.data.tasks.map((t) => {
                    const to = TASK_LINKS[t.key];
                    return (
                      <li key={t.key}>
                        {to ? <Link to={to}>{t.title}</Link> : <span>{t.title}</span>}
                        <span className={`count${t.count > 0 ? ' count-hot' : ''}`}>{t.count}</span>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            ) : null}
            {actions.length > 0 ? (
              <Card title="Quick actions">
                <div className="quick-actions">
                  {actions.map((a) => (
                    <Link key={a.to} to={a.to} className="quick-action">
                      <Icon name={a.icon} size={20} />
                      <span>{a.label}</span>
                    </Link>
                  ))}
                </div>
              </Card>
            ) : null}
            <Card title="Planned — not available in this version">
              <ul className="plain-list muted">
                {PLANNED.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </Card>
          </div>
        </>
      ) : null}
    </>
  );
}

function greeting(): string {
  const hour = Number(
    new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      hour12: false,
    }).format(new Date()),
  );
  return hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
}
