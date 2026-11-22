import { readFileSync } from 'node:fs';

import { expect, type Page } from '@playwright/test';
import { z } from 'zod';

export type Role =
  'SA' | 'ADM' | 'REC' | 'DOC' | 'NUR' | 'PHA' | 'LAB' | 'FIN' | 'HR' | 'INV' | 'MKT';

export function account(role: Role): { username: string; password: string } {
  const file = process.env.HOS_E2E_ACCOUNTS;
  if (!file) throw new Error('global setup did not run');
  const all = z
    .record(z.string(), z.object({ username: z.string(), password: z.string() }))
    .parse(JSON.parse(readFileSync(file, 'utf8')));
  const a = all[role];
  if (!a) throw new Error(`no account for ${role}`);
  return a;
}

export async function signIn(page: Page, role: Role): Promise<void> {
  const a = account(role);
  await page.goto('/');
  await page.getByLabel('Username').fill(a.username);
  await page.getByLabel('Password').fill(a.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
}

export async function signOut(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
}

/** A synthetic patient identity unique to this run (random letters and date of birth). */
export function syntheticPatient(): { first: string; last: string; dob: string; phone: string } {
  const letters = (n: number) =>
    Array.from({ length: n }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join(
      '',
    );
  const year = 1950 + Math.floor(Math.random() * 50);
  const month = String(1 + Math.floor(Math.random() * 12)).padStart(2, '0');
  const day = String(1 + Math.floor(Math.random() * 28)).padStart(2, '0');
  return {
    first: `Synth${letters(4)}`,
    last: `Testcase${letters(6)}`,
    dob: `${String(year)}-${month}-${day}`,
    phone: `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`,
  };
}
