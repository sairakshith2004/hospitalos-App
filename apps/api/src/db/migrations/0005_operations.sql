-- Phase W5: hospital operations beyond the outpatient journey.
-- Finance (discounts, refunds, voids, correction decisions, expenses), inventory and procurement
-- (suppliers, purchase orders, goods receipts, transfers, equipment and maintenance), HR
-- (profiles, attendance, leave, payroll records), marketing (enquiries, campaigns, activities)
-- and internal communication (messages, notifications, notices, tasks).
--
-- Rules carried over from earlier phases: money is integer paise; times are timestamptz (UTC);
-- separation of duties is enforced by CHECK constraints, not only by the API; financial and
-- stock history is append-only; nothing here grants DELETE to hos_app.

-- ---------------------------------------------------------------------------------------------
-- Finance
-- ---------------------------------------------------------------------------------------------
alter table invoices add column refunded_paise bigint not null default 0;
alter table invoices add column void_reason text check (void_reason is null or length(trim(void_reason)) between 3 and 500);
alter table invoices add column voided_by uuid references users (id) on delete restrict;
alter table invoices add column voided_at timestamptz;
alter table invoices add constraint invoices_refund_range check (refunded_paise between 0 and paid_paise);
alter table invoices add constraint invoices_void_fields
  check ((status = 'void') = (voided_at is not null and void_reason is not null));

-- A discount is requested by one person and decided by another; only a draft invoice changes.
create table invoice_discounts (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references invoices (id) on delete restrict,
  amount_paise bigint not null check (amount_paise > 0),
  reason text not null check (length(trim(reason)) between 3 and 500),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  requested_by uuid not null references users (id) on delete restrict,
  requested_at timestamptz not null default now(),
  decided_by uuid references users (id) on delete restrict,
  decided_at timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 500),
  constraint invoice_discounts_separation check (decided_by is null or decided_by <> requested_by),
  constraint invoice_discounts_decided check ((status = 'pending') = (decided_at is null))
);
create unique index invoice_discounts_one_pending on invoice_discounts (invoice_id) where status = 'pending';

-- Refunds: requested, then approved (and paid out in the same step) by someone else, or rejected.
create table refunds (
  id uuid primary key default gen_random_uuid(),
  refund_no text unique,
  invoice_id uuid not null references invoices (id) on delete restrict,
  amount_paise bigint not null check (amount_paise > 0),
  method text not null check (method in ('cash', 'card', 'upi', 'bank')),
  reason text not null check (length(trim(reason)) between 3 and 500),
  status text not null default 'requested' check (status in ('requested', 'paid', 'rejected')),
  requested_by uuid not null references users (id) on delete restrict,
  requested_at timestamptz not null default now(),
  decided_by uuid references users (id) on delete restrict,
  decided_at timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 500),
  constraint refunds_separation check (decided_by is null or decided_by <> requested_by),
  constraint refunds_decided check ((status = 'requested') = (decided_at is null)),
  constraint refunds_number_when_paid check ((status = 'paid') = (refund_no is not null))
);
create index refunds_invoice_idx on refunds (invoice_id);
create index refunds_status_idx on refunds (status, requested_at);

alter table document_counters drop constraint document_counters_doc_type_check;
alter table document_counters add constraint document_counters_doc_type_check
  check (doc_type in ('invoice', 'receipt', 'refund', 'purchase_order', 'goods_receipt'));

-- Correction decisions (credit note or charge stands) by someone other than the initiator.
alter table billing_corrections add column decision_note text
  check (decision_note is null or length(decision_note) <= 500);

create table expenses (
  id uuid primary key default gen_random_uuid(),
  expense_date date not null,
  category text not null check (category in ('utilities', 'maintenance', 'supplies', 'salaries', 'rent', 'equipment', 'services', 'other')),
  description text not null check (length(trim(description)) between 3 and 300),
  vendor text check (vendor is null or length(vendor) <= 120),
  amount_paise bigint not null check (amount_paise > 0),
  status text not null default 'submitted' check (status in ('submitted', 'approved', 'rejected')),
  submitted_by uuid not null references users (id) on delete restrict,
  submitted_at timestamptz not null default now(),
  decided_by uuid references users (id) on delete restrict,
  decided_at timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 500),
  constraint expenses_separation check (decided_by is null or decided_by <> submitted_by),
  constraint expenses_decided check ((status = 'submitted') = (decided_at is null))
);
create index expenses_date_idx on expenses (expense_date, status);

