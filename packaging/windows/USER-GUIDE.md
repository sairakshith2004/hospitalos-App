# HospitalOS user guide

Sign in with your username and password. The left menu shows only what your role may use; the
server checks every action again. Sessions end after 30 minutes of inactivity. Use **Sign out**
(top-right) on shared computers. The search box at the top finds patients by name, phone or MRN.

## 10-minute outpatient demonstration

1. **Reception (`demo-rec`)** — _Patients → Register patient_. Fill in name, date of birth, sex and
   phone; **Register**. The patient gets an MRN. If HospitalOS warns about a possible duplicate,
   open the match or confirm they are different people.
2. On the patient page choose **Walk-in visit** and pick _Demo Doctor_ (or **Book appointment** for
   a later slot, then **Check in** on the day under _Appointments_). The patient appears in _Queue_.
3. **Nurse (`demo-nur`)** (optional) — an administrator first assigns the nurse under _Nursing
   sessions_; then _Queue → Record vitals_.
4. **Doctor (`demo-doc`)** — _Queue → Start consultation_. Review _Patient history_, add notes and a
   diagnosis, then on _Orders_: **New prescription** (search a medicine, dose, frequency, quantity),
   **Order test**, **Recommend follow-up**. **Complete consultation**.
5. **Pharmacist (`demo-pha`)** — _Prescriptions_, open the patient, tick the expiry check,
   **Dispense**. Stock drops (earliest expiry first) and the medicine is added to the invoice.
6. **Laboratory (`demo-lab`)** — _Worklist_, open the order, record the sample barcode,
   **Start processing**, enter results, **Save results**. A **different person** (`demo-sa`)
   opens the same order and **Verify and publish**. The doctor is notified and sees the result in
   _Patient history_.
7. **Reception or Finance** — patient page → _Invoices_ → open → **Issue invoice** →
   **Record payment** (cash/card/UPI/bank) → open the receipt → **Print receipt**.
8. **Reception** — _Follow-ups_ → **Book** → choose date and time → **Confirm booking**.

## By role

- **Receptionist:** Patients, Appointments, Queue, Follow-ups, Invoices (issue, payment, discount
  request), Enquiries, Inbox.
- **Doctor:** Queue, consultations, prescriptions, lab orders, follow-ups, patient history, Inbox.
- **Nurse:** Queue (vitals), Nursing sessions, Inbox.
- **Pharmacist:** Prescriptions, dispensing, Stock, Transfers, Invoices.
- **Laboratory Technician:** Worklist, samples, results, verification (not of your own results).
- **Finance:** Invoices, Approvals (discounts, refunds, corrections), Expenses, Finance report.
- **Hospital Administrator:** Dashboard, Appointments, Queue, Approvals, Purchase order approval,
  Staff accounts, Doctors & schedules, Service prices, Settings, Departments, Reports, Audit log.
- **HR / Inventory / Marketing:** Staff directory, attendance, leave, payroll · Stock, purchase
  orders, suppliers, equipment · Enquiries, campaigns.
- **Everyone:** Inbox (messages, notifications, notices, tasks), Leave requests, Your account
  (change password, sign out everywhere).

## Planned (not in this version)

Video meetings, break-glass emergency access, day close, pharmacy returns, and email/SMS to
patients. The dashboard lists these so nobody mistakes them for hidden features.
