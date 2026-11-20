# Demonstration logins

**Synthetic data only.** Demo accounts exist only in the demonstration database (`setup.bat
--existing-postgres` without `--mode server`). The server refuses demo accounts in production.

## Getting the passwords

There are **no default passwords**. During `setup.bat` in demo mode, HospitalOS creates one account
per role, gives each a **random** password and prints the list **once**, for example:

```
Demo accounts (synthetic, development only). Shown once; not stored anywhere:
  SA   demo-sa    <random password>
  ADM  demo-adm   <random password>
  ...
```

Copy them to a safe place for the demonstration. To issue new random passwords later (old ones stop
working), run setup again from an Administrator prompt — setup keeps existing data and re-prints the
demo accounts.

## Accounts

| Username                          | Role                                   | Use it to show                                                                 |
| --------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------ |
| `demo-adm`                        | Hospital Administrator                 | Dashboard, reports, approvals, settings, audit                                 |
| `demo-rec`                        | Receptionist                           | Register patient, book, check in, queue, invoice, payment, receipt, follow-ups |
| `demo-doc`                        | Doctor (Demo Doctor, General Medicine) | Queue, consultation, prescription, lab order, follow-up, results               |
| `demo-pha`                        | Pharmacist                             | Prescription queue, dispensing, stock                                          |
| `demo-lab`                        | Laboratory Technician                  | Worklist, sample, results                                                      |
| `demo-fin`                        | Finance / Billing Manager              | Invoices, approvals, expenses, finance report                                  |
| `demo-nur`                        | Nurse                                  | Vitals, nursing sessions                                                       |
| `demo-sa`                         | Super Admin                            | Everything (also verifies lab results entered by `demo-lab`)                   |
| `demo-hr`, `demo-inv`, `demo-mkt` | HR, Inventory, Marketing               | Staff/leave/payroll, purchasing/stock/equipment, enquiries/campaigns           |

Some actions need **a second person** by design (lab result verification, discount/refund/expense
approval). See `USER-GUIDE.md` for the 10-minute demonstration script.
