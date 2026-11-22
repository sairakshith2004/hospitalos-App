import { z } from 'zod';

import { dateSchema, paiseSchema, reasonSchema, timestampSchema, uuidSchema } from './common';

export const locationSchema = z.object({
  id: uuidSchema,
  code: z.string(),
  name: z.string(),
  kind: z.enum(['pharmacy', 'store', 'lab', 'opd_room']),
});
export const locationListSchema = z.object({ items: z.array(locationSchema) });

/** One stock item with quantities per location (usable = active, unexpired). */
export const stockItemSchema = z.object({
  id: uuidSchema,
  sku: z.string(),
  name: z.string(),
  kind: z.enum(['medicine', 'general']),
  baseUnit: z.string(),
  reorderLevel: z.number().int(),
  active: z.boolean(),
  usableQty: z.number().int(),
  expiredQty: z.number().int(),
  nearestExpiry: dateSchema.nullable(),
  lowStock: z.boolean(),
  byLocation: z.array(
    z.object({ locationId: uuidSchema, locationName: z.string(), qty: z.number().int() }),
  ),
});
export type StockItem = z.infer<typeof stockItemSchema>;
export const stockItemListSchema = z.object({ items: z.array(stockItemSchema) });

export const BASE_UNITS = [
  'tablet',
  'capsule',
  'ml',
  'bottle',
  'tube',
  'vial',
  'sachet',
  'piece',
  'strip',
] as const;
export const DOSAGE_FORMS = [
  'tablet',
  'capsule',
  'syrup',
  'suspension',
  'injection',
  'ointment',
  'cream',
  'drops',
  'inhaler',
  'powder',
  'gel',
] as const;

export const createStockItemRequestSchema = z.strictObject({
  sku: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9-]{2,39}$/, '3–40 capital letters, digits or dashes'),
  name: z.string().trim().min(1).max(160),
  kind: z.enum(['medicine', 'general']),
  baseUnit: z.enum(BASE_UNITS),
  reorderLevel: z.number().int().min(0).max(1_000_000),
  /** Required for medicines: the product and its single active ingredient. */
  medicine: z
    .strictObject({
      dosageForm: z.enum(DOSAGE_FORMS),
      route: z.enum([
        'oral',
        'topical',
        'iv',
        'im',
        'sc',
        'inhalation',
        'ophthalmic',
        'otic',
        'nasal',
      ]),
      packSize: z.string().trim().max(40).optional(),
      rxOnly: z.boolean().default(true),
      ingredient: z.string().trim().min(1).max(120),
      strength: z.number().positive().max(100000),
      strengthUnit: z.enum(['mg', 'g', 'mcg', 'ml', 'IU', '%', 'mg/ml', 'mg/5ml']),
    })
    .optional(),
});
export const updateStockItemRequestSchema = z.strictObject({
  reorderLevel: z.number().int().min(0).max(1_000_000).optional(),
  active: z.boolean().optional(),
  reason: reasonSchema,
});

export const batchSchema = z.object({
  id: uuidSchema,
  batchNo: z.string(),
  locationId: uuidSchema,
  locationName: z.string(),
  locationKind: z.string(),
  expiryDate: dateSchema.nullable(),
  qtyOnHand: z.number().int(),
  unitCostPaise: paiseSchema,
  salePricePaise: paiseSchema,
  status: z.string(),
  expired: z.boolean(),
});
export const movementSchema = z.object({
  id: z.string(),
  occurredAt: timestampSchema,
  batchNo: z.string(),
  locationName: z.string(),
  kind: z.string(),
  qty: z.number().int(),
  balanceAfter: z.number().int(),
  reason: z.string().nullable(),
  refType: z.string().nullable(),
  actor: z.string(),
});
export const stockItemDetailSchema = z.object({
  item: stockItemSchema,
  batches: z.array(batchSchema),
  movements: z.array(movementSchema),
});

export const stockAdjustmentRequestSchema = z.strictObject({
  batchId: uuidSchema,
  direction: z.enum(['in', 'out']),
  qty: z.number().int().min(1).max(100000),
  reason: reasonSchema,
});

// ------------------------------------------------------------------ suppliers and purchasing
export const supplierRequestSchema = z.strictObject({
  name: z.string().trim().min(2).max(160),
  contactPerson: z.string().trim().max(120).optional(),
  phone: z
    .string()
    .trim()
    .regex(/^[0-9+ -]{7,20}$/, 'Digits, spaces, + or -')
    .optional(),
  email: z.email().max(254).optional(),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[0-9A-Z]{15}$/, '15 characters')
    .optional(),
  address: z.string().trim().max(300).optional(),
  active: z.boolean().default(true),
});
export const supplierSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  contactPerson: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  gstin: z.string().nullable(),
  address: z.string().nullable(),
  active: z.boolean(),
});
export const supplierListSchema = z.object({ items: z.array(supplierSchema) });

