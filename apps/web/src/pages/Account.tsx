import { ROLE_NAMES } from '@hospitalos/contracts';
import { z } from 'zod';

import { api } from '../lib/api';
import { useAction } from '../lib/useApi';
import { useSession, useUser } from '../session/session';
import { Button, Card, DetailList, ErrorBanner, PageHeader } from '../ui/core';
import { useToast } from '../ui/toast';

import { ChangePasswordForm } from './auth/ChangePassword';

export default function Account() {
  const user = useUser();
  const { signOut } = useSession();
  const toast = useToast();
  const everywhere = useAction();

  return (
    <>
      <PageHeader title="Your account" subtitle="Profile, password and sessions" />
      <div className="grid-2">
        <Card title="Profile">
          <DetailList
            items={[
              ['Name', user.fullName],
              ['Username', user.username],
              ['Employee number', user.employeeNo],
              ['Department', user.departmentCode],
              ['Designation', user.designation],
              ['Roles', user.roles.map((r) => ROLE_NAMES[r]).join(', ')],
              ['Permissions', `${user.permissions.length} granted by your roles`],
            ]}
          />
          <p className="muted">
            Profile details are maintained by HR. Ask them to correct anything wrong.
          </p>
        </Card>
        <Card title="Change password">
          <ChangePasswordForm
            forced={false}
            onDone={() => {
              toast.success('Password changed. Your other sessions were signed out.');
            }}
          />
        </Card>
        <Card title="Sessions">
          <p>
            Sign out on every computer and phone where you are signed in, for example if you forgot
            to sign out on a shared workstation.
          </p>
          {everywhere.error ? <ErrorBanner message={everywhere.error} /> : null}
          <Button
            variant="danger"
            busy={everywhere.busy}
            onClick={() =>
              void everywhere
                .run(() =>
                  api('/auth/sessions/logout-all', z.object({ sessionsEnded: z.number() }), {
                    method: 'POST',
                  }),
                )
                .then((ok) => (ok ? signOut() : undefined))
            }
          >
            Sign out everywhere
          </Button>
        </Card>
      </div>
    </>
  );
}
