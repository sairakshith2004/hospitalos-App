import {
  messageListSchema,
  messageSchema,
  noticeListSchema,
  notificationListSchema,
  taskListSchema,
  taskSchema,
  userDirectorySchema,
} from '@hospitalos/contracts';
import { useState, type SyntheticEvent } from 'react';
import { z } from 'zod';

import { api, messageOf } from '../../lib/api';
import { formatDate, formatDateTime, humanize } from '../../lib/format';
import { Link, useRouter } from '../../lib/router';
import { useApi } from '../../lib/useApi';
import { usePermissions, useUser } from '../../session/session';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  EmptyState,
  ErrorBanner,
  PageHeader,
  SelectInput,
  Spinner,
  StatusBadge,
  TextArea,
  TextInput,
} from '../../ui/core';
import { Modal } from '../../ui/dialog';
import { Tabs } from '../../ui/tabs';
import { DataTable } from '../../ui/table';
import { useToast } from '../../ui/toast';

/** Internal inbox: staff messages and call requests, notifications, notices and tasks. Nothing is sent outside the hospital. */
export default function Inbox({ params }: { params: Record<string, string> }) {
  const { navigate } = useRouter();
  const tab = params.tab ?? 'messages';
  return (
    <>
      <PageHeader title="Inbox" />
      <Tabs
        tabs={[
          { id: 'messages', label: 'Messages' },
          { id: 'notifications', label: 'Notifications' },
          { id: 'notices', label: 'Notices' },
          { id: 'tasks', label: 'Tasks' },
        ]}
        active={tab}
        onChange={(t) => {
          navigate(`/inbox/${t}`, { replace: true });
        }}
      />
      {tab === 'messages' ? (
        <Messages />
      ) : tab === 'notifications' ? (
        <Notifications />
      ) : tab === 'notices' ? (
        <Notices />
      ) : (
        <Tasks />
      )}
    </>
  );
}

function Messages() {
  const { can } = usePermissions();
  const toast = useToast();
  const [box, setBox] = useState<'inbox' | 'sent'>('inbox');
  const [openId, setOpenId] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const list = useApi(
    (s) => api('/messages', messageListSchema, { query: { box }, signal: s }),
    [box],
  );
  const open = useApi(
    (s) => api(`/messages/${openId ?? ''}`, messageSchema, { signal: s }),
    [openId],
    openId !== null,
  );
  return (
    <div className="grid-2">
      <Card
        title={box === 'inbox' ? 'Received' : 'Sent'}
        actions={
          <>
            <Button
              variant={box === 'inbox' ? 'primary' : 'secondary'}
              onClick={() => {
                setBox('inbox');
              }}
            >
              Received
            </Button>
            <Button
              variant={box === 'sent' ? 'primary' : 'secondary'}
              onClick={() => {
                setBox('sent');
              }}
            >
              Sent
            </Button>
            {can('message:send') ? (
              <Button
                onClick={() => {
                  setComposing(true);
                }}
              >
                New message
              </Button>
            ) : null}
          </>
        }
      >
        {list.state === 'error' ? (
          <ErrorBanner message={list.error} onRetry={list.reload} />
        ) : list.data === undefined ? (
          <Spinner />
        ) : (
          <DataTable
            rows={list.data.items}
            rowKey={(m) => m.id}
            empty="No messages."
            onRowClick={(m) => {
              setOpenId(m.id);
            }}
            columns={[
              {
                key: 'u',
                header: '',
                width: '24px',
                render: (m) =>
                  box === 'inbox' && m.readAt === null ? (
                    <span className="badge badge-info" aria-label="Unread">
                      ●
                    </span>
                  ) : null,
              },
              {
                key: 'w',
                header: box === 'inbox' ? 'From' : 'To',
                render: (m) =>
                  box === 'inbox' ? m.sender.name : m.recipients.map((r) => r.name).join(', '),
              },
              {
                key: 's',
                header: 'Subject',
                render: (m) => (
                  <>
                    {m.kind === 'call_request' ? <Badge tone="danger">Call request</Badge> : null}{' '}
                    {m.readAt === null && box === 'inbox' ? (
                      <strong>{m.subject}</strong>
                    ) : (
                      m.subject
                    )}
                  </>
                ),
              },
              { key: 't', header: 'Sent', render: (m) => formatDateTime(m.sentAt) },
            ]}
          />
        )}
      </Card>
      <Card title="Message">
        {openId === null ? (
          <EmptyState title="Select a message to read it." />
        ) : open.data === undefined ? (
          <Spinner />
        ) : (
          <div className="stack">
            <h3>
              {open.data.kind === 'call_request' ? 'Call request: ' : ''}
              {open.data.subject}
            </h3>
            <p className="muted">
              From {open.data.sender.name} to{' '}
              {open.data.recipients.map((r) => `${r.name}${r.readAt ? ' (read)' : ''}`).join(', ')}{' '}
              · {formatDateTime(open.data.sentAt)}
            </p>
            {open.data.patient ? (
              <p>
                Patient:{' '}
                <Link to={`/patients/${open.data.patient.id}`}>
                  {open.data.patient.name} · {open.data.patient.mrn}
                </Link>
              </p>
            ) : null}
            <p className="message-body">{open.data.body}</p>
          </div>
        )}
      </Card>
      <Compose
        open={composing}
        onClose={() => {
          setComposing(false);
        }}
        onSent={() => {
          toast.success('Message sent.');
          setBox('sent');
          list.reload();
        }}
      />
    </div>
  );
}

