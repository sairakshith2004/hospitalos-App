import {
  departmentListSchema,
  employeeListSchema,
  employeeSchema,
  hrSummarySchema,
  ROLE_NAMES,
  type Employee,
} from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';

import { api, messageOf } from '../../lib/api';
import { formatDate, formatPaise, humanize, parseRupeesToPaise } from '../../lib/format';
import { useApi } from '../../lib/useApi';
import { usePermissions } from '../../session/session';
import {
  Button,
  Card,
  DetailList,
  ErrorBanner,
  PageHeader,
  SelectInput,
  Spinner,
  StatusBadge,
  TextInput,
} from '../../ui/core';
import { Modal } from '../../ui/dialog';
import { MetricCard, MetricGrid } from '../../ui/metric';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

export default function Employees() {
  const { canAny } = usePermissions();
  const toast = useToast();
  const list = useApi((s) => api('/hr/employees', employeeListSchema, { signal: s }), []);
  const summary = useApi((s) => api('/hr/summary', hrSummarySchema, { signal: s }), []);
  const [selected, setSelected] = useState<Employee | null>(null);
  return (
    <>
      <PageHeader
        title="Staff directory"
        subtitle="Employees, departments and employment details."
      />
      {summary.data ? (
        <MetricGrid>
          <MetricCard
            label="Active staff"
            value={summary.data.headcount.reduce((s, h) => s + h.active, 0)}
          />
          <MetricCard
            label="On leave"
            value={summary.data.headcount.reduce((s, h) => s + h.onLeave, 0)}
          />
          <MetricCard
            label="Leave requests pending"
            value={summary.data.pendingLeave}
            to="/hr/leave"
          />
          <MetricCard
            label="No attendance recorded today"
            value={summary.data.employeesWithoutAttendanceToday}
            to="/hr/attendance"
          />
        </MetricGrid>
      ) : null}
      <Card>
        {list.state === 'error' ? (
          <ErrorBanner message={list.error} onRetry={list.reload} />
        ) : list.data === undefined ? (
          <Spinner />
        ) : (
          <DataTable
            caption="Employees"
            searchText={(e) => `${e.fullName} ${e.employeeNo} ${e.departmentName} ${e.designation}`}
            rows={list.data.items}
            rowKey={(e) => e.id}
            onRowClick={setSelected}
            columns={[
              { key: 'n', header: 'Name', render: (e) => e.fullName, sortValue: (e) => e.fullName },
              {
                key: 'no',
                header: 'Employee no.',
                render: (e) => <span className="mono">{e.employeeNo}</span>,
              },
              {
                key: 'd',
                header: 'Department',
                render: (e) => e.departmentName,
                sortValue: (e) => e.departmentName,
              },
              { key: 'des', header: 'Designation', render: (e) => e.designation },
              { key: 'j', header: 'Joined', render: (e) => formatDate(e.dateOfJoining) },
              {
                key: 'r',
                header: 'System roles',
                render: (e) => e.roles.map((r) => ROLE_NAMES[r]).join(', ') || '—',
              },
              {
                key: 's',
                header: 'Status',
                render: (e) => (
                  <StatusBadge
                    status={e.employmentStatus === 'exited' ? 'disabled' : e.employmentStatus}
                    label={humanize(e.employmentStatus)}
                  />
                ),
              },
            ]}
          />
        )}
      </Card>
      <EmployeeDialog
        employee={selected}
        canEdit={canAny(['employee:manage', 'payroll:manage'])}
        onClose={() => {
          setSelected(null);
        }}
        onSaved={() => {
          toast.success('Employee updated.');
          list.reload();
          summary.reload();
        }}
      />
    </>
  );
}

