import { expect, test } from '@playwright/test';

import { account, signIn, signOut } from './support';

test.describe('browser session security', () => {
  test('wrong password is refused with a generic message', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Username').fill(account('REC').username);
    await page.getByLabel('Password').fill('not-the-right-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toContainText('not correct');
  });

  test('a page reload keeps the session, and no token is readable by scripts or storage', async ({
    page,
    context,
  }) => {
    await signIn(page, 'REC');
    await page.reload();
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
    const exposed = await page.evaluate(() => ({
      cookie: document.cookie,
      local: JSON.stringify(window.localStorage),
      session: JSON.stringify(window.sessionStorage),
    }));
    expect(exposed.cookie).toBe('');
    expect(exposed.local).not.toMatch(/hos_(at|rt)_/);
    expect(exposed.session).not.toMatch(/hos_(at|rt)_/);
    const cookies = await context.cookies();
    const refresh = cookies.find((c) => c.name === 'hos_rt');
    expect(refresh?.httpOnly).toBe(true);
    expect(refresh?.sameSite).toBe('Strict');
    expect(refresh?.path).toBe('/api/v1/auth/web');
  });

  test('sign-out ends the session: reload shows the sign-in page', async ({ page }) => {
    await signIn(page, 'NUR');
    await signOut(page);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  });

  test('deep links work after sign-in and unknown pages say so', async ({ page }) => {
    await signIn(page, 'REC');
    await page.goto('/patients');
    await expect(page.getByRole('heading', { name: 'Patients', level: 1 })).toBeVisible();
    await page.goto('/no-such-screen');
    await expect(page.getByText('Page not found')).toBeVisible();
  });
});