export const purchaseOrderRequestSchema = z.strictObject({
  supplierId: uuidSchema,
  locationId: uuidSchema,
  notes: z.string().trim().max(500).optional(),
  lines: z
    .array(
      z.strictObject({
        stockItemId: uuidSchema,
        qty: z.number().int().min(1).max(100000),
        unitCostPaise: z.number().int().min(0).max(1_000_000_00),
      }),
    )
    .min(1)
    .max(50),
});
export const purchaseOrderSchema = z.object({
  id: uuidSchema,
  poNo: z.string(),
  supplier: z.object({ id: uuidSchema, name: z.string() }),
  location: z.object({ id: uuidSchema, name: z.string() }),
  status: z.enum([
    'requested',
    'approved',
    'partially_received',
    'received',
    'rejected',
    'cancelled',
  ]),
  notes: z.string().nullable(),
  requestedBy: z.string(),
  requestedAt: timestampSchema,
  decidedBy: z.string().nullable(),
  decidedAt: timestampSchema.nullable(),
  decisionNote: z.string().nullable(),
  totalPaise: paiseSchema,
  lines: z.array(
    z.object({
      id: uuidSchema,
      stockItemId: uuidSchema,
      sku: z.string(),
      name: z.string(),
      qtyOrdered: z.number().int(),
      qtyReceived: z.number().int(),
      unitCostPaise: paiseSchema,
    }),
  ),
});
export type PurchaseOrder = z.infer<typeof purchaseOrderSchema>;
export const purchaseOrderListSchema = z.object({ items: z.array(purchaseOrderSchema) });

export const goodsReceiptRequestSchema = z.strictObject({
  supplierInvoiceNo: z.string().trim().max(60).optional(),
  lines: z
    .array(
      z.strictObject({
        purchaseOrderLineId: uuidSchema,
        qty: z.number().int().min(1).max(100000),
        batchNo: z.string().trim().min(1).max(40),
        expiryDate: dateSchema.optional(),
        salePricePaise: z.number().int().min(0).max(1_000_000_00),
      }),
    )
    .min(1)
    .max(50),
});
export const goodsReceiptSchema = z.object({
  id: uuidSchema,
  grnNo: z.string(),
  purchaseOrderStatus: z.string(),
});

export const transferRequestSchema = z.strictObject({
  fromBatchId: uuidSchema,
  toLocationId: uuidSchema,
  qty: z.number().int().min(1).max(100000),
  note: z.string().trim().max(300).optional(),
});
export const transferSchema = z.object({
  id: uuidSchema,
  itemName: z.string(),
  batchNo: z.string(),
  fromLocation: z.string(),
  toLocation: z.string(),
  qty: z.number().int(),
  status: z.enum(['in_transit', 'received']),
  dispatchedBy: z.string(),
  dispatchedAt: timestampSchema,
  receivedBy: z.string().nullable(),
  receivedAt: timestampSchema.nullable(),
  note: z.string().nullable(),
});
export const transferListSchema = z.object({ items: z.array(transferSchema) });

// ------------------------------------------------------------------ equipment
export const equipmentRequestSchema = z.strictObject({
  assetTag: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9-]{2,29}$/, '3–30 capital letters, digits or dashes'),
  name: z.string().trim().min(2).max(160),
  category: z.string().trim().min(2).max(60),
  departmentCode: z.string().trim().toUpperCase().optional(),
  locationNote: z.string().trim().max(120).optional(),
  purchaseDate: dateSchema.optional(),
  costPaise: z.number().int().min(0).max(1_000_000_000_00).optional(),
  nextMaintenanceDue: dateSchema.optional(),
});
export const equipmentSchema = z.object({
  id: uuidSchema,
  assetTag: z.string(),
  name: z.string(),
  category: z.string(),
  departmentCode: z.string().nullable(),
  departmentName: z.string().nullable(),
  locationNote: z.string().nullable(),
  status: z.enum(['in_service', 'under_maintenance', 'retired']),
  purchaseDate: dateSchema.nullable(),
  costPaise: paiseSchema.nullable(),
  nextMaintenanceDue: dateSchema.nullable(),
  maintenanceOverdue: z.boolean(),
});
export const equipmentListSchema = z.object({ items: z.array(equipmentSchema) });
export const allocateEquipmentRequestSchema = z.strictObject({
  departmentCode: z.string().trim().toUpperCase().optional(),
  locationNote: z.string().trim().max(120).optional(),
  status: z.enum(['in_service', 'under_maintenance', 'retired']).optional(),
  note: z.string().trim().max(300).optional(),
});
export const maintenanceRequestSchema = z.strictObject({
  kind: z.enum(['preventive', 'repair', 'calibration', 'inspection']),
  performedOn: dateSchema,
  notes: z.string().trim().min(3).max(1000),
  costPaise: z.number().int().min(0).max(1_000_000_000_00).default(0),
  vendor: z.string().trim().max(120).optional(),
  nextDue: dateSchema.optional(),
});
export const equipmentDetailSchema = z.object({
  equipment: equipmentSchema,
  allocations: z.array(
    z.object({
      at: timestampSchema,
      by: z.string(),
      departmentName: z.string().nullable(),
      locationNote: z.string().nullable(),
      note: z.string().nullable(),
    }),
  ),
  maintenance: z.array(
    z.object({
      id: z.string(),
      kind: z.string(),
      performedOn: dateSchema,
      notes: z.string(),
      costPaise: paiseSchema,
      vendor: z.string().nullable(),
      nextDue: dateSchema.nullable(),
      loggedBy: z.string(),
    }),
  ),
});
