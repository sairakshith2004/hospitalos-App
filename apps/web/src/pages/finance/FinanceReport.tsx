import { financeSummarySchema } from '@hospitalos/contracts';
import { useState } from 'react';

import { api } from '../../lib/api';
import { addDays, formatDate, formatPaise, hospitalToday, humanize } from '../../lib/format';
import { useApi } from '../../lib/useApi';
import { Button, Card, ErrorBanner, PageHeader, Spinner, TextInput, Toolbar } from '../../ui/core';
import { Bar } from '../../ui/decide';
import { MetricCard, MetricGrid } from '../../ui/metric';
import { DataTable } from '../../ui/table';

/** Daily and monthly finance summary. Every number is a database query for the chosen range. */
export default function FinanceReport() {
  const today = hospitalToday();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const r = useApi(
    (s) => api('/reports/finance', financeSummarySchema, { query: { from, to }, signal: s }),
    [from, to],
  );
  const monthStart = `${today.slice(0, 8)}01`;
  const max = Math.max(1, ...(r.data?.daily.map((d) => d.collectedPaise) ?? [0]));
  return (
    <>
      <PageHeader
        title="Finance report"
        subtitle={
          r.data
            ? `${formatDate(r.data.from)} – ${formatDate(r.data.to)} (IST business days)`
            : undefined
        }
        actions={
          <Button
            onClick={() => {
              window.print();
            }}
          >
            Print
          </Button>
        }
      />
      <Card>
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
          <Button
            onClick={() => {
              setFrom(today);
              setTo(today);
            }}
          >
            Today
          </Button>
          <Button
            onClick={() => {
              setFrom(monthStart);
              setTo(today);
            }}
          >
            This month
          </Button>
          <Button
            onClick={() => {
              setFrom(addDays(today, -29));
              setTo(today);
            }}
          >
            Last 30 days
          </Button>
        </Toolbar>
      </Card>
      {r.state === 'error' ? (
        <ErrorBanner message={r.error} onRetry={r.reload} />
      ) : r.data === undefined ? (
        <Spinner />
      ) : (
        <>
          <MetricGrid>
            <MetricCard label="Collected" value={r.data.collectedPaise} unit="paise" />
            <MetricCard label="Refunded" value={r.data.refundedPaise} unit="paise" />
            <MetricCard label="Net collected" value={r.data.netCollectedPaise} unit="paise" />
            <MetricCard
              label="Invoices issued"
              value={r.data.invoicesIssued}
              hint={`Value ${formatPaise(r.data.invoicedPaise)}`}
            />
            <MetricCard label="Discounts given" value={r.data.discountsPaise} unit="paise" />
            <MetricCard label="Credits (corrections)" value={r.data.creditsPaise} unit="paise" />
            <MetricCard
              label="Outstanding now"
              value={r.data.outstandingPaise}
              unit="paise"
              hint="All issued invoices, not only this range"
            />
            <MetricCard
              label="Expenses approved"
              value={r.data.expensesApprovedPaise}
              unit="paise"
            />
          </MetricGrid>
          <div className="grid-2">
            <Card title="Collections by method">
              <DataTable
                rows={r.data.collectedByMethod}
                rowKey={(m) => m.method}
                empty="No payments."
                columns={[
                  { key: 'm', header: 'Method', render: (m) => m.method.toUpperCase() },
                  { key: 'n', header: 'Payments', align: 'right', render: (m) => m.count },
                  {
                    key: 'a',
                    header: 'Amount',
                    align: 'right',
                    render: (m) => formatPaise(m.amountPaise),
                  },
                ]}
              />
            </Card>
            <Card title="Revenue by source (issued invoices)">
              <DataTable
                rows={r.data.revenueBySource}
                rowKey={(m) => m.source}
                empty="No issued invoices."
                columns={[
                  { key: 's', header: 'Source', render: (m) => humanize(m.source) },
                  {
                    key: 'a',
                    header: 'Amount',
                    align: 'right',
                    render: (m) => formatPaise(m.amountPaise),
                  },
                ]}
              />
            </Card>
            <Card title="Expenses by category">
              <DataTable
                rows={r.data.expensesByCategory}
                rowKey={(m) => m.category}
                empty="No approved expenses."
                columns={[
                  { key: 'c', header: 'Category', render: (m) => humanize(m.category) },
                  {
                    key: 'a',
                    header: 'Amount',
                    align: 'right',
                    render: (m) => formatPaise(m.amountPaise),
                  },
                ]}
              />
            </Card>
          </div>
          <Card title="Day by day">
            <DataTable
              rows={r.data.daily}
              rowKey={(d) => d.date}
              pageSize={31}
              columns={[
                { key: 'd', header: 'Date', render: (d) => formatDate(d.date) },
                {
                  key: 'bar',
                  header: 'Collected',
                  render: (d) => (
                    <Bar value={d.collectedPaise} max={max} label={formatPaise(d.collectedPaise)} />
                  ),
                  width: '30%',
                },
                {
                  key: 'c',
                  header: '',
                  align: 'right',
                  render: (d) => formatPaise(d.collectedPaise),
                },
                {
                  key: 'r',
                  header: 'Refunded',
                  align: 'right',
                  render: (d) => formatPaise(d.refundedPaise),
                },
                {
                  key: 'e',
                  header: 'Expenses',
                  align: 'right',
                  render: (d) => formatPaise(d.expensesPaise),
                },
              ]}
            />
          </Card>
        </>
      )}
    </>
  );
}
