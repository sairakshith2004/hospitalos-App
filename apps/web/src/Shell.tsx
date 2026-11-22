import { ROLE_NAMES, type RoleCode } from '@hospitalos/contracts';
import { Suspense, useState, type SyntheticEvent, type ReactNode } from 'react';

import { Link, matchPath, useRouter } from './lib/router';
import { NAV_SECTIONS, ROUTES } from './routes';
import { usePermissions, useSession, useUser } from './session/session';
import { Badge, EmptyState, Spinner } from './ui/core';
import { Icon } from './ui/icons';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { NotificationBell } from './ui/NotificationBell';

/** Sidebar + header + routed page. Only the screens the user's permissions unlock are listed. */
export function Shell() {
  const user = useUser();
  const { state, signOut } = useSession();
  const { canAny, can } = usePermissions();
  const { location, navigate } = useRouter();
  const [search, setSearch] = useState('');

  const visible = ROUTES.filter((r) => canAny(r.any));
  const match = (() => {
    for (const r of ROUTES) {
      const params = matchPath(r.path, location.path);
      if (params) return { route: r, params };
    }
    return null;
  })();

  const hospital = state.status === 'signed-in' ? state.hospital : null;
  const roleNames = user.roles.map((r: RoleCode) => ROLE_NAMES[r]).join(', ');

  const onSearch = (e: SyntheticEvent) => {
    e.preventDefault();
    const q = search.trim();
    if (q.length >= 2) navigate(`/patients?q=${encodeURIComponent(q)}`);
  };

  let content: ReactNode;
  if (match === null) {
    content = (
      <EmptyState title="Page not found">
        The address does not match any HospitalOS screen.
      </EmptyState>
    );
  } else if (!canAny(match.route.any)) {
    content = (
      <EmptyState title="Not available for your role">
        Your account does not include access to this screen. Ask an administrator if you need it.
      </EmptyState>
    );
  } else {
    const Page = match.route.page;
    content = (
      <ErrorBoundary key={location.path}>
        <Suspense fallback={<Spinner />}>
          <Page params={match.params} />
        </Suspense>
      </ErrorBoundary>
    );
  }

  return (
    <div className="app">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <aside className="sidebar">
        <div className="sidebar-brand">
          <span className="brand-mark" aria-hidden="true" />
          <div>
            <strong>HospitalOS</strong>
            <span>{hospital?.name ?? 'Hospital workstation'}</span>
          </div>
        </div>
        <nav aria-label="Main navigation">
          {NAV_SECTIONS.map((section) => {
            const items = visible.filter((r) => r.nav?.section === section);
            if (items.length === 0) return null;
            return (
              <div key={section} className="nav-section">
                <p className="nav-heading">{section}</p>
                <ul>
                  {items.map((r) => {
                    const active =
                      r.path === '/' ? location.path === '/' : location.path.startsWith(r.path);
                    return (
                      <li key={r.path}>
                        <Link
                          to={r.path}
                          className={`nav-link${active ? ' active' : ''}`}
                          aria-current={active ? 'page' : undefined}
                        >
                          <Icon name={r.nav?.icon ?? 'home'} />
                          <span>{r.nav?.label}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </nav>
      </aside>
      <div className="main-col">
        <header className="topbar">
          {can('patient:read_demographics') ? (
            <form className="topbar-search" role="search" onSubmit={onSearch}>
              <Icon name="search" />
              <label htmlFor="global-search" className="sr-only">
                Find a patient by name, phone or MRN
              </label>
              <input
                id="global-search"
                className="input"
                placeholder="Find patient: name, phone or MRN"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                }}
              />
            </form>
          ) : (
            <span />
          )}
          <div className="topbar-right">
            {user.isDemo ? <Badge tone="warning">DEMO DATA</Badge> : null}
            <NotificationBell />
            <Link to="/account" className="user-chip" aria-label="Your account">
              <span className="avatar" aria-hidden="true">
                {user.fullName
                  .split(' ')
                  .map((p) => p.charAt(0))
                  .slice(0, 2)
                  .join('')}
              </span>
              <span className="user-meta">
                <strong>{user.fullName}</strong>
                <span>
                  {roleNames} · {user.departmentCode}
                </span>
              </span>
            </Link>
            <button
              type="button"
              className="icon-btn"
              aria-label="Sign out"
              title="Sign out"
              onClick={() => void signOut()}
            >
              <Icon name="logout" />
            </button>
          </div>
        </header>
        <main id="main" className="content" tabIndex={-1}>
          {content}
        </main>
      </div>
    </div>
  );
}
