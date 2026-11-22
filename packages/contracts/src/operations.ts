import { z } from 'zod';

import { dateSchema, paiseSchema, reasonSchema, timestampSchema, uuidSchema } from './common';
import { roleCodeSchema } from './auth';

// ================================================================== Human resources
export const employeeSchema = z.object({
  id: uuidSchema,
  employeeNo: z.string(),
  fullName: z.string(),
  departmentCode: z.string(),
  departmentName: z.string(),
  designation: z.string(),
  email: z.string().nullable(),
  employmentStatus: z.enum(['active', 'on_leave', 'exited']),
  phone: z.string().nullable(),
  dateOfJoining: dateSchema.nullable(),
  employmentType: z.string().nullable(),
  emergencyContact: z.string().nullable(),
  address: z.string().nullable(),
  /** Present only for callers holding payroll:manage. */
  monthlySalaryPaise: paiseSchema.nullable().optional(),
  userId: uuidSchema.nullable(),
  roles: z.array(roleCodeSchema),
});
export type Employee = z.infer<typeof employeeSchema>;
export const employeeListSchema = z.object({ items: z.array(employeeSchema) });

export const updateEmployeeRequestSchema = z.strictObject({
  departmentCode: z.string().trim().toUpperCase().optional(),
  designation: z.string().trim().min(1).max(80).optional(),
  employmentStatus: z.enum(['active', 'on_leave', 'exited']).optional(),
  phone: z
    .string()
    .trim()
    .regex(/^[0-9+ -]{7,20}$/)
    .optional(),
  dateOfJoining: dateSchema.optional(),
  employmentType: z.enum(['permanent', 'contract', 'visiting', 'intern']).optional(),
  emergencyContact: z.string().trim().max(160).optional(),
  address: z.string().trim().max(300).optional(),
  monthlySalaryPaise: z.number().int().min(0).max(1_000_000_000_00).optional(),
  reason: reasonSchema,
});

export const ATTENDANCE_STATUSES = [
  'present',
  'absent',
  'half_day',
  'on_leave',
  'holiday',
] as const;
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM');
export const attendanceRequestSchema = z.strictObject({
  employeeId: uuidSchema,
  workDate: dateSchema,
  status: z.enum(ATTENDANCE_STATUSES),
  checkIn: time.optional(),
  checkOut: time.optional(),
  note: z.string().trim().max(200).optional(),
});
export const attendanceSchema = z.object({
  id: uuidSchema,
  employeeId: uuidSchema,
  employeeName: z.string(),
  departmentCode: z.string(),
  workDate: dateSchema,
  status: z.enum(ATTENDANCE_STATUSES),
  checkIn: z.string().nullable(),
  checkOut: z.string().nullable(),
  note: z.string().nullable(),
});
export const attendanceListSchema = z.object({ items: z.array(attendanceSchema) });

export const LEAVE_TYPES = ['casual', 'sick', 'earned', 'unpaid', 'maternity', 'other'] as const;
export const leaveRequestSchema = z
  .strictObject({
    leaveType: z.enum(LEAVE_TYPES),
    startDate: dateSchema,
    endDate: dateSchema,
    reason: reasonSchema,
  })
  .refine((v) => v.startDate <= v.endDate, {
    path: ['endDate'],
    message: 'Must be on or after the start date',
  });
export const leaveSchema = z.object({
  id: uuidSchema,
  employeeId: uuidSchema,
  employeeName: z.string(),
  departmentCode: z.string(),
  leaveType: z.enum(LEAVE_TYPES),
  startDate: dateSchema,
  endDate: dateSchema,
  days: z.number().int(),
  reason: z.string(),
  status: z.enum(['pending', 'approved', 'rejected', 'cancelled']),
  requestedAt: timestampSchema,
  decidedBy: z.string().nullable(),
  decisionNote: z.string().nullable(),
  mine: z.boolean(),
});
export const leaveListSchema = z.object({ items: z.array(leaveSchema) });