function Compose({
  open,
  onClose,
  onSent,
}: {
  open: boolean;
  onClose: () => void;
  onSent: () => void;
}) {
  const { can } = usePermissions();
  const me = useUser();
  const directory = useApi((s) => api('/directory', userDirectorySchema, { signal: s }), [], open);
  const [to, setTo] = useState<string[]>([]);
  const [pick, setPick] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [callRequest, setCallRequest] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const people = (directory.data?.items ?? []).filter((p) => p.id !== me.id);
  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/messages', messageSchema, {
        method: 'POST',
        body: {
          recipientIds: to,
          kind: callRequest ? 'call_request' : 'message',
          subject: subject.trim(),
          body: body.trim(),
        },
      });
      setTo([]);
      setSubject('');
      setBody('');
      setCallRequest(false);
      onSent();
      onClose();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} title="New message" onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="stack">
        <div className="toolbar">
          <SelectInput
            label="Add recipient"
            placeholder="Select a colleague…"
            value={pick}
            onChange={(e) => {
              const id = e.target.value;
              if (id && !to.includes(id)) setTo([...to, id]);
              setPick('');
            }}
            options={people.map((p) => ({
              value: p.id,
              label: `${p.fullName} (${p.departmentCode})`,
            }))}
          />
        </div>
        <div className="row-actions">
          {to.map((id) => (
            <Badge key={id} tone="info">
              {people.find((p) => p.id === id)?.fullName ?? id}{' '}
              <button
                type="button"
                className="link-btn"
                aria-label="Remove recipient"
                onClick={() => {
                  setTo(to.filter((x) => x !== id));
                }}
              >
                ×
              </button>
            </Badge>
          ))}
        </div>
        <TextInput
          label="Subject"
          required
          value={subject}
          onChange={(e) => {
            setSubject(e.target.value);
          }}
        />
        <TextArea
          label="Message"
          required
          rows={5}
          value={body}
          onChange={(e) => {
            setBody(e.target.value);
          }}
        />
        {can('call_request:create') ? (
          <Checkbox
            label="This is a call request (the recipient is notified as urgent)"
            checked={callRequest}
            onChange={(e) => {
              setCallRequest(e.target.checked);
            }}
          />
        ) : null}
        {error ? <ErrorBanner message={error} /> : null}
        <div className="modal-footer">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy} disabled={to.length === 0}>
            Send
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function Notifications() {
  const { navigate } = useRouter();
  const list = useApi((s) => api('/notifications', notificationListSchema, { signal: s }), []);
  const mark = async (id: string) => {
    await api('/notifications/read', z.undefined(), { method: 'POST', body: { id } });
    list.reload();
  };
  return (
    <Card
      title={list.data ? `${String(list.data.unread)} unread` : 'Notifications'}
      actions={
        list.data && list.data.unread > 0 ? (
          <Button onClick={() => void mark('all')}>Mark all read</Button>
        ) : undefined
      }
    >
      {list.state === 'error' ? (
        <ErrorBanner message={list.error} onRetry={list.reload} />
      ) : list.data === undefined ? (
        <Spinner />
      ) : (
        <DataTable
          rows={list.data.items}
          rowKey={(n) => n.id}
          empty="No notifications."
          onRowClick={(n) => {
            void mark(n.id).then(() => {
              if (n.link) navigate(n.link);
            });
          }}
          columns={[
            {
              key: 'u',
              header: '',
              width: '24px',
              render: (n) =>
                n.readAt === null ? (
                  <span className="badge badge-info" aria-label="Unread">
                    ●
                  </span>
                ) : null,
            },
            {
              key: 't',
              header: 'Notification',
              render: (n) => (n.readAt === null ? <strong>{n.title}</strong> : n.title),
            },
            { key: 'k', header: 'Type', render: (n) => humanize(n.kind.replace('.', '_')) },
            { key: 'at', header: 'When', render: (n) => formatDateTime(n.createdAt) },
          ]}
        />
      )}
    </Card>
  );
}

