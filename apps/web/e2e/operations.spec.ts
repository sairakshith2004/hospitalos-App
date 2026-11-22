import { expect, test, type Page } from '@playwright/test';

import { signIn, signOut, syntheticPatient } from './support';

const exact = (name: string) => ({ name, exact: true });

async function selectContaining(page: Page, label: string, text: string): Promise<void> {
  const select = page.getByRole('combobox', exact(label));
  await expect(select.locator('option', { hasText: text }).first()).toBeAttached();
  const options = await select.locator('option').allInnerTexts();
  const found = options.find((o) => o.includes(text));
  if (!found) throw new Error(`${text} missing from ${label}`);
  await select.selectOption({ label: found });
}

test('finance: a discount requested by reception is approved by finance on the approvals page', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const p = syntheticPatient();
  await signIn(page, 'REC');
  await page.goto('/patients/new');
  await page.getByRole('textbox', exact('First name')).fill(p.first);
  await page.getByRole('textbox', exact('Last name')).fill(p.last);
  await page.getByLabel('Date of birth').fill(p.dob);
  await page.getByRole('combobox', exact('Sex')).selectOption('male');
  await page.getByRole('textbox', exact('Phone')).fill(p.phone);
  await page.getByRole('button', exact('Register')).click();
  await page.getByRole('button', exact('Walk-in visit')).click();
  await selectContaining(page, 'Doctor', 'Demo Doctor');
  await page.getByRole('button', exact('Register walk-in')).click();
  await expect(page.getByRole('heading', { name: 'Patient queue' })).toBeVisible();
  await page.goto('/billing');
  await page.getByRole('searchbox').fill(p.last);
  await page.getByRole('row', { name: new RegExp(p.last) }).click();
  await page.getByRole('button', exact('Request discount')).click();
  await page.getByRole('textbox', exact('Amount (₹)')).fill('50');
  await page.getByRole('textbox', { name: /Reason/ }).fill('Staff family (synthetic)');
  await page.getByRole('button', exact('Send for approval')).click();
  await expect(page.getByText(/Discount requested/)).toBeVisible();
  const invoiceUrl = page.url();
  await signOut(page);

  await signIn(page, 'FIN');
  await page.getByRole('link', exact('Approvals')).click();
  const row = page.getByRole('row', { name: new RegExp(p.last) });
  await row.getByRole('button', exact('Approve')).click();
  await page.getByRole('dialog').getByRole('button', exact('Approve')).click();
  await expect(page.getByText('Discount approved.')).toBeVisible();
  await page.goto(invoiceUrl);
  await expect(page.getByText('₹50.00').first()).toBeVisible();
});

test('inventory: purchase request → approval by the administrator → goods receipt → stock visible', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const tag = Date.now().toString(36).toUpperCase().slice(-6);
  await signIn(page, 'INV');
  await page.getByRole('link', exact('Suppliers')).click();
  await page.getByRole('button', exact('New supplier')).click();
  await page.getByRole('textbox', exact('Name')).fill(`Synthetic Supplies ${tag}`);
  await page.getByRole('button', exact('Save')).click();
  await expect(page.getByText('Supplier saved.')).toBeVisible();
  await page.getByRole('link', exact('Stock')).click();
  await page.getByRole('button', exact('New item')).click();
  await page.getByRole('textbox', exact('SKU')).fill(`GEN-E2E-${tag}`);
  await page
    .getByRole('textbox', exact('Name (brand for medicines)'))
    .fill(`Synthetic gloves ${tag}`);
  await page.getByRole('button', exact('Add item')).click();
  await expect(page.getByRole('heading', { name: `Synthetic gloves ${tag}` })).toBeVisible();
  await page.getByRole('link', exact('Purchase orders')).click();
  await page.getByRole('button', exact('New purchase request')).click();
  await selectContaining(page, 'Supplier', `Synthetic Supplies ${tag}`);
  await selectContaining(page, 'Deliver to', 'Main store');
  await selectContaining(page, 'Item 1', `Synthetic gloves ${tag}`);
  await page.getByRole('spinbutton', exact('Quantity')).fill('40');
  await page.getByRole('textbox', exact('Unit cost (₹)')).fill('12.50');
  await page.getByRole('button', exact('Send for approval')).click();
  await expect(page.getByText('Purchase request sent for approval.')).toBeVisible();
  await signOut(page);

  await signIn(page, 'ADM');
  await page.getByRole('link', exact('Purchase orders')).click();
  await page.getByRole('searchbox').fill(tag);
  await page
    .getByRole('row', { name: new RegExp(tag) })
    .getByRole('button', exact('Approve'))
    .click();
  await page.getByRole('dialog').getByRole('button', exact('Approve')).click();
  await expect(page.getByText('Purchase order approved.')).toBeVisible();
  await signOut(page);

  await signIn(page, 'INV');
  await page.getByRole('link', exact('Purchase orders')).click();
  await page.getByRole('searchbox').fill(tag);
  await page
    .getByRole('row', { name: new RegExp(tag) })
    .getByRole('button', exact('Receive goods'))
    .click();
  await page.getByLabel(/Received quantity/).fill('40');
  await page.getByLabel(/Batch for/).fill(`GL-${tag}`);
  await page.getByLabel(/Sale price for/).fill('20');
  await page.getByRole('button', exact('Record goods receipt')).click();
  await expect(page.getByText(/Goods received: GRN/)).toBeVisible();
  await page.getByRole('link', exact('Stock')).click();
  await page.getByRole('searchbox').fill(tag);
  await expect(page.getByRole('row', { name: new RegExp(`40 piece`) })).toBeVisible();
});

