import { hospitalSettingsSchema } from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';

import { api, messageOf } from '../../lib/api';
import { useApi } from '../../lib/useApi';
import { usePermissions } from '../../session/session';
import {
  Button,
  Card,
  DetailList,
  ErrorBanner,
  Notice,
  PageHeader,
  Spinner,
  TextInput,
  TextArea,
} from '../../ui/core';
import { useToast } from '../../ui/toast';

type S = Record<string, string>;

/** Hospital configuration. Operational and security settings are separate permissions; every change is audited with a reason. */
export default function Settings() {
  const { can, canAny } = usePermissions();
  const toast = useToast();
  const s = useApi((sig) => api('/admin/settings', hospitalSettingsSchema, { signal: sig }), []);
  if (s.state === 'error') return <ErrorBanner message={s.error} onRetry={s.reload} />;
  if (s.data === undefined) return <Spinner />;
  const d = s.data;
  return (
    <>
      <PageHeader title="Hospital settings" subtitle={`${d.timezone} · ${d.currency}`} />
      <div className="grid-2">
        <SettingsForm
          title="Operational"
          editable={canAny(['system_settings:manage', 'operational_settings:manage'])}
          path="/admin/settings/operational"
          fields={[
            ['name', 'Hospital name', d.name, 'text'],
            ['nearExpiryDays', 'Near-expiry alert (days)', String(d.nearExpiryDays), 'number'],
            [
              'prescriptionValidityDays',
              'Prescription validity (days)',
              String(d.prescriptionValidityDays),
              'number',
            ],
            [
              'careWindowBeforeDays',
              'Care window before (days)',
              String(d.careWindowBeforeDays),
              'number',
            ],
            [
              'careWindowAfterDays',
              'Care window after (days)',
              String(d.careWindowAfterDays),
              'number',
            ],
            ['followUpGraceDays', 'Follow-up grace (days)', String(d.followUpGraceDays), 'number'],
          ]}
          onSaved={() => {
            toast.success('Settings saved.');
            s.reload();
          }}
        />
        <SettingsForm
          title="Hospital profile (receipts)"
          editable={canAny(['system_settings:manage', 'operational_settings:manage'])}
          path="/admin/settings/operational"
          fields={[
            ['address', 'Address', d.address ?? '', 'text'],
            ['phone', 'Phone', d.phone ?? '', 'text'],
            ['email', 'Email', d.email ?? '', 'text'],
            ['registrationNo', 'Hospital registration no.', d.registrationNo ?? '', 'text'],
            ['gstin', 'GSTIN', d.gstin ?? '', 'text'],
            ['receiptFooter', 'Receipt footer', d.receiptFooter ?? '', 'text'],
          ]}
          onSaved={() => {
            toast.success('Hospital profile saved.');
            s.reload();
          }}
        />
        <PrivacyNotice
          version={d.privacyNoticeVersion}
          text={d.privacyNoticeText}
          editable={canAny(['system_settings:manage', 'operational_settings:manage'])}
          onSaved={() => {
            toast.success(
              'Privacy notice published. Registration now records acknowledgement of this version.',
            );
            s.reload();
          }}
        />
        <SettingsForm
          title="Security"
          editable={can('security_settings:manage')}
          path="/admin/settings/security"
          fields={[
            [
              'accessTokenMinutes',
              'Access token lifetime (5–15 min)',
              String(d.accessTokenMinutes),
              'number',
            ],
            [
              'sessionIdleMinutes',
              'Idle sign-out (5–60 min)',
              String(d.sessionIdleMinutes),
              'number',
            ],
            [
              'sessionAbsoluteHours',
              'Maximum session (1–12 h)',
              String(d.sessionAbsoluteHours),
              'number',
            ],
            [
              'loginLockoutFailures',
              'Failed sign-ins before lockout (3–10)',
              String(d.loginLockoutFailures),
              'number',
            ],
            [
              'loginLockoutMinutes',
              'Lockout duration (5–60 min)',
              String(d.loginLockoutMinutes),
              'number',
            ],
          ]}
          onSaved={() => {
            toast.success('Security settings saved. They apply to new sign-ins and requests.');
            s.reload();
          }}
        />
      </div>
    </>
  );
}