function EmployeeDialog({
  employee,
  canEdit,
  onClose,
  onSaved,
}: {
  employee: Employee | null;
  canEdit: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { can } = usePermissions();
  const departments = useApi(
    (s) => api('/departments', departmentListSchema, { signal: s }),
    [],
    employee !== null && can('employee:manage'),
  );
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (employee === null)
    return (
      <Modal open={false} title="" onClose={onClose}>
        {null}
      </Modal>
    );
  const start = () => {
    setV({
      departmentCode: employee.departmentCode,
      designation: employee.designation,
      employmentStatus: employee.employmentStatus,
      phone: employee.phone ?? '',
      dateOfJoining: employee.dateOfJoining ?? '',
      employmentType: employee.employmentType ?? '',
      emergencyContact: employee.emergencyContact ?? '',
      address: employee.address ?? '',
      salary:
        employee.monthlySalaryPaise != null
          ? String(Math.trunc(employee.monthlySalaryPaise / 100))
          : '',
      reason: '',
    });
    setEditing(true);
  };
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = { reason: (v.reason ?? '').trim() };
    if (can('employee:manage')) {
      for (const k of ['departmentCode', 'designation', 'employmentStatus'] as const)
        if (v[k]) body[k] = v[k];
    }
    for (const k of [
      'phone',
      'dateOfJoining',
      'employmentType',
      'emergencyContact',
      'address',
    ] as const)
      if (v[k]) body[k] = v[k];
    if (can('payroll:manage') && v.salary) {
      const p = parseRupeesToPaise(v.salary);
      if (p === null) {
        setError('Enter the salary in rupees.');
        setBusy(false);
        return;
      }
      body.monthlySalaryPaise = p;
    }
    try {
      await api(`/hr/employees/${employee.id}`, employeeSchema, { method: 'PATCH', body });
      setEditing(false);
      onSaved();
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  const set = (k: string) => (e: { target: { value: string } }) => {
    setV({ ...v, [k]: e.target.value });
  };
  return (
    <Modal
      open
      title={employee.fullName}
      onClose={() => {
        setEditing(false);
        onClose();
      }}
      wide
    >
      {editing ? (
        <form onSubmit={(e) => void submit(e)} className="stack">
          <div className="form-grid">
            {can('employee:manage') ? (
              <>
                <SelectInput
                  label="Department"
                  value={v.departmentCode ?? ''}
                  onChange={set('departmentCode')}
                  options={(departments.data?.items ?? []).map((d) => ({
                    value: d.code,
                    label: d.name,
                  }))}
                />
                <TextInput
                  label="Designation"
                  value={v.designation ?? ''}
                  onChange={set('designation')}
                />
                <SelectInput
                  label="Employment status"
                  value={v.employmentStatus ?? ''}
                  onChange={set('employmentStatus')}
                  options={['active', 'on_leave', 'exited'].map((s) => ({
                    value: s,
                    label: humanize(s),
                  }))}
                />
              </>
            ) : null}
            <TextInput label="Phone" value={v.phone ?? ''} onChange={set('phone')} />
            <TextInput
              label="Date of joining"
              type="date"
              value={v.dateOfJoining ?? ''}
              onChange={set('dateOfJoining')}
            />
            <SelectInput
              label="Employment type"
              placeholder="Not set"
              value={v.employmentType ?? ''}
              onChange={set('employmentType')}
              options={['permanent', 'contract', 'visiting', 'intern'].map((s) => ({
                value: s,
                label: humanize(s),
              }))}
            />
            <TextInput
              label="Emergency contact"
              value={v.emergencyContact ?? ''}
              onChange={set('emergencyContact')}
            />
            <TextInput label="Address" value={v.address ?? ''} onChange={set('address')} />
            {can('payroll:manage') ? (
              <TextInput
                label="Monthly salary (₹, payroll only)"
                inputMode="decimal"
                value={v.salary ?? ''}
                onChange={set('salary')}
              />
            ) : null}
          </div>
          <TextInput
            label="Reason for the change (audited)"
            required
            minLength={3}
            value={v.reason ?? ''}
            onChange={set('reason')}
          />
          {error ? <ErrorBanner message={error} /> : null}
          <div className="modal-footer">
            <Button
              onClick={() => {
                setEditing(false);
              }}
            >
              Back
            </Button>
            <Button type="submit" variant="primary" busy={busy}>
              Save
            </Button>
          </div>
        </form>
      ) : (
        <div className="stack">
          <DetailList
            items={[
              ['Employee no.', employee.employeeNo],
              ['Department', employee.departmentName],
              ['Designation', employee.designation],
              ['Status', humanize(employee.employmentStatus)],
              ['Email', employee.email ?? '—'],
              ['Phone', employee.phone ?? '—'],
              ['Joined', formatDate(employee.dateOfJoining)],
              [
                'Employment type',
                employee.employmentType ? humanize(employee.employmentType) : '—',
              ],
              ['Emergency contact', employee.emergencyContact ?? '—'],
              ['Address', employee.address ?? '—'],
              ...salaryRow(employee.monthlySalaryPaise),
            ]}
          />
          {canEdit ? (
            <div className="form-actions">
              <Button variant="primary" onClick={start}>
                Edit
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
}

/** The salary row only for callers whose response included the field (payroll managers). */
function salaryRow(value: number | null | undefined): [string, string][] {
  if (value === undefined) return [];
  return [['Monthly salary', value === null ? 'Not set' : formatPaise(value)]];
}
