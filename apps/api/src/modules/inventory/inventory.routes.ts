import {
  allocateEquipmentRequestSchema,
  createStockItemRequestSchema,
  decisionRequestSchema,
  equipmentDetailSchema,
  equipmentListSchema,
  equipmentRequestSchema,
  goodsReceiptRequestSchema,
  goodsReceiptSchema,
  locationListSchema,
  maintenanceRequestSchema,
  purchaseOrderListSchema,
  purchaseOrderRequestSchema,
  purchaseOrderSchema,
  reasonSchema,
  stockAdjustmentRequestSchema,
  stockItemDetailSchema,
  stockItemListSchema,
  stockItemSchema,
  supplierListSchema,
  supplierRequestSchema,
  supplierSchema,
  transferListSchema,
  transferRequestSchema,
  updateStockItemRequestSchema,
  type Permission,
} from '@hospitalos/contracts';
import { Router } from 'express';
import { z } from 'zod';

import { authOf, metaOf } from '../../http/context';
import { idParam } from '../../http/params';
import { requireAnyPermission, requirePermission } from '../../middleware/authenticate';

import type { InventoryService } from './inventory.service';

/** Who may look at stock: anyone who manages, moves, buys or approves it. */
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
const EQUIPMENT: readonly Permission[] = ['equipment:manage', 'maintenance:log'];