export const payrollRequestSchema = z.strictObject({
  employeeId: uuidSchema,
  periodMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'YYYY-MM'),
  grossPaise: z.number().int().min(0).max(1_000_000_000_00),
  deductionsPaise: z.number().int().min(0).max(1_000_000_000_00).default(0),
  note: z.string().trim().max(300).optional(),
});
export const payrollSchema = z.object({
  id: uuidSchema,
  employeeId: uuidSchema,
  employeeName: z.string(),
  employeeNo: z.string(),
  periodMonth: z.string(),
  grossPaise: paiseSchema,
  deductionsPaise: paiseSchema,
  netPaise: paiseSchema,
  status: z.enum(['draft', 'finalized']),
  note: z.string().nullable(),
});
export const payrollListSchema = z.object({
  items: z.array(payrollSchema),
  totals: z.object({
    grossPaise: paiseSchema,
    deductionsPaise: paiseSchema,
    netPaise: paiseSchema,
  }),
});

export const hrSummarySchema = z.object({
  date: dateSchema,
  headcount: z.array(
    z.object({ departmentName: z.string(), active: z.number().int(), onLeave: z.number().int() }),
  ),
  attendanceToday: z.array(z.object({ status: z.string(), count: z.number().int() })),
  pendingLeave: z.number().int(),
  employeesWithoutAttendanceToday: z.number().int(),
});

// ================================================================== Marketing and outreach
export const CAMPAIGN_CHANNELS = [
  'health_camp',
  'print',
  'radio',
  'social',
  'referral_program',
  'corporate',
  'other',
] as const;
export const campaignRequestSchema = z.strictObject({
  name: z.string().trim().min(2).max(160),
  channel: z.enum(CAMPAIGN_CHANNELS),
  status: z.enum(['planned', 'active', 'completed', 'cancelled']).default('planned'),
  startDate: dateSchema.optional(),
  endDate: dateSchema.optional(),
  budgetPaise: z.number().int().min(0).max(1_000_000_000_00).optional(),
  description: z.string().trim().max(1000).optional(),
});
export const campaignSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  channel: z.enum(CAMPAIGN_CHANNELS),
  status: z.enum(['planned', 'active', 'completed', 'cancelled']),
  startDate: dateSchema.nullable(),
  endDate: dateSchema.nullable(),
  budgetPaise: paiseSchema.nullable(),
  description: z.string().nullable(),
  enquiries: z.number().int(),
  converted: z.number().int(),
  peopleReached: z.number().int(),
  spentPaise: paiseSchema,
});
export const campaignListSchema = z.object({ items: z.array(campaignSchema) });
export const campaignActivityRequestSchema = z.strictObject({
  activityDate: dateSchema,
  kind: z.string().trim().min(2).max(60),
  notes: z.string().trim().max(1000).optional(),
  peopleReached: z.number().int().min(0).max(10_000_000).default(0),
  costPaise: z.number().int().min(0).max(1_000_000_000_00).default(0),
});
export const campaignActivitySchema = z.object({
  id: z.string(),
  activityDate: dateSchema,
  kind: z.string(),
  notes: z.string().nullable(),
  peopleReached: z.number().int(),
  costPaise: paiseSchema,
  loggedBy: z.string(),
});
export const campaignActivityListSchema = z.object({ items: z.array(campaignActivitySchema) });