function Notices() {
  const { can } = usePermissions();
  const toast = useToast();
  const list = useApi((s) => api('/notices', noticeListSchema, { signal: s }), []);
  const [v, setV] = useState({ title: '', body: '', expiresOn: '' });
  const [error, setError] = useState<string | null>(null);
  const publish = async (e: SyntheticEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/notices', noticeListSchema, {
        method: 'POST',
        body: {
          title: v.title.trim(),
          body: v.body.trim(),
          ...(v.expiresOn ? { expiresOn: v.expiresOn } : {}),
        },
      });
      setV({ title: '', body: '', expiresOn: '' });
      toast.success('Notice published to all staff.');
      list.reload();
    } catch (err) {
      setError(messageOf(err));
    }
  };
  return (
    <div className="grid-2">
      <Card title="Hospital notices">
        {list.data === undefined ? (
          <Spinner />
        ) : list.data.items.length === 0 ? (
          <EmptyState title="No current notices." />
        ) : (
          <div className="stack">
            {list.data.items.map((n) => (
              <article key={n.id} className="record">
                <header className="record-header">
                  <strong>{n.title}</strong>
                  <span className="muted">
                    {n.publishedBy}, {formatDateTime(n.publishedAt)}
                    {n.expiresOn ? ` · until ${formatDate(n.expiresOn)}` : ''}
                  </span>
                </header>
                <p className="message-body">{n.body}</p>
              </article>
            ))}
          </div>
        )}
      </Card>
      {can('notice:publish') ? (
        <Card title="Publish a notice">
          <form onSubmit={(e) => void publish(e)} className="stack">
            <TextInput
              label="Title"
              required
              minLength={3}
              value={v.title}
              onChange={(e) => {
                setV({ ...v, title: e.target.value });
              }}
            />
            <TextArea
              label="Notice"
              required
              rows={5}
              value={v.body}
              onChange={(e) => {
                setV({ ...v, body: e.target.value });
              }}
            />
            <TextInput
              label="Show until (optional)"
              type="date"
              value={v.expiresOn}
              onChange={(e) => {
                setV({ ...v, expiresOn: e.target.value });
              }}
            />
            {error ? <ErrorBanner message={error} /> : null}
            <Button type="submit" variant="primary">
              Publish to all staff
            </Button>
          </form>
        </Card>
      ) : null}
    </div>
  );
}

