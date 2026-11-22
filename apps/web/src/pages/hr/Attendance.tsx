import { ATTENDANCE_STATUSES, attendanceListSchema } from '@hospitalos/contracts';
import { useState } from 'react';
import { z } from 'zod';

import { api, messageOf } from '../../lib/api';
import { addDays, formatDate, hospitalToday, humanize } from '../../lib/format';
import { useApi } from '../../lib/useApi';
import { Button, Card, ErrorBanner, PageHeader, Spinner, TextInput, Toolbar } from '../../ui/core';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

/** Daily attendance roster: every active employee, recorded or not. */
export default function Attendance() {
  const toast = useToast();
  const today = hospitalToday();
  const [date, setDate] = useState(today);
  const list = useApi(
    (s) => api('/hr/attendance', attendanceListSchema, { query: { date }, signal: s }),
    [date],
  );
  const [saving, setSaving] = useState<string | null>(null);
  const record = async (employeeId: string, status: string, checkIn: string, checkOut: string) => {
    setSaving(employeeId);
    try {
      await api('/hr/attendance', z.undefined(), {
        method: 'PUT',
        body: {
          employeeId,
          workDate: date,
          status,
          ...(checkIn ? { checkIn } : {}),
          ...(checkOut ? { checkOut } : {}),
        },
      });
      list.reload();
    } catch (err) {
      toast.error(messageOf(err));
    } finally {
      setSaving(null);
    }
  };
  return (
    <>
      <PageHeader title="Attendance" subtitle={formatDate(date)} />
      <Card>
        <Toolbar>
          <Button
            onClick={() => {
              setDate(addDays(date, -1));
            }}
            aria-label="Previous day"
          >
            ‹
          </Button>
          <TextInput
            label="Date"
            type="date"
            max={today}
            value={date}
            onChange={(e) => {
              if (e.target.value) setDate(e.target.value);
            }}
          />
          <Button
            disabled={date >= today}
            onClick={() => {
              setDate(addDays(date, 1));
            }}
            aria-label="Next day"
          >
            ›
          </Button>
        </Toolbar>
        {list.state === 'error' ? (
          <ErrorBanner message={list.error} onRetry={list.reload} />
        ) : list.data === undefined ? (
          <Spinner />
        ) : (
          <DataTable
            caption="Attendance"
            searchText={(a) => `${a.employeeName} ${a.departmentCode}`}
            rows={list.data.items}
            rowKey={(a) => a.employeeId}
            pageSize={50}
            columns={[
              {
                key: 'n',
                header: 'Employee',
                render: (a) => a.employeeName,
                sortValue: (a) => a.employeeName,
              },
              {
                key: 'd',
                header: 'Dept',
                render: (a) => a.departmentCode,
                sortValue: (a) => a.departmentCode,
              },
              {
                key: 's',
                header: 'Status',
                render: (a) => (
                  <select
                    aria-label={`Attendance for ${a.employeeName}`}
                    className="input"
                    value={a.note === 'Not recorded yet' ? '' : a.status}
                    disabled={saving === a.employeeId}
                    onChange={(e) => {
                      if (e.target.value)
                        void record(
                          a.employeeId,
                          e.target.value,
                          a.checkIn ?? '',
                          a.checkOut ?? '',
                        );
                    }}
                  >
                    <option value="">Not recorded</option>
                    {ATTENDANCE_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {humanize(s)}
                      </option>
                    ))}
                  </select>
                ),
              },
              { key: 'in', header: 'In', render: (a) => a.checkIn ?? '—' },
              { key: 'out', header: 'Out', render: (a) => a.checkOut ?? '—' },
            ]}
          />
        )}
      </Card>
    </>
  );
}
