import {
  inboxCountsSchema,
  messageListSchema,
  messageSchema,
  noticeListSchema,
  noticeRequestSchema,
  notificationListSchema,
  sendMessageRequestSchema,
  taskListSchema,
  taskRequestSchema,
  taskSchema,
  taskUpdateRequestSchema,
  userDirectorySchema,
} from '@hospitalos/contracts';
import { Router } from 'express';
import { z } from 'zod';

import { authOf, metaOf } from '../../http/context';
import { idParam } from '../../http/params';
import { requirePermission } from '../../middleware/authenticate';

import type { CommsService } from './comms.service';

/** Internal communication (W5). Reading one's own inbox needs only a session. */
export function commsRouter(comms: CommsService): Router {
  const router = Router();
  router.get('/inbox/counts', async (req, res) => {
    res
      .set('Cache-Control', 'no-store')
      .json(inboxCountsSchema.parse(await comms.counts(authOf(req))));
  });
  router.get('/directory', requirePermission('message:send'), async (_req, res) => {
    res.json(userDirectorySchema.parse({ items: await comms.directory() }));
  });
  router.get('/messages', async (req, res) => {
    const box = z.enum(['inbox', 'sent']).default('inbox').parse(req.query.box);
    res
      .set('Cache-Control', 'no-store')
      .json(messageListSchema.parse({ items: await comms.messages(authOf(req), box) }));
  });
  router.get('/messages/:id', async (req, res) => {
    res
      .set('Cache-Control', 'no-store')
      .json(messageSchema.parse(await comms.open(authOf(req), idParam(req.params.id))));
  });
  router.post('/messages', requirePermission('message:send'), async (req, res) => {
    const body = sendMessageRequestSchema.parse(req.body);
    res.status(201).json(messageSchema.parse(await comms.send(authOf(req), body, metaOf(req))));
  });
  router.get('/notifications', async (req, res) => {
    res
      .set('Cache-Control', 'no-store')
      .json(notificationListSchema.parse(await comms.notifications(authOf(req))));
  });
  router.post('/notifications/read', async (req, res) => {
    const body = z
      .strictObject({ id: z.union([z.literal('all'), z.string().regex(/^\d{1,18}$/)]) })
      .parse(req.body);
    await comms.markNotifications(authOf(req), body.id);
    res.status(204).end();
  });
  router.get('/notices', async (_req, res) => {
    res
      .set('Cache-Control', 'no-store')
      .json(noticeListSchema.parse({ items: await comms.notices() }));
  });
  router.post('/notices', requirePermission('notice:publish'), async (req, res) => {
    const body = noticeRequestSchema.parse(req.body);
    res.status(201).json(
      noticeListSchema.parse({
        items: await comms.publishNotice(authOf(req), body, metaOf(req)),
      }),
    );
  });
  router.get('/tasks', async (req, res) => {
    res
      .set('Cache-Control', 'no-store')
      .json(taskListSchema.parse({ items: await comms.tasks(authOf(req)) }));
  });
  router.post('/tasks', requirePermission('message:send'), async (req, res) => {
    const body = taskRequestSchema.parse(req.body);
    res.status(201).json(taskSchema.parse(await comms.createTask(authOf(req), body, metaOf(req))));
  });
  router.patch('/tasks/:id', async (req, res) => {
    const body = taskUpdateRequestSchema.parse(req.body);
    res.json(
      taskSchema.parse(
        await comms.updateTask(authOf(req), idParam(req.params.id), body.status, metaOf(req)),
      ),
    );
  });
  return router;
}