-- ---------------------------------------------------------------------------------------------
-- Inventory and procurement
-- ---------------------------------------------------------------------------------------------
alter table stock_movements drop constraint stock_movements_kind_check;
alter table stock_movements add constraint stock_movements_kind_check
  check (kind in ('receipt', 'dispense', 'adjustment_in', 'adjustment_out', 'transfer_out', 'transfer_in'));
alter table stock_movements drop constraint stock_movements_sign;
alter table stock_movements add constraint stock_movements_sign
  check ((kind in ('receipt', 'adjustment_in', 'transfer_in')) = (qty > 0));

create table suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) between 2 and 160),
  contact_person text check (contact_person is null or length(contact_person) <= 120),
  phone text check (phone is null or phone ~ '^[0-9+ -]{7,20}$'),
  email citext check (email is null or (length(email) <= 254 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  gstin text check (gstin is null or gstin ~ '^[0-9A-Z]{15}$'),
  address text check (address is null or length(address) <= 300),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger suppliers_updated_at before update on suppliers for each row execute function set_updated_at();

-- A purchase order starts as a request; someone other than the requester approves it.
create table purchase_orders (
  id uuid primary key default gen_random_uuid(),
  po_no text not null unique,
  supplier_id uuid not null references suppliers (id) on delete restrict,
  location_id uuid not null references locations (id) on delete restrict,
  status text not null default 'requested'
    check (status in ('requested', 'approved', 'partially_received', 'received', 'rejected', 'cancelled')),
  notes text check (notes is null or length(notes) <= 500),
  requested_by uuid not null references users (id) on delete restrict,
  requested_at timestamptz not null default now(),
  decided_by uuid references users (id) on delete restrict,
  decided_at timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 500),
  updated_at timestamptz not null default now(),
  constraint purchase_orders_separation check (decided_by is null or decided_by <> requested_by),
  constraint purchase_orders_decided check ((status in ('requested', 'cancelled')) = (decided_at is null))
);
create index purchase_orders_status_idx on purchase_orders (status, requested_at);
create trigger purchase_orders_updated_at before update on purchase_orders for each row execute function set_updated_at();

create table purchase_order_lines (
  id uuid primary key default gen_random_uuid(),
  purchase_order_id uuid not null references purchase_orders (id) on delete restrict,
  stock_item_id uuid not null references stock_items (id) on delete restrict,
  qty_ordered integer not null check (qty_ordered between 1 and 100000),
  qty_received integer not null default 0,
  unit_cost_paise bigint not null check (unit_cost_paise >= 0),
  constraint purchase_order_lines_received check (qty_received between 0 and qty_ordered),
  unique (purchase_order_id, stock_item_id)
);

create table goods_receipts (
  id uuid primary key default gen_random_uuid(),
  grn_no text not null unique,
  purchase_order_id uuid not null references purchase_orders (id) on delete restrict,
  supplier_invoice_no text check (supplier_invoice_no is null or length(supplier_invoice_no) <= 60),
  received_by uuid not null references users (id) on delete restrict,
  received_at timestamptz not null default now()
);
create table goods_receipt_lines (
  id uuid primary key default gen_random_uuid(),
  goods_receipt_id uuid not null references goods_receipts (id) on delete restrict,
  purchase_order_line_id uuid not null references purchase_order_lines (id) on delete restrict,
  batch_id uuid not null references stock_batches (id) on delete restrict,
  qty integer not null check (qty > 0),
  stock_movement_id bigint not null unique references stock_movements (id) on delete restrict
);
create trigger goods_receipts_append_only before update or delete on goods_receipts
  for each row execute function reject_change();
create trigger goods_receipt_lines_append_only before update or delete on goods_receipt_lines
  for each row execute function reject_change();

-- Transfers between locations (e.g. main store → pharmacy): dispatched, then received.
create table stock_transfers (
  id uuid primary key default gen_random_uuid(),
  from_batch_id uuid not null references stock_batches (id) on delete restrict,
  to_location_id uuid not null references locations (id) on delete restrict,
  to_batch_id uuid references stock_batches (id) on delete restrict,
  qty integer not null check (qty > 0),
  status text not null default 'in_transit' check (status in ('in_transit', 'received')),
  dispatched_by uuid not null references users (id) on delete restrict,
  dispatched_at timestamptz not null default now(),
  received_by uuid references users (id) on delete restrict,
  received_at timestamptz,
  note text check (note is null or length(note) <= 300),
  constraint stock_transfers_received check ((status = 'received') = (received_at is not null and to_batch_id is not null))
);
create index stock_transfers_status_idx on stock_transfers (status, dispatched_at);

create table equipment (
  id uuid primary key default gen_random_uuid(),
  asset_tag text not null unique check (asset_tag ~ '^[A-Z0-9][A-Z0-9-]{2,29}$'),
  name text not null check (length(trim(name)) between 2 and 160),
  category text not null check (length(trim(category)) between 2 and 60),
  department_id uuid references departments (id) on delete restrict,
  location_note text check (location_note is null or length(location_note) <= 120),
  status text not null default 'in_service' check (status in ('in_service', 'under_maintenance', 'retired')),
  purchase_date date,
  cost_paise bigint check (cost_paise is null or cost_paise >= 0),
  next_maintenance_due date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger equipment_updated_at before update on equipment for each row execute function set_updated_at();

create table equipment_allocations (
  id bigint generated always as identity primary key,
  equipment_id uuid not null references equipment (id) on delete restrict,
  department_id uuid references departments (id) on delete restrict,
  location_note text check (location_note is null or length(location_note) <= 120),
  note text check (note is null or length(note) <= 300),
  allocated_by uuid not null references users (id) on delete restrict,
  allocated_at timestamptz not null default now()
);
create trigger equipment_allocations_append_only before update or delete on equipment_allocations
  for each row execute function reject_change();

create table maintenance_logs (
  id bigint generated always as identity primary key,
  equipment_id uuid not null references equipment (id) on delete restrict,
  kind text not null check (kind in ('preventive', 'repair', 'calibration', 'inspection')),
  performed_on date not null,
  notes text not null check (length(trim(notes)) between 3 and 1000),
  cost_paise bigint not null default 0 check (cost_paise >= 0),
  vendor text check (vendor is null or length(vendor) <= 120),
  next_due date,
  logged_by uuid not null references users (id) on delete restrict,
  logged_at timestamptz not null default now()
);
create index maintenance_logs_equipment_idx on maintenance_logs (equipment_id, performed_on);
create trigger maintenance_logs_append_only before update or delete on maintenance_logs
  for each row execute function reject_change();

-- ---------------------------------------------------------------------------------------------
-- Human resources
-- ---------------------------------------------------------------------------------------------
create table employee_profiles (
  employee_id uuid primary key references employees (id) on delete restrict,
  phone text check (phone is null or phone ~ '^[0-9+ -]{7,20}$'),
  date_of_joining date,
  employment_type text check (employment_type is null or employment_type in ('permanent', 'contract', 'visiting', 'intern')),
  emergency_contact text check (emergency_contact is null or length(emergency_contact) <= 160),
  address text check (address is null or length(address) <= 300),
  -- Payroll data: readable only with payroll:manage (enforced by the API).
  monthly_salary_paise bigint check (monthly_salary_paise is null or monthly_salary_paise >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references users (id) on delete restrict
);
create trigger employee_profiles_updated_at before update on employee_profiles for each row execute function set_updated_at();

create table attendance_records (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees (id) on delete restrict,
  work_date date not null,
  status text not null check (status in ('present', 'absent', 'half_day', 'on_leave', 'holiday')),
  check_in time,
  check_out time,
  note text check (note is null or length(note) <= 200),
  recorded_by uuid not null references users (id) on delete restrict,
  recorded_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (employee_id, work_date),
  constraint attendance_times check (check_in is null or check_out is null or check_in <= check_out)
);
create index attendance_records_date_idx on attendance_records (work_date);
create trigger attendance_records_updated_at before update on attendance_records for each row execute function set_updated_at();

create table leave_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees (id) on delete restrict,
  requested_by uuid not null references users (id) on delete restrict,
  leave_type text not null check (leave_type in ('casual', 'sick', 'earned', 'unpaid', 'maternity', 'other')),
  start_date date not null,
  end_date date not null,
  reason text not null check (length(trim(reason)) between 3 and 500),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by uuid references users (id) on delete restrict,
  decided_at timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 500),
  requested_at timestamptz not null default now(),
  constraint leave_requests_range check (start_date <= end_date),
  constraint leave_requests_separation check (decided_by is null or decided_by <> requested_by),
  constraint leave_requests_decided check ((status in ('approved', 'rejected')) = (decided_at is not null))
);
create index leave_requests_status_idx on leave_requests (status, start_date);

create table payroll_records (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees (id) on delete restrict,
  period_month date not null check (extract(day from period_month) = 1),
  gross_paise bigint not null check (gross_paise >= 0),
  deductions_paise bigint not null default 0 check (deductions_paise >= 0),
  net_paise bigint not null,
  status text not null default 'draft' check (status in ('draft', 'finalized')),
  note text check (note is null or length(note) <= 300),
  prepared_by uuid not null references users (id) on delete restrict,
  prepared_at timestamptz not null default now(),
  finalized_by uuid references users (id) on delete restrict,
  finalized_at timestamptz,
  unique (employee_id, period_month),
  constraint payroll_net check (net_paise = gross_paise - deductions_paise and net_paise >= 0),
  constraint payroll_finalized check ((status = 'finalized') = (finalized_at is not null))
);
-- A finalized payroll record is never changed.
create function payroll_freeze_finalized() returns trigger language plpgsql as $$
begin
  if old.status = 'finalized' then
    raise exception 'a finalized payroll record cannot change' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
create trigger payroll_records_freeze before update on payroll_records for each row execute function payroll_freeze_finalized();

-- ---------------------------------------------------------------------------------------------
-- Marketing and outreach (no message is ever sent by HospitalOS)
-- ---------------------------------------------------------------------------------------------
create table campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) between 2 and 160),
  channel text not null check (channel in ('health_camp', 'print', 'radio', 'social', 'referral_program', 'corporate', 'other')),
  status text not null default 'planned' check (status in ('planned', 'active', 'completed', 'cancelled')),
  start_date date,
  end_date date,
  budget_paise bigint check (budget_paise is null or budget_paise >= 0),
  description text check (description is null or length(description) <= 1000),
  created_by uuid not null references users (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint campaigns_dates check (start_date is null or end_date is null or start_date <= end_date)
);
create trigger campaigns_updated_at before update on campaigns for each row execute function set_updated_at();

