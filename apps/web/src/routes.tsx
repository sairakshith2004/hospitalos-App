import type { Permission } from '@hospitalos/contracts';
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

/**
 * Every screen, the permissions that unlock it (any of; empty = every signed-in user) and where it
 * appears in the sidebar. Pages load on demand (code splitting per module). The server enforces
 * the same permissions on every endpoint; hiding a link is never the protection.
 */
export type RouteDef = Readonly<{
  path: string;
  any: readonly Permission[];
  page: LazyExoticComponent<ComponentType<{ params: Record<string, string> }>>;
  nav?: Readonly<{ section: string; label: string; icon: string }>;
}>;

const page = (
  load: () => Promise<{ default: ComponentType<{ params: Record<string, string> }> }>,
) => lazy(load);

const STAFF_READERS: readonly Permission[] = ['user:create', 'user:manage', 'user_role:assign'];
const LAB_STAFF: readonly Permission[] = ['lab:process', 'lab_result:enter', 'lab_result:verify'];
const STOCK_READERS: readonly Permission[] = [
  'medicine:catalog_manage',
  'stock:adjust_pharmacy',
  'stock:adjust_store',
  'goods_receipt:create',
  'stock_transfer:dispatch_pharmacy',
  'stock_transfer:dispatch_store',
  'stock_transfer:receive_pharmacy',
  'stock_transfer:receive_store',
  'po:create',
  'po:approve',
];
const PURCHASING: readonly Permission[] = [
  'po:create',
  'po:approve',
  'goods_receipt:create',
  'supplier:manage',
];
const TRANSFERS: readonly Permission[] = [
  'stock_transfer:dispatch_pharmacy',
  'stock_transfer:dispatch_store',
  'stock_transfer:receive_pharmacy',
  'stock_transfer:receive_store',
];
const HR_READERS: readonly Permission[] = [
  'employee:read',
  'employee:manage',
  'attendance:manage',
  'leave:approve',
  'payroll:manage',
];