function SettingsForm({
  title,
  editable,
  path,
  fields,
  onSaved,
}: {
  title: string;
  editable: boolean;
  path: string;
  fields: readonly [string, string, string, 'text' | 'number'][];
  onSaved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState<S>({});
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body: Record<string, unknown> = { reason: reason.trim() };
    for (const [k, , initial, type] of fields) {
      const value = v[k] ?? initial;
      if (value !== initial) body[k] = type === 'number' ? Number(value) : value.trim();
    }
    try {
      await api(path, hospitalSettingsSchema, { method: 'PATCH', body });
      setEditing(false);
      setReason('');
      onSaved();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card
      title={title}
      actions={
        editable && !editing ? (
          <Button
            onClick={() => {
              setV({});
              setEditing(true);
            }}
          >
            Edit
          </Button>
        ) : undefined
      }
    >
      {editing ? (
        <form onSubmit={(e) => void submit(e)} className="stack">
          <div className="form-grid">
            {fields.map(([k, label, initial, type]) => (
              <TextInput
                key={k}
                label={label}
                type={type}
                value={v[k] ?? initial}
                onChange={(e) => {
                  setV({ ...v, [k]: e.target.value });
                }}
              />
            ))}
          </div>
          <TextInput
            label="Reason for the change (audited)"
            required
            minLength={3}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
            }}
          />
          {error ? <ErrorBanner message={error} /> : null}
          <div className="form-actions">
            <Button
              onClick={() => {
                setEditing(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" busy={busy}>
              Save
            </Button>
          </div>
        </form>
      ) : (
        <>
          <DetailList items={fields.map(([, label, value]) => [label, value])} />
          {!editable ? <Notice>Your role can view but not change these settings.</Notice> : null}
        </>
      )}
    </Card>
  );
}

function PrivacyNotice({
  version,
  text,
  editable,
  onSaved,
}: {
  version: string | null;
  text: string | null;
  editable: boolean;
  onSaved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState({ version: '', text: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/admin/settings/operational', hospitalSettingsSchema, {
        method: 'PATCH',
        body: {
          privacyNotice: { version: v.version.trim(), text: v.text.trim() },
          reason: v.reason.trim(),
        },
      });
      setEditing(false);
      onSaved();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card
      title="Patient privacy notice"
      actions={
        editable && !editing ? (
          <Button
            onClick={() => {
              setV({ version: '', text: text ?? '', reason: '' });
              setEditing(true);
            }}
          >
            {version ? 'Publish new version' : 'Publish notice'}
          </Button>
        ) : undefined
      }
    >
      {editing ? (
        <form onSubmit={(e) => void submit(e)} className="stack">
          <Notice>
            Use the wording approved by the hospital's privacy officer / legal counsel. Reception
            shows it at registration and records the patient's acknowledgement of this version.
          </Notice>
          <TextInput
            label="Version"
            required
            placeholder="e.g. 2026-12"
            value={v.version}
            onChange={(e) => {
              setV({ ...v, version: e.target.value });
            }}
          />
          <TextArea
            label="Notice text"
            required
            rows={8}
            value={v.text}
            onChange={(e) => {
              setV({ ...v, text: e.target.value });
            }}
          />
          <TextInput
            label="Reason (audited)"
            required
            minLength={3}
            value={v.reason}
            onChange={(e) => {
              setV({ ...v, reason: e.target.value });
            }}
          />
          {error ? <ErrorBanner message={error} /> : null}
          <div className="form-actions">
            <Button
              onClick={() => {
                setEditing(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" busy={busy}>
              Publish
            </Button>
          </div>
        </form>
      ) : version ? (
        <div className="stack">
          <p>
            <strong>Version {version}</strong>
          </p>
          <p className="message-body">{text}</p>
        </div>
      ) : (
        <Notice tone="warning">
          No privacy notice is published. Publish the hospital-approved notice before registering
          real patients.
        </Notice>
      )}
    </Card>
  );
}