test('people and communication: leave approval, a call request reaching the doctor, an enquiry with consent', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const year = 2030 + Math.floor(Math.random() * 60);
  await signIn(page, 'NUR');
  await page.getByRole('link', exact('Leave')).click();
  await page.getByRole('button', exact('Request leave')).click();
  await page.getByRole('textbox', exact('From')).fill(`${String(year)}-03-02`);
  await page.getByRole('textbox', exact('To')).fill(`${String(year)}-03-03`);
  await page.getByRole('textbox', exact('Reason')).fill('Family event (synthetic)');
  await page.getByRole('button', exact('Request')).click();
  await expect(page.getByText('Leave requested.')).toBeVisible();
  await page
    .getByRole('link', { name: /^Inbox/ })
    .first()
    .click();
  await page.getByRole('button', exact('New message')).click();
  await selectContaining(page, 'Add recipient', 'Demo Doctor');
  await page.getByRole('textbox', exact('Subject')).fill(`Bed review ${String(year)}`);
  await page.getByRole('textbox', exact('Message')).fill('Please review when free (synthetic).');
  await page.getByLabel(/This is a call request/).check();
  await page.getByRole('button', exact('Send')).click();
  await expect(page.getByText('Message sent.')).toBeVisible();
  await signOut(page);

  await signIn(page, 'HR');
  await page.getByRole('link', exact('Leave')).click();
  await page.getByRole('searchbox').fill('Demo Nurse');
  await page
    .getByRole('row', { name: new RegExp(String(year)) })
    .getByRole('button', exact('Approve'))
    .click();
  await page.getByRole('dialog').getByRole('button', exact('Approve')).click();
  await expect(page.getByText('Leave approved.')).toBeVisible();
  await signOut(page);

  await signIn(page, 'DOC');
  await expect(page.getByRole('link', { name: /Inbox, \d+ unread/ })).toBeVisible();
  await page.goto('/inbox/messages');
  await page.getByRole('row', { name: new RegExp(`Bed review ${String(year)}`) }).click();
  await expect(
    page.getByRole('heading', { name: new RegExp(`Call request: Bed review ${String(year)}`) }),
  ).toBeVisible();
  await signOut(page);

  await signIn(page, 'MKT');
  await page.getByRole('link', exact('Enquiries')).click();
  await page.getByRole('button', exact('New enquiry')).click();
  await page.getByRole('textbox', exact('Name')).fill(`Synthetic Enquirer ${String(year)}`);
  await page.getByRole('textbox', exact('Phone')).fill('9876500000');
  await page.getByRole('button', exact('Save')).click();
  await expect(page.getByText('Enquiry recorded.')).toBeVisible();
  await page.getByRole('row', { name: new RegExp(`Synthetic Enquirer ${String(year)}`) }).click();
  await page.getByRole('textbox', exact('Note')).fill('Called');
  await page.getByRole('combobox', exact('Contact outcome')).selectOption('reached');
  await page.getByRole('button', exact('Log follow-up')).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
    'not agreed to be contacted',
  );
});

test('administration pages show live server data', async ({ page }) => {
  await signIn(page, 'SA');
  await page.getByRole('link', exact('System health')).click();
  await expect(page.getByText('Migrations applied')).toBeVisible();
  await expect(page.getByText('Ready', { exact: true })).toBeVisible();
  await page.getByRole('link', exact('Roles & permissions')).click();
  await expect(page.getByText('11 roles · 88 permissions')).toBeVisible();
  await page.getByRole('link', exact('Hospital settings')).click();
  await expect(page.getByRole('heading', exact('Security'))).toBeVisible();
  await page.getByRole('link', exact('Audit log')).click();
  await expect(page.getByRole('cell', { name: /auth\.login/ }).first()).toBeVisible();
  await page.getByRole('link', exact('Operations report')).click();
  await expect(page.getByText('New registrations')).toBeVisible();
});
