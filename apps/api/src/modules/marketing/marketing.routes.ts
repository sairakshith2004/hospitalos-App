import {
  campaignActivityListSchema,
  campaignActivityRequestSchema,
  campaignListSchema,
  campaignRequestSchema,
  campaignSchema,
  enquiryFollowUpRequestSchema,
  enquiryListSchema,
  enquiryRequestSchema,
  enquirySchema,
  enquiryUpdateRequestSchema,
  marketingSummarySchema,
  reportQuerySchema,
} from '@hospitalos/contracts';
import { Router } from 'express';
import { z } from 'zod';

import { authOf, metaOf } from '../../http/context';
import { idParam } from '../../http/params';
import { requireAnyPermission, requirePermission } from '../../middleware/authenticate';

import type { MarketingService } from './marketing.service';

/** Marketing and outreach (W5). No endpoint sends any message. */
export function marketingRouter(marketing: MarketingService): Router {
  const router = Router();
  router.get(
    '/campaigns',
    requireAnyPermission(['campaign:manage', 'report:marketing', 'enquiry:manage']),
    async (_req, res) => {
      res
        .set('Cache-Control', 'no-store')
        .json(campaignListSchema.parse({ items: await marketing.campaigns() }));
    },
  );
  router.post('/campaigns', requirePermission('campaign:manage'), async (req, res) => {
    const body = campaignRequestSchema.parse(req.body);
    res
      .status(201)
      .json(
        campaignSchema.parse(await marketing.saveCampaign(authOf(req), null, body, metaOf(req))),
      );
  });
  router.put('/campaigns/:id', requirePermission('campaign:manage'), async (req, res) => {
    const body = campaignRequestSchema.parse(req.body);
    res.json(
      campaignSchema.parse(
        await marketing.saveCampaign(authOf(req), idParam(req.params.id), body, metaOf(req)),
      ),
    );
  });
  router.get(
    '/campaigns/:id/activities',
    requireAnyPermission(['campaign:manage', 'report:marketing']),
    async (req, res) => {
      res.set('Cache-Control', 'no-store').json(
        campaignActivityListSchema.parse({
          items: await marketing.activities(idParam(req.params.id)),
        }),
      );
    },
  );
  router.post(
    '/campaigns/:id/activities',
    requirePermission('campaign:manage'),
    async (req, res) => {
      const body = campaignActivityRequestSchema.parse(req.body);
      res.status(201).json(
        campaignActivityListSchema.parse({
          items: await marketing.logActivity(
            authOf(req),
            idParam(req.params.id),
            body,
            metaOf(req),
          ),
        }),
      );
    },
  );

  router.get('/enquiries', requirePermission('enquiry:manage'), async (req, res) => {
    const status = z
      .enum(['new', 'contacted', 'converted', 'lost'])
      .optional()
      .parse(req.query.status);
    res
      .set('Cache-Control', 'no-store')
      .json(enquiryListSchema.parse({ items: await marketing.enquiries(status) }));
  });
  router.get('/enquiries/:id', requirePermission('enquiry:manage'), async (req, res) => {
    res
      .set('Cache-Control', 'no-store')
      .json(enquirySchema.parse(await marketing.enquiry(idParam(req.params.id))));
  });
  router.post('/enquiries', requirePermission('enquiry:manage'), async (req, res) => {
    const body = enquiryRequestSchema.parse(req.body);
    res
      .status(201)
      .json(enquirySchema.parse(await marketing.createEnquiry(authOf(req), body, metaOf(req))));
  });
  router.patch('/enquiries/:id', requirePermission('enquiry:manage'), async (req, res) => {
    const body = enquiryUpdateRequestSchema.parse(req.body);
    res.json(
      enquirySchema.parse(
        await marketing.updateEnquiry(authOf(req), idParam(req.params.id), body, metaOf(req)),
      ),
    );
  });
  router.post(
    '/enquiries/:id/follow-ups',
    requirePermission('enquiry:manage'),
    async (req, res) => {
      const body = enquiryFollowUpRequestSchema.parse(req.body);
      res
        .status(201)
        .json(
          enquirySchema.parse(
            await marketing.logFollowUp(authOf(req), idParam(req.params.id), body, metaOf(req)),
          ),
        );
    },
  );
  router.get('/reports/marketing', requirePermission('report:marketing'), async (req, res) => {
    const { from, to } = reportQuerySchema.parse(req.query);
    res
      .set('Cache-Control', 'no-store')
      .json(marketingSummarySchema.parse(await marketing.summary(from, to)));
  });
  return router;
}
