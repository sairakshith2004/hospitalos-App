import { ROLE_CODES, ROLE_PERMISSIONS } from '@hospitalos/contracts';
import { expect, test } from '@playwright/test';

import { ROUTES } from '../src/routes';

import { signIn } from './support';

/** Every role sees exactly the menu its canonical permissions unlock, and its dashboard loads. */
for (const role of ROLE_CODES) {
  test(`${role}: navigation matches permissions and the dashboard loads`, async ({ page }) => {
    await signIn(page, role);
    const held = new Set<string>(ROLE_PERMISSIONS[role]);
    const expected = ROUTES.filter(
      (r) => r.nav && (r.any.length === 0 || r.any.some((p) => held.has(p))),
    )
      .map((r) => r.nav?.label ?? '')
      .sort();
    const shown = (
      await page
        .getByRole('navigation', { name: 'Main navigation' })
        .getByRole('link')
        .allInnerTexts()
    )
      .map((t) => t.trim())
      .sort();
    expect(shown).toEqual(expected);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Good');
    await expect(page.locator('.alert-danger')).toHaveCount(0);

    // A screen outside the role is refused in the browser…
    const forbidden = ROUTES.find(
      (r) => r.any.length > 0 && !r.any.some((p) => held.has(p)) && !r.path.includes(':'),
    );
    if (forbidden) {
      await page.goto(forbidden.path);
      await expect(page.getByText('Not available for your role')).toBeVisible();
    }
  });
}