export const ROUTES: readonly RouteDef[] = [
  {
    path: '/',
    any: [],
    page: page(() => import('./pages/Dashboard')),
    nav: { section: 'Overview', label: 'Dashboard', icon: 'home' },
  },
  // Reception and patients
  {
    path: '/patients',
    any: ['patient:read_demographics'],
    page: page(() => import('./pages/patients/PatientSearch')),
    nav: { section: 'Patients', label: 'Patients', icon: 'users' },
  },
  {
    path: '/patients/new',
    any: ['patient:create'],
    page: page(() => import('./pages/patients/RegisterPatient')),
  },
  {
    path: '/patients/:id',
    any: ['patient:read_demographics'],
    page: page(() => import('./pages/patients/PatientProfile')),
  },
  {
    path: '/appointments',
    any: ['appointment:read_all'],
    page: page(() => import('./pages/appointments/Appointments')),
    nav: { section: 'Patients', label: 'Appointments', icon: 'calendar' },
  },
  {
    path: '/appointments/new',
    any: ['appointment:book'],
    page: page(() => import('./pages/appointments/BookAppointment')),
  },
  {
    path: '/queue',
    any: ['queue:read'],
    page: page(() => import('./pages/queue/Queue')),
    nav: { section: 'Patients', label: 'Queue', icon: 'queue' },
  },
  {
    path: '/follow-ups',
    any: ['followup:schedule', 'followup:recommend'],
    page: page(() => import('./pages/followups/FollowUps')),
    nav: { section: 'Patients', label: 'Follow-ups', icon: 'repeat' },
  },
  // Clinical
  {
    path: '/encounters/:id',
    any: ['patient:read_clinical'],
    page: page(() => import('./pages/clinical/Consultation')),
  },
  {
    path: '/vitals/:appointmentId',
    any: ['vitals:record'],
    page: page(() => import('./pages/clinical/Vitals')),
  },
  {
    path: '/nurse-assignments',
    any: ['nurse_assignment:manage', 'vitals:record'],
    page: page(() => import('./pages/clinical/NurseAssignments')),
    nav: { section: 'Clinical', label: 'Nursing sessions', icon: 'pulse' },
  },
  // Pharmacy
  {
    path: '/pharmacy',
    any: ['prescription:dispense'],
    page: page(() => import('./pages/pharmacy/PharmacyQueue')),
    nav: { section: 'Pharmacy', label: 'Prescriptions', icon: 'pill' },
  },
  {
    path: '/pharmacy/prescriptions/:id',
    any: ['prescription:dispense', 'prescription:create'],
    page: page(() => import('./pages/pharmacy/Dispense')),
  },
  // Laboratory
  {
    path: '/lab',
    any: LAB_STAFF,
    page: page(() => import('./pages/lab/LabWorklist')),
    nav: { section: 'Laboratory', label: 'Worklist', icon: 'flask' },
  },
  { path: '/lab/orders/:id', any: LAB_STAFF, page: page(() => import('./pages/lab/LabOrder')) },
  // Billing
  {
    path: '/billing',
    any: ['invoice:read'],
    page: page(() => import('./pages/billing/Invoices')),
    nav: { section: 'Finance', label: 'Invoices', icon: 'receipt' },
  },
  {
    path: '/billing/invoices/:id',
    any: ['invoice:read'],
    page: page(() => import('./pages/billing/Invoice')),
  },
  {
    path: '/billing/receipts/:paymentId',
    any: ['invoice:read'],
    page: page(() => import('./pages/billing/Receipt')),
  },
  {
    path: '/billing/corrections',
    any: ['invoice:read'],
    page: page(() => import('./pages/billing/Corrections')),
  },
  {
    path: '/finance/approvals',
    any: ['discount:approve', 'refund:approve', 'credit_note:create'],
    page: page(() => import('./pages/finance/Approvals')),
    nav: { section: 'Finance', label: 'Approvals', icon: 'shield' },
  },
  {
    path: '/finance/expenses',
    any: ['expense:create', 'expense:approve', 'report:finance'],
    page: page(() => import('./pages/finance/Expenses')),
    nav: { section: 'Finance', label: 'Expenses', icon: 'wallet' },
  },
  {
    path: '/finance/reports',
    any: ['report:finance'],
    page: page(() => import('./pages/finance/FinanceReport')),
    nav: { section: 'Finance', label: 'Finance report', icon: 'chart' },
  },
  // Inventory and procurement
  {
    path: '/inventory/stock',
    any: STOCK_READERS,
    page: page(() => import('./pages/inventory/Stock')),
    nav: { section: 'Inventory', label: 'Stock', icon: 'box' },
  },
  {
    path: '/inventory/stock/:id',
    any: STOCK_READERS,
    page: page(() => import('./pages/inventory/StockItem')),
  },
  {
    path: '/inventory/purchase-orders',
    any: PURCHASING,
    page: page(() => import('./pages/inventory/PurchaseOrders')),
    nav: { section: 'Inventory', label: 'Purchase orders', icon: 'truck' },
  },
  {
    path: '/inventory/suppliers',
    any: PURCHASING,
    page: page(() => import('./pages/inventory/Suppliers')),
    nav: { section: 'Inventory', label: 'Suppliers', icon: 'building' },
  },
  {
    path: '/inventory/transfers',
    any: TRANSFERS,
    page: page(() => import('./pages/inventory/Transfers')),
    nav: { section: 'Inventory', label: 'Transfers', icon: 'repeat' },
  },
  {
    path: '/inventory/equipment',
    any: ['equipment:manage', 'maintenance:log'],
    page: page(() => import('./pages/inventory/Equipment')),
    nav: { section: 'Inventory', label: 'Equipment', icon: 'wrench' },
  },
  // People
  {
    path: '/hr/employees',
    any: HR_READERS,
    page: page(() => import('./pages/hr/Employees')),
    nav: { section: 'People', label: 'Staff directory', icon: 'briefcase' },
  },
  {
    path: '/hr/attendance',
    any: ['attendance:manage'],
    page: page(() => import('./pages/hr/Attendance')),
    nav: { section: 'People', label: 'Attendance', icon: 'clock' },
  },
  {
    path: '/hr/leave',
    any: ['leave:request', 'leave:approve'],
    page: page(() => import('./pages/hr/Leave')),
    nav: { section: 'People', label: 'Leave', icon: 'calendar' },
  },
  {
    path: '/hr/payroll',
    any: ['payroll:manage'],
    page: page(() => import('./pages/hr/Payroll')),
    nav: { section: 'People', label: 'Payroll', icon: 'wallet' },
  },
  // Outreach
  {
    path: '/marketing/enquiries',
    any: ['enquiry:manage'],
    page: page(() => import('./pages/marketing/Enquiries')),
    nav: { section: 'Outreach', label: 'Enquiries', icon: 'users' },
  },
  {
    path: '/marketing/campaigns',
    any: ['campaign:manage', 'report:marketing'],
    page: page(() => import('./pages/marketing/Campaigns')),
    nav: { section: 'Outreach', label: 'Campaigns', icon: 'megaphone' },
  },
  // Communication (every signed-in user has an inbox)
  {
    path: '/inbox',
    any: [],
    page: page(() => import('./pages/inbox/Inbox')),
    nav: { section: 'Communication', label: 'Inbox', icon: 'inbox' },
  },
  { path: '/inbox/:tab', any: [], page: page(() => import('./pages/inbox/Inbox')) },
  { path: '/inbox/messages/:id', any: [], page: page(() => import('./pages/inbox/Inbox')) },
  // Reports
  {
    path: '/reports/operations',
    any: ['report:operational', 'operations:oversee'],
    page: page(() => import('./pages/reports/OperationsReport')),
    nav: { section: 'Reports', label: 'Operations report', icon: 'chart' },
  },
  // Administration
  {
    path: '/admin/staff',
    any: STAFF_READERS,
    page: page(() => import('./pages/admin/Staff')),
    nav: { section: 'Administration', label: 'Staff accounts', icon: 'id' },
  },
  {
    path: '/admin/doctors',
    any: ['schedule:manage', 'fee:manage'],
    page: page(() => import('./pages/admin/Doctors')),
    nav: { section: 'Administration', label: 'Doctors & schedules', icon: 'stethoscope' },
  },
  {
    path: '/admin/services',
    any: ['price:manage'],
    page: page(() => import('./pages/admin/Services')),
    nav: { section: 'Administration', label: 'Service prices', icon: 'tag' },
  },
  {
    path: '/admin/settings',
    any: ['system_settings:manage', 'operational_settings:manage', 'security_settings:manage'],
    page: page(() => import('./pages/admin/Settings')),
    nav: { section: 'Administration', label: 'Hospital settings', icon: 'settings' },
  },
  {
    path: '/admin/departments',
    any: ['department:manage', 'employee:manage', 'user:create'],
    page: page(() => import('./pages/admin/Departments')),
    nav: { section: 'Administration', label: 'Departments', icon: 'building' },
  },
  {
    path: '/admin/roles',
    any: ['role:manage', 'user_role:assign', 'audit:read'],
    page: page(() => import('./pages/admin/Roles')),
    nav: { section: 'Administration', label: 'Roles & permissions', icon: 'id' },
  },
  {
    path: '/admin/system',
    any: ['system_settings:manage', 'operations:oversee', 'audit:read'],
    page: page(() => import('./pages/admin/System')),
    nav: { section: 'Administration', label: 'System health', icon: 'pulse' },
  },
  {
    path: '/admin/lab-tests',
    any: ['operational_settings:manage'],
    page: page(() => import('./pages/admin/LabTests')),
    nav: { section: 'Administration', label: 'Laboratory tests', icon: 'flask' },
  },
  {
    path: '/admin/audit',
    any: ['audit:read'],
    page: page(() => import('./pages/admin/Audit')),
    nav: { section: 'Administration', label: 'Audit log', icon: 'shield' },
  },
  { path: '/account', any: [], page: page(() => import('./pages/Account')) },
];

export const NAV_SECTIONS = [
  'Overview',
  'Patients',
  'Clinical',
  'Pharmacy',
  'Laboratory',
  'Finance',
  'Inventory',
  'People',
  'Outreach',
  'Communication',
  'Reports',
  'Administration',
] as const;
