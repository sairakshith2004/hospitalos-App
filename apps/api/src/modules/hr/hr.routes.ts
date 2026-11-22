import {
  attendanceListSchema,
  attendanceRequestSchema,
  dateSchema,
  decisionRequestSchema,
  employeeListSchema,
  employeeSchema,
  hrSummarySchema,
  leaveListSchema,
  leaveRequestSchema,
  leaveSchema,
  payrollListSchema,
  payrollRequestSchema,
  updateEmployeeRequestSchema,
  type Permission,
} from '@hospitalos/contracts';
import { Router } from 'express';
import { z } from 'zod';

import { authOf, metaOf } from '../../http/context';
import { idParam } from '../../http/params';
import { requireAnyPermission, requirePermission } from '../../middleware/authenticate';

import type { HrService } from './hr.service';

const HR_READERS: readonly Permission[] = [
  'employee:read',
  'employee:manage',
  'attendance:manage',
  'leave:approve',
  'payroll:manage',
];
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

/** Human resources (W5). */
export function hrRouter(hr: HrService): Router {
  const router = Router();
  router.get('/hr/employees', requireAnyPermission(HR_READERS), async (req, res) => {
    res
      .set('Cache-Control', 'no-store')
      .json(employeeListSchema.parse({ items: await hr.employees(authOf(req)) }));
  });
  router.get('/hr/employees/:id', requireAnyPermission(HR_READERS), async (req, res) => {
    res
      .set('Cache-Control', 'no-store')
      .json(employeeSchema.parse(await hr.employee(authOf(req), idParam(req.params.id))));
  });
  router.patch(
    '/hr/employees/:id',
    requireAnyPermission(['employee:manage', 'payroll:manage']),
    async (req, res) => {
      const body = updateEmployeeRequestSchema.parse(req.body);
      res.json(
        employeeSchema.parse(
          await hr.updateEmployee(authOf(req), idParam(req.params.id), body, metaOf(req)),
        ),
      );
    },
  );
  router.get('/hr/summary', requireAnyPermission(HR_READERS), async (_req, res) => {
    res.set('Cache-Control', 'no-store').json(hrSummarySchema.parse(await hr.summary()));
  });

  router.get('/hr/attendance', requirePermission('attendance:manage'), async (req, res) => {
    const date = dateSchema.parse(req.query.date);
    res
      .set('Cache-Control', 'no-store')
      .json(attendanceListSchema.parse({ items: await hr.attendance(date) }));
  });
  router.put('/hr/attendance', requirePermission('attendance:manage'), async (req, res) => {
    const body = attendanceRequestSchema.parse(req.body);
    await hr.recordAttendance(authOf(req), body, metaOf(req));
    res.status(204).end();
  });

  router.get(
    '/hr/leave',
    requireAnyPermission(['leave:request', 'leave:approve']),
    async (req, res) => {
      const status = z
        .enum(['pending', 'approved', 'rejected', 'cancelled'])
        .optional()
        .parse(req.query.status);
      res
        .set('Cache-Control', 'no-store')
        .json(leaveListSchema.parse({ items: await hr.leave(authOf(req), status) }));
    },
  );
  router.post('/hr/leave', requirePermission('leave:request'), async (req, res) => {
    const body = leaveRequestSchema.parse(req.body);
    res.status(201).json(leaveSchema.parse(await hr.requestLeave(authOf(req), body, metaOf(req))));
  });
  router.post('/hr/leave/:id/decision', requirePermission('leave:approve'), async (req, res) => {
    const body = decisionRequestSchema.parse(req.body);
    res.json(
      leaveSchema.parse(
        await hr.decideLeave(
          authOf(req),
          idParam(req.params.id),
          body.decision,
          body.note,
          metaOf(req),
        ),
      ),
    );
  });
  router.post('/hr/leave/:id/withdraw', requirePermission('leave:request'), async (req, res) => {
    await hr.cancelLeave(authOf(req), idParam(req.params.id), metaOf(req));
    res.status(204).end();
  });

  router.get('/hr/payroll', requirePermission('payroll:manage'), async (req, res) => {
    res
      .set('Cache-Control', 'no-store')
      .json(payrollListSchema.parse(await hr.payroll(month.parse(req.query.month))));
  });
  router.put('/hr/payroll', requirePermission('payroll:manage'), async (req, res) => {
    const body = payrollRequestSchema.parse(req.body);
    res.json(payrollListSchema.parse(await hr.savePayroll(authOf(req), body, metaOf(req))));
  });
  router.post(
    '/hr/payroll/:month/finalize',
    requirePermission('payroll:manage'),
    async (req, res) => {
      res.json(await hr.finalizePayroll(authOf(req), month.parse(req.params.month), metaOf(req)));
    },
  );
  return router;
}
