import { expect, test, type Page } from '@playwright/test';

import { signIn, signOut, syntheticPatient } from './support';

/**
 * The outpatient journey through the real browser UI, every step by the role that owns it:
 * register → walk-in (check-in) → nurse vitals → consultation (notes, diagnosis, prescription,
 * lab order, follow-up) → dispensing → sample, results, verification by a second person → doctor
 * sees the result → invoice issued and paid → receipt → follow-up booked.
 */
test('outpatient journey from registration to payment and follow-up', async ({ page }) => {
  test.setTimeout(240_000);
  const name = syntheticPatient();
  const full = `${name.first} ${name.last}`;

  // 1–5. Reception registers the patient and checks them in as a walk-in with the doctor.
  await signIn(page, 'REC');
  await page.getByRole('link', { name: 'Patients', exact: true }).click();
  await page.getByRole('link', { name: 'Register patient' }).click();
  await page.getByLabel('First name').fill(name.first);
  await page.getByLabel('Last name').fill(name.last);
  await page.getByLabel('Date of birth').fill(name.dob);
  await page.getByLabel('Sex').selectOption('female');
  await page.getByRole('textbox', { name: 'Phone', exact: true }).fill(name.phone);
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(page.getByRole('heading', { name: full, level: 1 })).toBeVisible();

  // Registering the same person again is caught as a possible duplicate before anything is saved.
  await page.goto('/patients/new');
  await page.getByRole('textbox', { name: 'First name', exact: true }).fill(name.first);
  await page.getByRole('textbox', { name: 'Last name', exact: true }).fill(name.last);
  await page.getByLabel('Date of birth').fill(name.dob);
  await page.getByRole('combobox', { name: 'Sex', exact: true }).selectOption('female');
  await page.getByRole('textbox', { name: 'Phone', exact: true }).fill(name.phone);
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(page.getByText('Possible existing record.')).toBeVisible();
  await page.getByRole('link', { name: new RegExp(full) }).click();
  await expect(page.getByRole('heading', { name: full, level: 1 })).toBeVisible();
  const mrn = (await page.locator('.page-subtitle .mono').innerText()).trim();
  expect(mrn).toMatch(/\S+/);
  const patientUrl = page.url();
  await page.getByRole('button', { name: 'Walk-in visit' }).click();
  await selectContaining(page, 'Doctor', 'Demo Doctor');
  await page.getByRole('button', { name: 'Register walk-in' }).click();
  await expect(page.getByRole('heading', { name: 'Patient queue' })).toBeVisible();
  await page.getByRole('searchbox').fill(name.last);
  await expect(page.getByRole('row', { name: new RegExp(full) })).toBeVisible();
  await signOut(page);

  // Administrator assigns the nurse to today's session of the demo doctor.
  await signIn(page, 'ADM');
  await page.getByRole('link', { name: 'Nursing sessions', exact: true }).click();
  await page
    .getByRole('combobox', { name: 'Nurse', exact: true })
    .selectOption({ label: 'Demo Nurse' });
  await page
    .getByRole('combobox', { name: 'Doctor', exact: true })
    .selectOption({ label: 'Demo Doctor' });
  await page.getByRole('combobox', { name: 'Session', exact: true }).selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Assign' }).click();
  // Already assigned on an earlier run today is fine.
  await expect(page.getByText(/Nurse assigned\.|already assigned/)).toBeVisible();
  await signOut(page);

  // 11. Nurse records vitals from their queue.
  await signIn(page, 'NUR');
  await page.goto('/queue');
  await page.getByRole('searchbox').fill(name.last);
  await page
    .getByRole('row', { name: new RegExp(full) })
    .getByRole('link', { name: 'Record vitals' })
    .click();
  await page.getByLabel('BP systolic (mmHg)').fill('124');
  await page.getByLabel('BP diastolic (mmHg)').fill('82');
  await page.getByLabel('Pulse (/min)').fill('76');
  await page.getByLabel('Temperature (°C)').fill('37.1');
  await page.getByLabel('SpO₂ (%)').fill('98');
  await page.getByRole('button', { name: 'Save vital signs' }).click();
  await expect(page.getByText('Vital signs recorded.')).toBeVisible();
  await signOut(page);

  // 6–10. Doctor opens the patient, reviews history and documents the consultation.
  await signIn(page, 'DOC');
  await page.goto('/queue');
  await page.getByRole('searchbox').fill(name.last);
  await page
    .getByRole('row', { name: new RegExp(full) })
    .getByRole('button', { name: 'Start consultation' })
    .click();
  await expect(page.getByRole('heading', { name: /Consultation/ })).toBeVisible();
  await page.getByRole('tab', { name: 'Patient history' }).click();
  await expect(page.getByText('124/82')).toBeVisible();
  await page.getByRole('tab', { name: 'Notes & diagnoses' }).click();
  await page
    .getByRole('textbox', { name: 'Note', exact: true })
    .fill('Synthetic test note: fever for two days.');
  await page.getByRole('button', { name: 'Save note' }).click();
  await expect(page.getByText('Synthetic test note: fever for two days.')).toBeVisible();
  await page
    .getByRole('textbox', { name: 'Diagnosis', exact: true })
    .fill('Viral fever (synthetic)');
  await page.getByRole('button', { name: 'Add diagnosis' }).click();
  await expect(page.locator('li', { hasText: 'Viral fever (synthetic)' })).toBeVisible();
  await page.getByRole('tab', { name: /Orders/ }).click();
  await page.getByRole('button', { name: 'New prescription' }).click();
  await page.getByLabel('Find medicine (brand or ingredient)').fill('Paracip 500');
  await page
    .getByRole('button', { name: /Paracip 500/ })
    .first()
    .click();
  await page.getByRole('textbox', { name: 'Dose', exact: true }).fill('1 tablet');
  await page.getByRole('textbox', { name: 'Frequency', exact: true }).fill('three times daily');
  await page.getByLabel(/Quantity/).fill('9');
  await page.getByRole('button', { name: 'Issue prescription' }).click();
  await expect(page.getByText('Prescription issued.')).toBeVisible();
  await selectContaining(page, 'Test', 'Complete blood count');
  await page.getByRole('button', { name: 'Order test' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Order' }).click();
  await expect(page.getByText('Test ordered.')).toBeVisible();
  await page
    .getByRole('textbox', { name: 'Reason', exact: true })
    .fill('Review blood count (synthetic)');
  await page.getByRole('button', { name: 'Recommend follow-up' }).click();
  await expect(page.getByText(/Follow-up recommended/)).toBeVisible();
  const consultationUrl = page.url();
  await page.getByRole('button', { name: 'Complete consultation' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Complete' }).click();
  await expect(page.getByText('Consultation completed.')).toBeVisible();
  await signOut(page);

  // 12–13. Pharmacist dispenses (first-expiry-first-out, stock checked by the server).
  await signIn(page, 'PHA');
  await page.getByRole('link', { name: 'Prescriptions', exact: true }).click();
  await page.getByRole('searchbox').fill(name.last);
  await page.getByRole('row', { name: new RegExp(full) }).click();
  await page.getByLabel(/I have checked the batch expiry dates/).check();
  await page.getByRole('button', { name: 'Dispense', exact: true }).click();
  await expect(page.getByText(/Stock and the invoice were updated/)).toBeVisible();
  await signOut(page);

  // 14–15. Laboratory: collect, process, enter results (technician) …
  await signIn(page, 'LAB');
  await page.getByRole('link', { name: 'Worklist', exact: true }).click();
  await page.getByRole('searchbox').fill(name.last);
  await page.getByRole('row', { name: new RegExp(full) }).click();
  await page.getByLabel('Sample barcode / identifier').fill(`SYN-${String(Date.now()).slice(-8)}`);
  await page.getByRole('button', { name: 'Record collection' }).click();
  await page.getByRole('button', { name: 'Start processing' }).click();
  await page.getByLabel('Haemoglobin').fill('13.5');
  await page.getByLabel('Total WBC count').fill('7200');
  await page.getByLabel('Platelet count').fill('250000');
  await page.getByRole('button', { name: 'Save results' }).click();
  await expect(page.getByText('You entered these results.')).toBeVisible();
  const labUrl = page.url();
  await signOut(page);
  // … and a different person verifies.
  await signIn(page, 'SA');
  await page.goto(labUrl);
  await page.getByRole('button', { name: 'Verify and publish' }).click();
  await expect(page.getByText('Verified results')).toBeVisible();
  await signOut(page);

  // 16. The doctor sees the verified result in the patient's record.
  await signIn(page, 'DOC');
  await page.goto(consultationUrl);
  await page.getByRole('tab', { name: 'Patient history' }).click();
  await expect(page.getByText('Verified laboratory results')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Haemoglobin' })).toBeVisible();
  await signOut(page);

  // 17–19. Billing: invoice with consultation, medicine and test charges; issue, pay, receipt.
  await signIn(page, 'REC');
  await page.goto(patientUrl);
  await page.getByRole('tab', { name: 'Invoices' }).click();
  await page.getByRole('row').nth(1).click();
  await expect(page.getByRole('cell', { name: /Paracip/ })).toBeVisible();
  await expect(page.getByRole('cell', { name: /Complete blood count/ })).toBeVisible();
  await page.getByRole('button', { name: 'Issue invoice' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Issue' }).click();
  await expect(page.getByText('Invoice issued.')).toBeVisible();
  await page.getByRole('combobox', { name: 'Method', exact: true }).selectOption('upi');
  await page.getByLabel(/Reference/).fill('SYNTHETIC-UPI-REF');
  await page.getByRole('button', { name: 'Record payment' }).click();
  await expect(page.getByText(/Payment recorded: receipt/)).toBeVisible();
  await expect(page.locator('.page-subtitle')).toContainText('Paid');
  await page.getByRole('row').filter({ hasText: 'UPI' }).getByRole('link').click();
  await expect(page.getByText('Payment receipt')).toBeVisible();

  // 20. Reception books the recommended follow-up.
  await page.getByRole('link', { name: 'Follow-ups', exact: true }).click();
  await page
    .getByRole('row', { name: new RegExp(full) })
    .getByRole('link', { name: 'Book' })
    .click();
  await selectContaining(page, 'Doctor', 'Demo Doctor');
  await page.getByRole('textbox', { name: 'Date', exact: true }).fill(await futureDate(page, 8));
  await page.getByRole('radio').first().click();
  await page.getByRole('button', { name: 'Confirm booking' }).click();
  await expect(page.getByText(/^Booked /)).toBeVisible();
  await page.goto('/follow-ups');
  await page.getByRole('searchbox').fill(name.last);
  await expect(page.getByRole('row', { name: new RegExp(full) })).toHaveCount(0);
});

async function selectContaining(page: Page, label: string, text: string): Promise<void> {
  const select = page.getByRole('combobox', { name: label, exact: true });
  await expect(select.locator('option', { hasText: text }).first()).toBeAttached();
  const options = await select.locator('option').allInnerTexts();
  const found = options.find((o) => o.includes(text));
  if (!found) throw new Error(`${text} missing from ${label}`);
  await select.selectOption({ label: found });
}

async function futureDate(page: Page, days: number): Promise<string> {
  return page.evaluate((d) => {
    const t = new Date(Date.now() + d * 86_400_000);
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(t);
  }, days);
}
