import { inboxCountsSchema } from '@hospitalos/contracts';
import { useEffect } from 'react';

import { api } from '../lib/api';
import { Link } from '../lib/router';
import { useApi } from '../lib/useApi';

import { Icon } from './icons';

/** Unread messages + notifications from the server, refreshed every minute. */
export function NotificationBell() {
  const counts = useApi((s) => api('/inbox/counts', inboxCountsSchema, { signal: s }), []);
  useEffect(() => {
    const t = window.setInterval(counts.reload, 60_000);
    return () => {
      window.clearInterval(t);
    };
  }, [counts.reload]);
  const unread = (counts.data?.unreadMessages ?? 0) + (counts.data?.unreadNotifications ?? 0);
  return (
    <Link
      to={
        unread > 0 && (counts.data?.unreadNotifications ?? 0) > 0
          ? '/inbox/notifications'
          : '/inbox/messages'
      }
      className="icon-btn notif-btn"
      aria-label={unread > 0 ? `Inbox, ${String(unread)} unread` : 'Inbox'}
      title="Inbox"
    >
      <Icon name="bell" />
      {unread > 0 ? (
        <span className="notif-count" aria-hidden="true">
          {unread > 99 ? '99+' : unread}
        </span>
      ) : null}
    </Link>
  );
}