/** Inventory, procurement and equipment (W5). Location-specific permissions are checked in the service. */
export function inventoryRouter(inventory: InventoryService): Router {
  const router = Router();

  router.get(
    '/locations',
    requireAnyPermission([...STOCK_READERS, ...PURCHASING]),
    async (_req, res) => {
      res.json(locationListSchema.parse({ items: await inventory.locations() }));
    },
  );
  router.get('/stock-items', requireAnyPermission(STOCK_READERS), async (req, res) => {
    const q = z.string().trim().max(60).optional().parse(req.query.q);
    const low = req.query.low === 'true';
    res
      .set('Cache-Control', 'no-store')
      .json(stockItemListSchema.parse({ items: await inventory.items(q, low) }));
  });
  router.get('/stock-items/:id', requireAnyPermission(STOCK_READERS), async (req, res) => {
    res
      .set('Cache-Control', 'no-store')
      .json(stockItemDetailSchema.parse(await inventory.itemDetail(idParam(req.params.id))));
  });
  router.post('/stock-items', requirePermission('medicine:catalog_manage'), async (req, res) => {
    const body = createStockItemRequestSchema.parse(req.body);
    res
      .status(201)
      .json(stockItemSchema.parse(await inventory.createItem(authOf(req), body, metaOf(req))));
  });
  router.patch(
    '/stock-items/:id',
    requirePermission('medicine:catalog_manage'),
    async (req, res) => {
      const body = updateStockItemRequestSchema.parse(req.body);
      res.json(
        stockItemSchema.parse(
          await inventory.updateItem(authOf(req), idParam(req.params.id), body, metaOf(req)),
        ),
      );
    },
  );
  router.post(
    '/stock-adjustments',
    requireAnyPermission(['stock:adjust_pharmacy', 'stock:adjust_store']),
    async (req, res) => {
      const body = stockAdjustmentRequestSchema.parse(req.body);
      res.status(201).json(await inventory.adjust(authOf(req), body, metaOf(req)));
    },
  );

  router.get('/suppliers', requireAnyPermission(PURCHASING), async (_req, res) => {
    res.json(supplierListSchema.parse({ items: await inventory.suppliers() }));
  });
  router.post('/suppliers', requirePermission('supplier:manage'), async (req, res) => {
    const body = supplierRequestSchema.parse(req.body);
    res
      .status(201)
      .json(
        supplierSchema.parse(await inventory.saveSupplier(authOf(req), null, body, metaOf(req))),
      );
  });
  router.put('/suppliers/:id', requirePermission('supplier:manage'), async (req, res) => {
    const body = supplierRequestSchema.parse(req.body);
    res.json(
      supplierSchema.parse(
        await inventory.saveSupplier(authOf(req), idParam(req.params.id), body, metaOf(req)),
      ),
    );
  });

  router.get('/purchase-orders', requireAnyPermission(PURCHASING), async (req, res) => {
    const status = z
      .enum(['requested', 'approved', 'partially_received', 'received', 'rejected', 'cancelled'])
      .optional()
      .parse(req.query.status);
    res
      .set('Cache-Control', 'no-store')
      .json(purchaseOrderListSchema.parse({ items: await inventory.purchaseOrders(status) }));
  });
  router.get('/purchase-orders/:id', requireAnyPermission(PURCHASING), async (req, res) => {
    res
      .set('Cache-Control', 'no-store')
      .json(purchaseOrderSchema.parse(await inventory.purchaseOrder(idParam(req.params.id))));
  });
  router.post('/purchase-orders', requirePermission('po:create'), async (req, res) => {
    const body = purchaseOrderRequestSchema.parse(req.body);
    res
      .status(201)
      .json(
        purchaseOrderSchema.parse(
          await inventory.createPurchaseOrder(authOf(req), body, metaOf(req)),
        ),
      );
  });
  router.post(
    '/purchase-orders/:id/decision',
    requirePermission('po:approve'),
    async (req, res) => {
      const body = decisionRequestSchema.parse(req.body);
      res.json(
        purchaseOrderSchema.parse(
          await inventory.decidePurchaseOrder(
            authOf(req),
            idParam(req.params.id),
            body.decision,
            body.note,
            metaOf(req),
          ),
        ),
      );
    },
  );
  router.post('/purchase-orders/:id/cancel', requirePermission('po:create'), async (req, res) => {
    const body = z.strictObject({ reason: reasonSchema }).parse(req.body);
    res.json(
      purchaseOrderSchema.parse(
        await inventory.cancelPurchaseOrder(
          authOf(req),
          idParam(req.params.id),
          body.reason,
          metaOf(req),
        ),
      ),
    );
  });
  router.post(
    '/purchase-orders/:id/receipts',
    requirePermission('goods_receipt:create'),
    async (req, res) => {
      const body = goodsReceiptRequestSchema.parse(req.body);
      res
        .status(201)
        .json(
          goodsReceiptSchema.parse(
            await inventory.receiveGoods(authOf(req), idParam(req.params.id), body, metaOf(req)),
          ),
        );
    },
  );

  router.get('/stock-transfers', requireAnyPermission(TRANSFERS), async (req, res) => {
    const status = z.enum(['in_transit', 'received']).optional().parse(req.query.status);
    res
      .set('Cache-Control', 'no-store')
      .json(transferListSchema.parse({ items: await inventory.transfers(status) }));
  });
  router.post(
    '/stock-transfers',
    requireAnyPermission(['stock_transfer:dispatch_pharmacy', 'stock_transfer:dispatch_store']),
    async (req, res) => {
      const body = transferRequestSchema.parse(req.body);
      res.status(201).json(await inventory.dispatch(authOf(req), body, metaOf(req)));
    },
  );
  router.post(
    '/stock-transfers/:id/receive',
    requireAnyPermission(['stock_transfer:receive_pharmacy', 'stock_transfer:receive_store']),
    async (req, res) => {
      res.json(await inventory.receiveTransfer(authOf(req), idParam(req.params.id), metaOf(req)));
    },
  );

  router.get('/equipment', requireAnyPermission(EQUIPMENT), async (_req, res) => {
    res
      .set('Cache-Control', 'no-store')
      .json(equipmentListSchema.parse({ items: await inventory.equipment() }));
  });
  router.get('/equipment/:id', requireAnyPermission(EQUIPMENT), async (req, res) => {
    res
      .set('Cache-Control', 'no-store')
      .json(equipmentDetailSchema.parse(await inventory.equipmentDetail(idParam(req.params.id))));
  });
  router.post('/equipment', requirePermission('equipment:manage'), async (req, res) => {
    const body = equipmentRequestSchema.parse(req.body);
    res
      .status(201)
      .json(
        equipmentDetailSchema.parse(
          await inventory.createEquipment(authOf(req), body, metaOf(req)),
        ),
      );
  });
  router.post(
    '/equipment/:id/allocation',
    requirePermission('equipment:manage'),
    async (req, res) => {
      const body = allocateEquipmentRequestSchema.parse(req.body);
      res.json(
        equipmentDetailSchema.parse(
          await inventory.allocateEquipment(authOf(req), idParam(req.params.id), body, metaOf(req)),
        ),
      );
    },
  );
  router.post(
    '/equipment/:id/maintenance',
    requirePermission('maintenance:log'),
    async (req, res) => {
      const body = maintenanceRequestSchema.parse(req.body);
      res
        .status(201)
        .json(
          equipmentDetailSchema.parse(
            await inventory.logMaintenance(authOf(req), idParam(req.params.id), body, metaOf(req)),
          ),
        );
    },
  );

  return router;
}