export const ENQUIRY_SOURCES = [
  'walk_in',
  'phone',
  'website',
  'referral',
  'campaign',
  'other',
] as const;
export const enquiryRequestSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(120),
    phone: z
      .string()
      .trim()
      .regex(/^[0-9]{7,15}$/, '7–15 digits')
      .optional(),
    email: z.email().max(254).optional(),
    source: z.enum(ENQUIRY_SOURCES),
    referrer: z.string().trim().max(160).optional(),
    campaignId: uuidSchema.optional(),
    departmentCode: z.string().trim().toUpperCase().optional(),
    interest: z.string().trim().max(300).optional(),
    consentToContact: z.boolean(),
    notes: z.string().trim().max(1000).optional(),
  })
  .refine((v) => v.phone !== undefined || v.email !== undefined, {
    path: ['phone'],
    message: 'Give a phone number or an email',
  })
  .refine((v) => v.source !== 'campaign' || v.campaignId !== undefined, {
    path: ['campaignId'],
    message: 'Choose the campaign',
  });
export const enquiryUpdateRequestSchema = z.strictObject({
  status: z.enum(['new', 'contacted', 'converted', 'lost']).optional(),
  consentToContact: z.boolean().optional(),
  convertedPatientId: uuidSchema.optional(),
  notes: z.string().trim().max(1000).optional(),
});
export const enquirySchema = z.object({
  id: uuidSchema,
  name: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  source: z.enum(ENQUIRY_SOURCES),
  referrer: z.string().nullable(),
  campaign: z.object({ id: uuidSchema, name: z.string() }).nullable(),
  departmentName: z.string().nullable(),
  interest: z.string().nullable(),
  status: z.enum(['new', 'contacted', 'converted', 'lost']),
  consentToContact: z.boolean(),
  convertedPatientId: uuidSchema.nullable(),
  notes: z.string().nullable(),
  createdAt: timestampSchema,
  followUps: z.array(
    z.object({
      id: z.string(),
      dueDate: dateSchema.nullable(),
      note: z.string(),
      outcome: z.string().nullable(),
      loggedBy: z.string(),
      loggedAt: timestampSchema,
    }),
  ),
});
export type Enquiry = z.infer<typeof enquirySchema>;
export const enquiryListSchema = z.object({ items: z.array(enquirySchema) });
export const enquiryFollowUpRequestSchema = z.strictObject({
  note: z.string().trim().min(2).max(500),
  dueDate: dateSchema.optional(),
  outcome: z.enum(['reached', 'no_answer', 'call_back', 'not_interested', 'booked']).optional(),
});
export const marketingSummarySchema = z.object({
  from: dateSchema,
  to: dateSchema,
  enquiries: z.number().int(),
  converted: z.number().int(),
  bySource: z.array(
    z.object({ source: z.string(), enquiries: z.number().int(), converted: z.number().int() }),
  ),
  referrers: z.array(
    z.object({ referrer: z.string(), enquiries: z.number().int(), converted: z.number().int() }),
  ),
  campaigns: z.array(
    z.object({
      name: z.string(),
      enquiries: z.number().int(),
      converted: z.number().int(),
      spentPaise: paiseSchema,
    }),
  ),
});

