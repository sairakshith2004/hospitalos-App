# Role and permission report

Generated from `packages/contracts` (11 roles, 88 permissions) and the browser route table. The server
enforces every permission on every request; the menu only mirrors it. Evidence: the 11-role ×
endpoint matrix and cross-user tests in `apps/api/test/db/`, and the browser role test.

## Screens available to each role

### Super Admin (`SA`) — 88 permissions

- Overview › Dashboard
- Patients › Patients
- Patients › Appointments
- Patients › Queue
- Patients › Follow-ups
- Clinical › Nursing sessions
- Pharmacy › Prescriptions
- Laboratory › Worklist
- Finance › Invoices
- Finance › Approvals
- Finance › Expenses
- Finance › Finance report
- Inventory › Stock
- Inventory › Purchase orders
- Inventory › Suppliers
- Inventory › Transfers
- Inventory › Equipment
- People › Staff directory
- People › Attendance
- People › Leave
- People › Payroll
- Outreach › Enquiries
- Outreach › Campaigns
- Communication › Inbox
- Reports › Operations report
- Administration › Staff accounts
- Administration › Doctors & schedules
- Administration › Service prices
- Administration › Hospital settings
- Administration › Departments
- Administration › Roles & permissions
- Administration › System health
- Administration › Laboratory tests
- Administration › Audit log

### Hospital Administrator (`ADM`) — 29 permissions

- Overview › Dashboard
- Patients › Patients
- Patients › Appointments
- Patients › Queue
- Clinical › Nursing sessions
- Finance › Invoices
- Finance › Approvals
- Finance › Expenses
- Finance › Finance report
- Inventory › Stock
- Inventory › Purchase orders
- Inventory › Suppliers
- People › Staff directory
- People › Leave
- Outreach › Campaigns
- Communication › Inbox
- Reports › Operations report
- Administration › Staff accounts
- Administration › Doctors & schedules
- Administration › Service prices
- Administration › Hospital settings
- Administration › Departments
- Administration › Roles & permissions
- Administration › System health
- Administration › Laboratory tests
- Administration › Audit log

### Receptionist (`REC`) — 21 permissions

- Overview › Dashboard
- Patients › Patients
- Patients › Appointments
- Patients › Queue
- Patients › Follow-ups
- Finance › Invoices
- People › Leave
- Outreach › Enquiries
- Communication › Inbox

### Doctor (`DOC`) — 19 permissions

- Overview › Dashboard
- Patients › Patients
- Patients › Queue
- Patients › Follow-ups
- Clinical › Nursing sessions
- People › Leave
- Communication › Inbox

### Nurse (`NUR`) — 11 permissions

- Overview › Dashboard
- Patients › Patients
- Patients › Queue
- Clinical › Nursing sessions
- People › Leave
- Communication › Inbox

### Pharmacist (`PHA`) — 19 permissions

- Overview › Dashboard
- Patients › Patients
- Pharmacy › Prescriptions
- Finance › Invoices
- Inventory › Stock
- Inventory › Transfers
- People › Leave
- Communication › Inbox

### Laboratory Technician (`LAB`) — 8 permissions

- Overview › Dashboard
- Patients › Patients
- Laboratory › Worklist
- People › Leave
- Communication › Inbox

### Accountant / Finance Manager (`FIN`) — 17 permissions

- Overview › Dashboard
- Patients › Patients
- Finance › Invoices
- Finance › Approvals
- Finance › Expenses
- Finance › Finance report
- People › Leave
- Communication › Inbox
- Administration › Service prices

### HR Manager (`HR`) — 11 permissions

- Overview › Dashboard
- Finance › Approvals
- People › Staff directory
- People › Attendance
- People › Leave
- People › Payroll
- Communication › Inbox
- Administration › Staff accounts
- Administration › Departments

### Inventory / Procurement Manager (`INV`) — 12 permissions

- Overview › Dashboard
- Inventory › Stock
- Inventory › Purchase orders
- Inventory › Suppliers
- Inventory › Transfers
- Inventory › Equipment
- People › Leave
- Communication › Inbox

### Marketing Manager (`MKT`) — 6 permissions

- Overview › Dashboard
- People › Leave
- Outreach › Enquiries
- Outreach › Campaigns
- Communication › Inbox

## Permission matrix