function Tasks() {
  const { can } = usePermissions();
  const me = useUser();
  const toast = useToast();
  const list = useApi((s) => api('/tasks', taskListSchema, { signal: s }), []);
  const directory = useApi(
    (s) => api('/directory', userDirectorySchema, { signal: s }),
    [],
    can('message:send'),
  );
  const [v, setV] = useState({ title: '', details: '', assignedTo: '', dueDate: '' });
  const [error, setError] = useState<string | null>(null);
  const create = async (e: SyntheticEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api('/tasks', taskSchema, {
        method: 'POST',
        body: {
          title: v.title.trim(),
          assignedTo: v.assignedTo,
          ...(v.details ? { details: v.details } : {}),
          ...(v.dueDate ? { dueDate: v.dueDate } : {}),
        },
      });
      setV({ title: '', details: '', assignedTo: '', dueDate: '' });
      toast.success('Task assigned.');
      list.reload();
    } catch (err) {
      setError(messageOf(err));
    }
  };
  const update = async (id: string, status: string) => {
    try {
      await api(`/tasks/${id}`, taskSchema, { method: 'PATCH', body: { status } });
      list.reload();
    } catch (err) {
      toast.error(messageOf(err));
    }
  };
  return (
    <div className="grid-2">
      <Card title="My tasks and tasks I assigned">
        {list.data === undefined ? (
          <Spinner />
        ) : (
          <DataTable
            rows={list.data.items}
            rowKey={(t) => t.id}
            empty="No tasks."
            columns={[
              {
                key: 't',
                header: 'Task',
                render: (t) => (
                  <>
                    {t.title}
                    {t.details ? <div className="muted">{t.details}</div> : null}
                  </>
                ),
              },
              {
                key: 'a',
                header: 'Assigned',
                render: (t) =>
                  t.assignedTo.id === me.id
                    ? `From ${t.createdBy.name}`
                    : `To ${t.assignedTo.name}`,
              },
              {
                key: 'd',
                header: 'Due',
                render: (t) => (
                  <>
                    {formatDate(t.dueDate)}{' '}
                    {t.overdue ? <Badge tone="danger">Overdue</Badge> : null}
                  </>
                ),
              },
              {
                key: 's',
                header: 'Status',
                render: (t) => (
                  <StatusBadge
                    status={
                      t.status === 'open' ? 'pending' : t.status === 'done' ? 'completed' : t.status
                    }
                    label={humanize(t.status)}
                  />
                ),
              },
              {
                key: 'x',
                header: '',
                render: (t) => (
                  <div className="row-actions">
                    {t.assignedTo.id === me.id && t.status === 'open' ? (
                      <Button onClick={() => void update(t.id, 'in_progress')}>Start</Button>
                    ) : null}
                    {t.assignedTo.id === me.id &&
                    (t.status === 'open' || t.status === 'in_progress') ? (
                      <Button variant="primary" onClick={() => void update(t.id, 'done')}>
                        Done
                      </Button>
                    ) : null}
                    {t.createdBy.id === me.id && t.status !== 'done' && t.status !== 'cancelled' ? (
                      <Button variant="ghost" onClick={() => void update(t.id, 'cancelled')}>
                        Cancel
                      </Button>
                    ) : null}
                  </div>
                ),
              },
            ]}
          />
        )}
      </Card>
      {can('message:send') ? (
        <Card title="Assign a task">
          <form onSubmit={(e) => void create(e)} className="stack">
            <TextInput
              label="Task"
              required
              minLength={3}
              value={v.title}
              onChange={(e) => {
                setV({ ...v, title: e.target.value });
              }}
            />
            <SelectInput
              label="Assign to"
              required
              placeholder="Select…"
              value={v.assignedTo}
              onChange={(e) => {
                setV({ ...v, assignedTo: e.target.value });
              }}
              options={(directory.data?.items ?? []).map((p) => ({
                value: p.id,
                label: `${p.fullName}${p.id === me.id ? ' (me)' : ''}`,
              }))}
            />
            <TextInput
              label="Due"
              type="date"
              value={v.dueDate}
              onChange={(e) => {
                setV({ ...v, dueDate: e.target.value });
              }}
            />
            <TextArea
              label="Details"
              value={v.details}
              onChange={(e) => {
                setV({ ...v, details: e.target.value });
              }}
            />
            {error ? <ErrorBanner message={error} /> : null}
            <Button type="submit" variant="primary" disabled={!v.assignedTo}>
              Assign
            </Button>
          </form>
        </Card>
      ) : null}
    </div>
  );
}