// ================================================================== Communication
export const userDirectorySchema = z.object({
  items: z.array(
    z.object({
      id: uuidSchema,
      fullName: z.string(),
      departmentCode: z.string(),
      roles: z.array(roleCodeSchema),
    }),
  ),
});
export const sendMessageRequestSchema = z.strictObject({
  recipientIds: z.array(uuidSchema).min(1).max(50),
  kind: z.enum(['message', 'call_request']).default('message'),
  subject: z.string().trim().min(1).max(160),
  body: z.string().trim().min(1).max(5000),
  patientId: uuidSchema.optional(),
});
export const messageSchema = z.object({
  id: uuidSchema,
  kind: z.enum(['message', 'call_request']),
  subject: z.string(),
  body: z.string(),
  sender: z.object({ id: uuidSchema, name: z.string() }),
  recipients: z.array(
    z.object({ id: uuidSchema, name: z.string(), readAt: timestampSchema.nullable() }),
  ),
  patient: z.object({ id: uuidSchema, mrn: z.string(), name: z.string() }).nullable(),
  sentAt: timestampSchema,
  readAt: timestampSchema.nullable(),
});
export const messageListSchema = z.object({ items: z.array(messageSchema) });
export const notificationSchema = z.object({
  id: z.string(),
  kind: z.string(),
  title: z.string(),
  link: z.string().nullable(),
  createdAt: timestampSchema,
  readAt: timestampSchema.nullable(),
});
export const notificationListSchema = z.object({
  items: z.array(notificationSchema),
  unread: z.number().int(),
});
export const inboxCountsSchema = z.object({
  unreadMessages: z.number().int(),
  unreadNotifications: z.number().int(),
  openTasks: z.number().int(),
});
export const noticeRequestSchema = z.strictObject({
  title: z.string().trim().min(3).max(160),
  body: z.string().trim().min(3).max(5000),
  expiresOn: dateSchema.optional(),
});
export const noticeSchema = z.object({
  id: uuidSchema,
  title: z.string(),
  body: z.string(),
  publishedBy: z.string(),
  publishedAt: timestampSchema,
  expiresOn: dateSchema.nullable(),
});
export const noticeListSchema = z.object({ items: z.array(noticeSchema) });
export const taskRequestSchema = z.strictObject({
  title: z.string().trim().min(3).max(160),
  details: z.string().trim().max(2000).optional(),
  assignedTo: uuidSchema,
  dueDate: dateSchema.optional(),
});
export const taskUpdateRequestSchema = z.strictObject({
  status: z.enum(['open', 'in_progress', 'done', 'cancelled']),
});
export const taskSchema = z.object({
  id: uuidSchema,
  title: z.string(),
  details: z.string().nullable(),
  assignedTo: z.object({ id: uuidSchema, name: z.string() }),
  createdBy: z.object({ id: uuidSchema, name: z.string() }),
  dueDate: dateSchema.nullable(),
  status: z.enum(['open', 'in_progress', 'done', 'cancelled']),
  createdAt: timestampSchema,
  overdue: z.boolean(),
});
export const taskListSchema = z.object({ items: z.array(taskSchema) });