| Permission | SA | ADM | REC | DOC | NUR | PHA | LAB | FIN | HR | INV | MKT |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `user:manage` | ✓ | ✓ |  |  |  |  |  |  |  |  |  |
| `user:create` | ✓ |  |  |  |  |  |  |  | ✓ |  |  |
| `user_role:assign` | ✓ |  |  |  |  |  |  |  |  |  |  |
| `role:manage` | ✓ |  |  |  |  |  |  |  |  |  |  |
| `system_settings:manage` | ✓ |  |  |  |  |  |  |  |  |  |  |
| `security_settings:manage` | ✓ |  |  |  |  |  |  |  |  |  |  |
| `operational_settings:manage` | ✓ | ✓ |  |  |  |  |  |  |  |  |  |
| `department:manage` | ✓ | ✓ |  |  |  |  |  |  |  |  |  |
| `audit:read` | ✓ | ✓ |  |  |  |  |  |  |  |  |  |
| `break_glass:review` | ✓ | ✓ |  |  |  |  |  |  |  |  |  |
| `day_close:run` | ✓ | ✓ |  |  |  |  |  |  |  |  |  |
| `patient:create` | ✓ |  | ✓ |  |  |  |  |  |  |  |  |
| `patient:update_demographics` | ✓ |  | ✓ |  |  |  |  |  |  |  |  |
| `patient:read_demographics` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |  |  |  |
| `patient:read_clinical` | ✓ |  |  | ✓ | ✓ | ✓ | ✓ |  |  |  |  |
| `allergy:record` | ✓ |  |  | ✓ | ✓ |  |  |  |  |  |  |
| `history:write` | ✓ |  |  | ✓ |  |  |  |  |  |  |  |
| `schedule:read` | ✓ | ✓ | ✓ | ✓ | ✓ |  |  |  |  |  | ✓ |
| `schedule:manage` | ✓ | ✓ |  |  |  |  |  |  |  |  |  |
| `fee:manage` | ✓ | ✓ |  |  |  |  |  |  |  |  |  |
| `nurse_assignment:manage` | ✓ | ✓ |  |  |  |  |  |  |  |  |  |
| `appointment:book` | ✓ |  | ✓ |  |  |  |  |  |  |  |  |
| `appointment:cancel` | ✓ |  | ✓ |  |  |  |  |  |  |  |  |
| `appointment:reschedule` | ✓ |  | ✓ |  |  |  |  |  |  |  |  |
| `appointment:check_in` | ✓ |  | ✓ |  |  |  |  |  |  |  |  |
| `appointment:mark_no_show` | ✓ |  | ✓ |  |  |  |  |  |  |  |  |
| `followup:schedule` | ✓ |  | ✓ |  |  |  |  |  |  |  |  |
| `appointment:read_all` | ✓ | ✓ | ✓ |  |  |  |  |  |  |  |  |
| `queue:read` | ✓ | ✓ | ✓ | ✓ | ✓ |  |  |  |  |  |  |
| `encounter:write` | ✓ |  |  | ✓ |  |  |  |  |  |  |  |
| `prescription:create` | ✓ |  |  | ✓ |  |  |  |  |  |  |  |
| `prescription:cancel` | ✓ |  |  | ✓ |  |  |  |  |  |  |  |
| `lab_order:create` | ✓ |  |  | ✓ |  |  |  |  |  |  |  |
| `lab_order:cancel` | ✓ |  |  | ✓ |  |  |  |  |  |  |  |
| `followup:recommend` | ✓ |  |  | ✓ |  |  |  |  |  |  |  |
| `vitals:record` | ✓ |  |  | ✓ | ✓ |  |  |  |  |  |  |
| `medicine:search` | ✓ | ✓ |  | ✓ | ✓ | ✓ |  |  |  | ✓ |  |
| `prescription:dispense` | ✓ |  |  |  |  | ✓ |  |  |  |  |  |
| `dispense:return` | ✓ |  |  |  |  | ✓ |  |  |  |  |  |
| `dispense:substitute` | ✓ |  |  |  |  | ✓ |  |  |  |  |  |
| `prescription:close` | ✓ |  |  |  |  | ✓ |  |  |  |  |  |
| `medicine:catalog_manage` | ✓ |  |  |  |  | ✓ |  |  |  | ✓ |  |
| `stock:adjust_pharmacy` | ✓ |  |  |  |  | ✓ |  |  |  |  |  |
| `stock:adjust_store` | ✓ |  |  |  |  |  |  |  |  | ✓ |  |
| `goods_receipt:create` | ✓ |  |  |  |  |  |  |  |  | ✓ |  |
| `stock_transfer:dispatch_pharmacy` | ✓ |  |  |  |  | ✓ |  |  |  |  |  |
| `stock_transfer:dispatch_store` | ✓ |  |  |  |  |  |  |  |  | ✓ |  |
| `stock_transfer:receive_pharmacy` | ✓ |  |  |  |  | ✓ |  |  |  |  |  |
| `stock_transfer:receive_store` | ✓ |  |  |  |  |  |  |  |  | ✓ |  |
| `supplier:manage` | ✓ |  |  |  |  |  |  |  |  | ✓ |  |
| `po:create` | ✓ |  |  |  |  |  |  |  |  | ✓ |  |
| `po:approve` | ✓ | ✓ |  |  |  |  |  |  |  |  |  |
| `lab:process` | ✓ |  |  |  |  |  | ✓ |  |  |  |  |
| `lab_result:enter` | ✓ |  |  |  |  |  | ✓ |  |  |  |  |
| `lab_result:verify` | ✓ |  |  |  |  |  | ✓ |  |  |  |  |
| `invoice:read` | ✓ | ✓ | ✓ |  |  | ✓ |  | ✓ |  |  |  |
| `invoice:issue` | ✓ |  | ✓ |  |  | ✓ |  | ✓ |  |  |  |
| `invoice:discard_draft` | ✓ |  | ✓ |  |  | ✓ |  | ✓ |  |  |  |
| `payment:record` | ✓ |  | ✓ |  |  | ✓ |  | ✓ |  |  |  |
| `refund:request` | ✓ |  | ✓ |  |  | ✓ |  | ✓ |  |  |  |
| `discount:apply` | ✓ |  | ✓ |  |  |  |  | ✓ |  |  |  |
| `discount:approve` | ✓ | ✓ |  |  |  |  |  | ✓ | ✓ |  |  |
| `refund:approve` | ✓ | ✓ |  |  |  |  |  | ✓ |  |  |  |
| `invoice:void` | ✓ |  |  |  |  |  |  | ✓ |  |  |  |
| `credit_note:create` | ✓ |  |  |  |  |  |  | ✓ |  |  |  |
| `payment:reverse` | ✓ |  |  |  |  |  |  | ✓ |  |  |  |
| `price:manage` | ✓ | ✓ |  |  |  |  |  | ✓ |  |  |  |
| `expense:create` | ✓ |  |  |  |  |  |  | ✓ |  |  |  |
| `expense:approve` | ✓ | ✓ |  |  |  |  |  |  |  |  |  |
| `report:finance` | ✓ | ✓ |  |  |  |  |  | ✓ |  |  |  |
| `report:operational` | ✓ | ✓ |  |  |  |  |  |  |  |  |  |
| `operations:oversee` | ✓ |  |  |  |  |  |  |  |  |  |  |
| `employee:read` | ✓ | ✓ |  |  |  |  |  |  | ✓ |  |  |
| `employee:manage` | ✓ |  |  |  |  |  |  |  | ✓ |  |  |
| `attendance:manage` | ✓ |  |  |  |  |  |  |  | ✓ |  |  |
| `leave:approve` | ✓ |  |  |  |  |  |  |  | ✓ |  |  |
| `payroll:manage` | ✓ |  |  |  |  |  |  |  | ✓ |  |  |
| `leave:request` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `equipment:manage` | ✓ |  |  |  |  |  |  |  |  | ✓ |  |
| `maintenance:log` | ✓ |  |  |  |  |  |  |  |  | ✓ |  |
| `enquiry:manage` | ✓ |  | ✓ |  |  |  |  |  |  |  | ✓ |
| `campaign:manage` | ✓ |  |  |  |  |  |  |  |  |  | ✓ |
| `report:marketing` | ✓ | ✓ |  |  |  |  |  |  |  |  | ✓ |
| `break_glass:use` | ✓ |  |  | ✓ |  |  |  |  |  |  |  |
| `message:send` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `notice:publish` | ✓ | ✓ |  |  |  |  |  |  | ✓ |  |  |
| `call_request:create` | ✓ | ✓ |  | ✓ | ✓ | ✓ | ✓ |  |  |  |  |
| `meeting:create` | ✓ | ✓ |  | ✓ | ✓ |  |  |  | ✓ |  |  |

## Permissions without a screen in this release

`meeting:create` (no video infrastructure), `break_glass:use` / `break_glass:review`, `day_close:run`, `dispense:return`. Shown as "planned" on the dashboard.