create table campaign_activities (
  id bigint generated always as identity primary key,
  campaign_id uuid not null references campaigns (id) on delete restrict,
  activity_date date not null,
  kind text not null check (length(trim(kind)) between 2 and 60),
  notes text check (notes is null or length(notes) <= 1000),
  people_reached integer not null default 0 check (people_reached >= 0),
  cost_paise bigint not null default 0 check (cost_paise >= 0),
  logged_by uuid not null references users (id) on delete restrict,
  logged_at timestamptz not null default now()
);
create trigger campaign_activities_append_only before update or delete on campaign_activities
  for each row execute function reject_change();

create table enquiries (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 120),
  phone text check (phone is null or phone ~ '^[0-9]{7,15}$'),
  email citext check (email is null or (length(email) <= 254 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  source text not null check (source in ('walk_in', 'phone', 'website', 'referral', 'campaign', 'other')),
  referrer text check (referrer is null or length(referrer) <= 160),
  campaign_id uuid references campaigns (id) on delete restrict,
  department_id uuid references departments (id) on delete restrict,
  interest text check (interest is null or length(interest) <= 300),
  status text not null default 'new' check (status in ('new', 'contacted', 'converted', 'lost')),
  -- Contact only with recorded consent; the API refuses follow-up contact otherwise.
  consent_to_contact boolean not null default false,
  converted_patient_id uuid references patients (id) on delete restrict,
  notes text check (notes is null or length(notes) <= 1000),
  created_by uuid not null references users (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint enquiries_contact check (phone is not null or email is not null),
  constraint enquiries_campaign_source check (source <> 'campaign' or campaign_id is not null),
  constraint enquiries_converted check ((status = 'converted') = (converted_patient_id is not null))
);
create index enquiries_status_idx on enquiries (status, created_at);
create trigger enquiries_updated_at before update on enquiries for each row execute function set_updated_at();

create table enquiry_follow_ups (
  id bigint generated always as identity primary key,
  enquiry_id uuid not null references enquiries (id) on delete restrict,
  due_date date,
  note text not null check (length(trim(note)) between 2 and 500),
  outcome text check (outcome is null or outcome in ('reached', 'no_answer', 'call_back', 'not_interested', 'booked')),
  logged_by uuid not null references users (id) on delete restrict,
  logged_at timestamptz not null default now()
);
create trigger enquiry_follow_ups_append_only before update or delete on enquiry_follow_ups
  for each row execute function reject_change();

-- ---------------------------------------------------------------------------------------------
-- Internal communication
-- ---------------------------------------------------------------------------------------------
create table messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references users (id) on delete restrict,
  kind text not null default 'message' check (kind in ('message', 'call_request')),
  subject text not null check (length(trim(subject)) between 1 and 160),
  body text not null check (length(trim(body)) between 1 and 5000),
  -- Call requests may point at a patient; the message never copies clinical content.
  patient_id uuid references patients (id) on delete restrict,
  sent_at timestamptz not null default now()
);
create table message_recipients (
  message_id uuid not null references messages (id) on delete restrict,
  recipient_id uuid not null references users (id) on delete restrict,
  read_at timestamptz,
  primary key (message_id, recipient_id)
);
create index message_recipients_inbox_idx on message_recipients (recipient_id, read_at);
create trigger messages_append_only before update or delete on messages
  for each row execute function reject_change();

-- System notifications for one user (e.g. a result was verified, a leave was decided).
create table notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references users (id) on delete restrict,
  kind text not null check (length(kind) between 3 and 60),
  title text not null check (length(trim(title)) between 1 and 200),
  link text check (link is null or (link ~ '^/[A-Za-z0-9/_-]*$' and length(link) <= 200)),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index notifications_user_idx on notifications (user_id, read_at, created_at desc);

create table notices (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 3 and 160),
  body text not null check (length(trim(body)) between 3 and 5000),
  published_by uuid not null references users (id) on delete restrict,
  published_at timestamptz not null default now(),
  expires_on date
);
create trigger notices_append_only before update or delete on notices
  for each row execute function reject_change();

create table tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 3 and 160),
  details text check (details is null or length(details) <= 2000),
  assigned_to uuid not null references users (id) on delete restrict,
  created_by uuid not null references users (id) on delete restrict,
  due_date date,
  status text not null default 'open' check (status in ('open', 'in_progress', 'done', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint tasks_completed check ((status = 'done') = (completed_at is not null))
);
create index tasks_assignee_idx on tasks (assigned_to, status);
create trigger tasks_updated_at before update on tasks for each row execute function set_updated_at();

-- ---------------------------------------------------------------------------------------------
-- hos_app privileges: default SELECT, INSERT, UPDATE; append-only records lose UPDATE.
-- ---------------------------------------------------------------------------------------------
revoke update on goods_receipts, goods_receipt_lines, equipment_allocations, maintenance_logs,
  campaign_activities, enquiry_follow_ups, messages, notices from hos_app;