// ================================================================== Administration
export const hospitalSettingsSchema = z.object({
  name: z.string(),
  timezone: z.string(),
  currency: z.string(),
  nearExpiryDays: z.number().int(),
  careWindowBeforeDays: z.number().int(),
  careWindowAfterDays: z.number().int(),
  followUpGraceDays: z.number().int(),
  prescriptionValidityDays: z.number().int(),
  accessTokenMinutes: z.number().int(),
  sessionIdleMinutes: z.number().int(),
  sessionAbsoluteHours: z.number().int(),
  loginLockoutFailures: z.number().int(),
  loginLockoutMinutes: z.number().int(),
  address: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  registrationNo: z.string().nullable(),
  gstin: z.string().nullable(),
  receiptFooter: z.string().nullable(),
  privacyNoticeVersion: z.string().nullable(),
  privacyNoticeText: z.string().nullable(),
});
export const operationalSettingsRequestSchema = z.strictObject({
  name: z.string().trim().min(2).max(160).optional(),
  nearExpiryDays: z.number().int().min(0).max(365).optional(),
  careWindowBeforeDays: z.number().int().min(0).max(365).optional(),
  careWindowAfterDays: z.number().int().min(0).max(365).optional(),
  followUpGraceDays: z.number().int().min(0).max(365).optional(),
  prescriptionValidityDays: z.number().int().min(1).max(365).optional(),
  address: z.string().trim().min(1).max(300).optional(),
  phone: z
    .string()
    .trim()
    .regex(/^[0-9+ ()-]{6,40}$/)
    .optional(),
  email: z.email().max(254).optional(),
  registrationNo: z.string().trim().min(1).max(60).optional(),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[0-9A-Z]{15}$/, '15 characters')
    .optional(),
  receiptFooter: z.string().trim().max(300).optional(),
  /** Publishing a new notice: both together. Patients then acknowledge the new version. */
  privacyNotice: z
    .strictObject({
      version: z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9._-]{1,20}$/, '1–20 letters, digits, . _ -'),
      text: z.string().trim().min(20).max(5000),
    })
    .optional(),
  reason: reasonSchema,
});
export const securitySettingsRequestSchema = z.strictObject({
  accessTokenMinutes: z.number().int().min(5).max(15).optional(),
  sessionIdleMinutes: z.number().int().min(5).max(60).optional(),
  sessionAbsoluteHours: z.number().int().min(1).max(12).optional(),
  loginLockoutFailures: z.number().int().min(3).max(10).optional(),
  loginLockoutMinutes: z.number().int().min(5).max(60).optional(),
  reason: reasonSchema,
});
export const departmentRequestSchema = z.strictObject({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z][A-Z0-9_-]{1,19}$/, '2–20 capital letters, digits, _ or -'),
  name: z.string().trim().min(2).max(120),
  isClinical: z.boolean(),
});
export const departmentUpdateRequestSchema = z.strictObject({
  name: z.string().trim().min(2).max(120).optional(),
  isClinical: z.boolean().optional(),
  active: z.boolean().optional(),
  reason: reasonSchema,
});
export const adminDepartmentSchema = z.object({
  id: uuidSchema,
  code: z.string(),
  name: z.string(),
  isClinical: z.boolean(),
  active: z.boolean(),
  staff: z.number().int(),
});
export const adminDepartmentListSchema = z.object({ items: z.array(adminDepartmentSchema) });
export const systemHealthSchema = z.object({
  version: z.string(),
  nodeVersion: z.string(),
  uptimeSeconds: z.number().int(),
  database: z.object({
    name: z.string(),
    sizeBytes: z.number().int(),
    migrations: z.number().int(),
    serverVersion: z.string(),
  }),
  counts: z.object({
    patients: z.number().int(),
    users: z.number().int(),
    auditEvents: z.number().int(),
  }),
  serverTime: timestampSchema,
});
export const auditQuerySchema = z.object({
  action: z.string().trim().max(80).optional(),
  entityType: z.string().trim().max(60).optional(),
  actorUserId: uuidSchema.optional(),
  patientId: uuidSchema.optional(),
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export const auditEntrySchema = z.object({
  id: z.string(),
  occurredAt: timestampSchema,
  action: z.string(),
  actor: z.string(),
  actorUserId: uuidSchema.nullable(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  patientId: uuidSchema.nullable(),
  reason: z.string().nullable(),
  ip: z.string().nullable(),
});
export const auditListSchema = z.object({ items: z.array(auditEntrySchema) });

// ================================================================== Reports
export const reportQuerySchema = z.object({ from: dateSchema, to: dateSchema });
export const operationsReportSchema = z.object({
  from: dateSchema,
  to: dateSchema,
  registrations: z.number().int(),
  appointments: z.array(z.object({ status: z.string(), count: z.number().int() })),
  visitsByDepartment: z.array(z.object({ department: z.string(), visits: z.number().int() })),
  consultationsByDoctor: z.array(z.object({ doctor: z.string(), completed: z.number().int() })),
  labOrdersByTest: z.array(
    z.object({ test: z.string(), ordered: z.number().int(), verified: z.number().int() }),
  ),
  dispensing: z.object({
    count: z.number().int(),
    units: z.number().int(),
    valuePaise: paiseSchema,
  }),
  inventory: z.object({
    items: z.number().int(),
    lowStock: z.number().int(),
    stockValuePaise: paiseSchema,
    expiringBatches: z.number().int(),
  }),
  staffActivity: z.array(z.object({ name: z.string(), events: z.number().int() })),
  daily: z.array(
    z.object({
      date: dateSchema,
      registrations: z.number().int(),
      visits: z.number().int(),
      collectedPaise: paiseSchema,
    }),
  ),
  averageWaitMinutes: z.number().nullable(),
});
export type OperationsReport = z.infer<typeof operationsReportSchema>;
