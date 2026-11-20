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
