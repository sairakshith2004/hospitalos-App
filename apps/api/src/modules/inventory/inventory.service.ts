import type { Permission } from '@hospitalos/contracts';
import { sql } from 'drizzle-orm';
import { z } from 'zod';

import { userActor, writeAudit } from '../../audit';
import type { AuthContext, RequestMeta } from '../../http/context';
import {
  bigintNumber,
  dateText,
  many,
  maybeOne,
  nullableTimestamptz,
  one,
  run,
  timestamptz,
  transaction,
  type Db,
  type Executor,
} from '../../db/sql';
import { nextDocumentNumber } from '../billing/billing.core';
import { notFound, TODAY } from '../shared/access';
import {
  assertDifferentPerson,
  conflict,
  forbidden,
  invalidState,
  notify,
  notifyHolders,
  staffName,
  unprocessable,
} from '../shared/ops';

type LocationKind = 'pharmacy' | 'store' | 'lab' | 'opd_room';

/** Which permission moves stock at a location: pharmacy stock vs the main store (canonical split). */
function adjustPermission(kind: LocationKind): Permission {
  return kind === 'pharmacy' ? 'stock:adjust_pharmacy' : 'stock:adjust_store';
}
function dispatchPermission(kind: LocationKind): Permission {
  return kind === 'pharmacy' ? 'stock_transfer:dispatch_pharmacy' : 'stock_transfer:dispatch_store';
}
function receivePermission(kind: LocationKind): Permission {
  return kind === 'pharmacy' ? 'stock_transfer:receive_pharmacy' : 'stock_transfer:receive_store';
}

const itemRow = z.object({
  id: z.uuid(),
  sku: z.string(),
  name: z.string(),
  kind: z.enum(['medicine', 'general']),
  base_unit: z.string(),
  reorder_level: z.number(),
  active: z.boolean(),
  usable: bigintNumber,
  expired: bigintNumber,
  nearest_expiry: dateText.nullable(),
  by_location: z
    .array(z.object({ locationId: z.uuid(), locationName: z.string(), qty: z.number() }))
    .nullable(),
});
const ITEM_SELECT = sql`select si.id, si.sku, coalesce(mp.brand_name, si.name) as name, si.kind, si.base_unit, si.reorder_level, si.active,
    coalesce((select sum(b.qty_on_hand) from stock_batches b where b.stock_item_id = si.id and b.status = 'active' and (b.expiry_date is null or b.expiry_date >= ${TODAY})), 0) as usable,
    coalesce((select sum(b.qty_on_hand) from stock_batches b where b.stock_item_id = si.id and b.expiry_date < ${TODAY}), 0) as expired,
    (select min(b.expiry_date)::text from stock_batches b where b.stock_item_id = si.id and b.status = 'active' and b.qty_on_hand > 0 and b.expiry_date >= ${TODAY}) as nearest_expiry,
    (select json_agg(json_build_object('locationId', l.id, 'locationName', l.name, 'qty', t.qty) order by l.name)
       from (select b.location_id, sum(b.qty_on_hand)::int as qty from stock_batches b where b.stock_item_id = si.id and b.qty_on_hand > 0 group by b.location_id) t
       join locations l on l.id = t.location_id) as by_location
  from stock_items si left join medicine_products mp on mp.stock_item_id = si.id`;
const toItem = (r: z.infer<typeof itemRow>) => ({
  id: r.id,
  sku: r.sku,
  name: r.name,
  kind: r.kind,
  baseUnit: r.base_unit,
  reorderLevel: r.reorder_level,
  active: r.active,
  usableQty: r.usable,
  expiredQty: r.expired,
  nearestExpiry: r.nearest_expiry,
  lowStock: r.active && r.usable <= r.reorder_level,
  byLocation: r.by_location ?? [],
});

const poRow = z.object({
  id: z.uuid(),
  po_no: z.string(),
  supplier_id: z.uuid(),
  supplier_name: z.string(),
  location_id: z.uuid(),
  location_name: z.string(),
  status: z.enum([
    'requested',
    'approved',
    'partially_received',
    'received',
    'rejected',
    'cancelled',
  ]),
  notes: z.string().nullable(),
  requested_by_id: z.uuid(),
  requested_by: z.string(),
  requested_at: timestamptz,
  decided_by: z.string().nullable(),
  decided_at: nullableTimestamptz,
  decision_note: z.string().nullable(),
  lines: z.array(
    z.object({
      id: z.uuid(),
      stockItemId: z.uuid(),
      sku: z.string(),
      name: z.string(),
      qtyOrdered: z.number(),
      qtyReceived: z.number(),
      unitCostPaise: z.number(),
    }),
  ),
});
const PO_SELECT = sql`select po.id, po.po_no, s.id as supplier_id, s.name as supplier_name, l.id as location_id, l.name as location_name, po.status, po.notes,
    po.requested_by as requested_by_id, ${staffName(sql`po.requested_by`)} as requested_by, po.requested_at,
    ${staffName(sql`po.decided_by`)} as decided_by, po.decided_at, po.decision_note,
    coalesce((select json_agg(json_build_object('id', pl.id, 'stockItemId', pl.stock_item_id, 'sku', si.sku, 'name', coalesce(mp.brand_name, si.name),
              'qtyOrdered', pl.qty_ordered, 'qtyReceived', pl.qty_received, 'unitCostPaise', pl.unit_cost_paise) order by si.sku)
       from purchase_order_lines pl join stock_items si on si.id = pl.stock_item_id left join medicine_products mp on mp.stock_item_id = si.id
      where pl.purchase_order_id = po.id), '[]'::json) as lines
  from purchase_orders po join suppliers s on s.id = po.supplier_id join locations l on l.id = po.location_id`;
const toPo = (r: z.infer<typeof poRow>) => ({
  id: r.id,
  poNo: r.po_no,
  supplier: { id: r.supplier_id, name: r.supplier_name },
  location: { id: r.location_id, name: r.location_name },
  status: r.status,
  notes: r.notes,
  requestedBy: r.requested_by,
  requestedAt: r.requested_at,
  decidedBy: r.decided_by,
  decidedAt: r.decided_at,
  decisionNote: r.decision_note,
  totalPaise: r.lines.reduce((sum, l) => sum + l.qtyOrdered * l.unitCostPaise, 0),
  lines: r.lines,
});

const supplierRow = z.object({
  id: z.uuid(),
  name: z.string(),
  contact_person: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  gstin: z.string().nullable(),
  address: z.string().nullable(),
  active: z.boolean(),
});
const toSupplier = (r: z.infer<typeof supplierRow>) => ({
  id: r.id,
  name: r.name,
  contactPerson: r.contact_person,
  phone: r.phone,
  email: r.email,
  gstin: r.gstin,
  address: r.address,
  active: r.active,
});

const equipmentRow = z.object({
  id: z.uuid(),
  asset_tag: z.string(),
  name: z.string(),
  category: z.string(),
  department_code: z.string().nullable(),
  department_name: z.string().nullable(),
  location_note: z.string().nullable(),
  status: z.enum(['in_service', 'under_maintenance', 'retired']),
  purchase_date: dateText.nullable(),
  cost_paise: bigintNumber.nullable(),
  next_maintenance_due: dateText.nullable(),
  overdue: z.boolean(),
});
const EQUIPMENT_SELECT = sql`select e.id, e.asset_tag, e.name, e.category, d.code as department_code, d.name as department_name, e.location_note, e.status,
    e.purchase_date::text as purchase_date, e.cost_paise, e.next_maintenance_due::text as next_maintenance_due,
    (e.status <> 'retired' and e.next_maintenance_due is not null and e.next_maintenance_due < ${TODAY}) as overdue
  from equipment e left join departments d on d.id = e.department_id`;
const toEquipment = (r: z.infer<typeof equipmentRow>) => ({
  id: r.id,
  assetTag: r.asset_tag,
  name: r.name,
  category: r.category,
  departmentCode: r.department_code,
  departmentName: r.department_name,
  locationNote: r.location_note,
  status: r.status,
  purchaseDate: r.purchase_date,
  costPaise: r.cost_paise,
  nextMaintenanceDue: r.next_maintenance_due,
  maintenanceOverdue: r.overdue,
});

async function departmentIdOf(tx: Executor, code: string | undefined): Promise<string | null> {
  if (code === undefined || code === '') return null;
  const d = await maybeOne(
    tx,
    sql`select id from departments where code = ${code} and active`,
    z.object({ id: z.uuid() }),
  );
  if (!d) throw unprocessable('Unknown department.');
  return d.id;
}

/** Adds stock to a batch (creating it at the location when new) and records the movement. */
async function addToBatch(
  tx: Executor,
  input: {
    stockItemId: string;
    locationId: string;
    batchNo: string;
    expiryDate: string | null;
    unitCostPaise: number;
    salePricePaise: number;
    qty: number;
    kind: 'receipt' | 'transfer_in';
    refType: string;
    refId: string;
    actorId: string;
  },
): Promise<{ batchId: string; movementId: string }> {
  await run(
    tx,
    sql`insert into stock_batches (stock_item_id, location_id, batch_no, expiry_date, unit_cost_paise, sale_price_paise, qty_on_hand)
        values (${input.stockItemId}, ${input.locationId}, ${input.batchNo}, ${input.expiryDate}, ${input.unitCostPaise}, ${input.salePricePaise}, 0)
        on conflict (stock_item_id, location_id, batch_no) do nothing`,
  );
  const batch = await one(
    tx,
    sql`select id, expiry_date::text as expiry_date from stock_batches
         where stock_item_id = ${input.stockItemId} and location_id = ${input.locationId} and batch_no = ${input.batchNo} for update`,
    z.object({ id: z.uuid(), expiry_date: dateText.nullable() }),
  );
  if (
    input.expiryDate !== null &&
    batch.expiry_date !== null &&
    batch.expiry_date !== input.expiryDate
  ) {
    throw unprocessable(
      `Batch ${input.batchNo} already exists here with expiry ${batch.expiry_date}. Check the batch number.`,
    );
  }
  const updated = await one(
    tx,
    sql`update stock_batches set qty_on_hand = qty_on_hand + ${input.qty} where id = ${batch.id} returning qty_on_hand`,
    z.object({ qty_on_hand: z.number() }),
  );
  const movement = await one(
    tx,
    sql`insert into stock_movements (batch_id, kind, qty, balance_after, reason, ref_type, ref_id, performed_by)
        values (${batch.id}, ${input.kind}, ${input.qty}, ${updated.qty_on_hand}, null, ${input.refType}, ${input.refId}, ${input.actorId})
        returning id`,
    z.object({ id: bigintNumber }),
  );
  return { batchId: batch.id, movementId: String(movement.id) };
}

/**
 * Inventory and procurement (W5). Stock only changes through movements written in the same
 * transaction under a row lock; quantities can never go negative (database CHECK).
 */
export function createInventoryService(db: Db) {
  const poById = async (ex: Executor, id: string) => {
    const r = await maybeOne(ex, sql`${PO_SELECT} where po.id = ${id}`, poRow);
    if (!r) throw notFound();
    return toPo(r);
  };

  return {
    async locations() {
      return many(
        db,
        sql`select id, code, name, kind from locations where active order by kind, name`,
        z.object({
          id: z.uuid(),
          code: z.string(),
          name: z.string(),
          kind: z.enum(['pharmacy', 'store', 'lab', 'opd_room']),
        }),
      );
    },

    async items(q: string | undefined, lowOnly: boolean) {
      const pattern = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
      const rows = await many(
        db,
        sql`${ITEM_SELECT} where (${pattern}::text is null or si.sku ilike ${pattern} or si.name ilike ${pattern} or mp.brand_name ilike ${pattern})
             order by si.active desc, coalesce(mp.brand_name, si.name) limit 500`,
        itemRow,
      );
      const items = rows.map(toItem);
      return lowOnly ? items.filter((i) => i.lowStock) : items;
    },

    async itemDetail(id: string) {
      const r = await maybeOne(db, sql`${ITEM_SELECT} where si.id = ${id}`, itemRow);
      if (!r) throw notFound();
      const batches = await many(
        db,
        sql`select b.id, b.batch_no, l.id as location_id, l.name as location_name, l.kind as location_kind, b.expiry_date::text as expiry_date,
                   b.qty_on_hand, b.unit_cost_paise, b.sale_price_paise, b.status, (b.expiry_date is not null and b.expiry_date < ${TODAY}) as expired
              from stock_batches b join locations l on l.id = b.location_id where b.stock_item_id = ${id}
             order by (b.qty_on_hand = 0), b.expiry_date nulls last, b.batch_no`,
        z.object({
          id: z.uuid(),
          batch_no: z.string(),
          location_id: z.uuid(),
          location_name: z.string(),
          location_kind: z.string(),
          expiry_date: dateText.nullable(),
          qty_on_hand: z.number(),
          unit_cost_paise: bigintNumber,
          sale_price_paise: bigintNumber,
          status: z.string(),
          expired: z.boolean(),
        }),
      );
      const movements = await many(
        db,
        sql`select m.id, m.occurred_at, b.batch_no, l.name as location_name, m.kind, m.qty, m.balance_after, m.reason, m.ref_type,
                   coalesce(${staffName(sql`m.performed_by`)}, m.actor_label, 'system') as actor
              from stock_movements m join stock_batches b on b.id = m.batch_id join locations l on l.id = b.location_id
             where b.stock_item_id = ${id} order by m.occurred_at desc, m.id desc limit 200`,
        z.object({
          id: bigintNumber,
          occurred_at: timestamptz,
          batch_no: z.string(),
          location_name: z.string(),
          kind: z.string(),
          qty: z.number(),
          balance_after: z.number(),
          reason: z.string().nullable(),
          ref_type: z.string().nullable(),
          actor: z.string(),
        }),
      );
      return {
        item: toItem(r),
        batches: batches.map((b) => ({
          id: b.id,
          batchNo: b.batch_no,
          locationId: b.location_id,
          locationName: b.location_name,
          locationKind: b.location_kind,
          expiryDate: b.expiry_date,
          qtyOnHand: b.qty_on_hand,
          unitCostPaise: b.unit_cost_paise,
          salePricePaise: b.sale_price_paise,
          status: b.status,
          expired: b.expired,
        })),
        movements: movements.map((m) => ({
          id: String(m.id),
          occurredAt: m.occurred_at,
          batchNo: m.batch_no,
          locationName: m.location_name,
          kind: m.kind,
          qty: m.qty,
          balanceAfter: m.balance_after,
          reason: m.reason,
          refType: m.ref_type,
          actor: m.actor,
        })),
      };
    },

    async createItem(
      actor: AuthContext,
      input: {
        sku: string;
        name: string;
        kind: 'medicine' | 'general';
        baseUnit: string;
        reorderLevel: number;
        medicine?:
          | {
              dosageForm: string;
              route: string;
              packSize?: string | undefined;
              rxOnly: boolean;
              ingredient: string;
              strength: number;
              strengthUnit: string;
            }
          | undefined;
      },
      meta: RequestMeta,
    ) {
      if (input.kind === 'medicine' && !input.medicine)
        throw unprocessable('Give the medicine details (form, route, ingredient and strength).');
      const id = await transaction(db, async (tx) => {
        const exists = await maybeOne(
          tx,
          sql`select id from stock_items where sku = ${input.sku}`,
          z.object({ id: z.uuid() }),
        );
        if (exists) throw conflict('An item with this SKU already exists.');
        const row = await one(
          tx,
          sql`insert into stock_items (sku, kind, name, base_unit, reorder_level, tracks_expiry)
              values (${input.sku}, ${input.kind}, ${input.name}, ${input.baseUnit}, ${input.reorderLevel}, ${input.kind === 'medicine'}) returning id`,
          z.object({ id: z.uuid() }),
        );
        if (input.medicine) {
          const m = input.medicine;
          await run(
            tx,
            sql`insert into medicine_products (stock_item_id, brand_name, dosage_form, route, pack_size, rx_only)
                values (${row.id}, ${input.name}, ${m.dosageForm}, ${m.route}, ${m.packSize ?? null}, ${m.rxOnly})`,
          );
          await run(
            tx,
            sql`insert into ingredients (name) values (${m.ingredient}) on conflict (name) do nothing`,
          );
          await run(
            tx,
            sql`insert into product_ingredients (product_id, ingredient_id, strength_value, strength_unit)
                select ${row.id}, id, ${m.strength}, ${m.strengthUnit} from ingredients where name = ${m.ingredient}`,
          );
        }
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'stock_item.created',
          entityType: 'stock_item',
          entityId: row.id,
          changes: { sku: input.sku, kind: input.kind },
        });
        return row.id;
      });
      return (await this.itemDetail(id)).item;
    },

    async updateItem(
      actor: AuthContext,
      id: string,
      input: { reorderLevel?: number | undefined; active?: boolean | undefined; reason: string },
      meta: RequestMeta,
    ) {
      await transaction(db, async (tx) => {
        const n = await run(
          tx,
          sql`update stock_items set reorder_level = coalesce(${input.reorderLevel ?? null}::int, reorder_level),
                     active = coalesce(${input.active ?? null}::boolean, active) where id = ${id}`,
        );
        if (n === 0) throw notFound();
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'stock_item.updated',
          entityType: 'stock_item',
          entityId: id,
          changes: { reorderLevel: input.reorderLevel, active: input.active },
          reason: input.reason,
        });
      });
      return (await this.itemDetail(id)).item;
    },

    async adjust(
      actor: AuthContext,
      input: { batchId: string; direction: 'in' | 'out'; qty: number; reason: string },
      meta: RequestMeta,
    ) {
      return transaction(db, async (tx) => {
        const b = await maybeOne(
          tx,
          sql`select b.id, b.qty_on_hand, b.stock_item_id, l.kind from stock_batches b join locations l on l.id = b.location_id where b.id = ${input.batchId} for update of b`,
          z.object({
            id: z.uuid(),
            qty_on_hand: z.number(),
            stock_item_id: z.uuid(),
            kind: z.enum(['pharmacy', 'store', 'lab', 'opd_room']),
          }),
        );
        if (!b) throw notFound();
        if (!actor.permissions.has(adjustPermission(b.kind)))
          throw forbidden('You may not adjust stock at this location.');
        const delta = input.direction === 'in' ? input.qty : -input.qty;
        if (b.qty_on_hand + delta < 0)
          throw unprocessable(`Only ${String(b.qty_on_hand)} on hand in this batch.`);
        const updated = await one(
          tx,
          sql`update stock_batches set qty_on_hand = qty_on_hand + ${delta} where id = ${b.id} returning qty_on_hand`,
          z.object({ qty_on_hand: z.number() }),
        );
        await run(
          tx,
          sql`insert into stock_movements (batch_id, kind, qty, balance_after, reason, ref_type, performed_by)
              values (${b.id}, ${input.direction === 'in' ? 'adjustment_in' : 'adjustment_out'}, ${delta}, ${updated.qty_on_hand}, ${input.reason}, 'adjustment', ${actor.userId})`,
        );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'stock.adjusted',
          entityType: 'stock_batch',
          entityId: b.id,
          changes: { delta, balanceAfter: updated.qty_on_hand },
          reason: input.reason,
        });
        return { balanceAfter: updated.qty_on_hand };
      });
    },

    // ---------------------------------------------------------------- suppliers
    async suppliers() {
      return (
        await many(
          db,
          sql`select id, name, contact_person, phone, email, gstin, address, active from suppliers order by active desc, name`,
          supplierRow,
        )
      ).map(toSupplier);
    },
    async saveSupplier(
      actor: AuthContext,
      id: string | null,
      input: {
        name: string;
        contactPerson?: string | undefined;
        phone?: string | undefined;
        email?: string | undefined;
        gstin?: string | undefined;
        address?: string | undefined;
        active: boolean;
      },
      meta: RequestMeta,
    ) {
      const savedId = await transaction(db, async (tx) => {
        const dup = await maybeOne(
          tx,
          sql`select id from suppliers where lower(name) = lower(${input.name}) and id is distinct from ${id}::uuid`,
          z.object({ id: z.uuid() }),
        );
        if (dup) throw conflict('A supplier with this name already exists.');
        const row =
          id === null
            ? await one(
                tx,
                sql`insert into suppliers (name, contact_person, phone, email, gstin, address, active)
                    values (${input.name}, ${input.contactPerson ?? null}, ${input.phone ?? null}, ${input.email ?? null}, ${input.gstin ?? null}, ${input.address ?? null}, ${input.active})
                    returning id`,
                z.object({ id: z.uuid() }),
              )
            : await maybeOne(
                tx,
                sql`update suppliers set name = ${input.name}, contact_person = ${input.contactPerson ?? null}, phone = ${input.phone ?? null},
                           email = ${input.email ?? null}, gstin = ${input.gstin ?? null}, address = ${input.address ?? null}, active = ${input.active}
                     where id = ${id} returning id`,
                z.object({ id: z.uuid() }),
              );
        if (!row) throw notFound();
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: id === null ? 'supplier.created' : 'supplier.updated',
          entityType: 'supplier',
          entityId: row.id,
          changes: { name: input.name, active: input.active },
        });
        return row.id;
      });
      return toSupplier(
        await one(
          db,
          sql`select id, name, contact_person, phone, email, gstin, address, active from suppliers where id = ${savedId}`,
          supplierRow,
        ),
      );
    },

    // ---------------------------------------------------------------- purchase orders
    async purchaseOrders(status?: string) {
      const rows = await many(
        db,
        sql`${PO_SELECT} where (${status ?? null}::text is null or po.status = ${status ?? null}) order by po.requested_at desc limit 200`,
        poRow,
      );
      return rows.map(toPo);
    },
    purchaseOrder: (id: string) => poById(db, id),

    async createPurchaseOrder(
      actor: AuthContext,
      input: {
        supplierId: string;
        locationId: string;
        notes?: string | undefined;
        lines: readonly { stockItemId: string; qty: number; unitCostPaise: number }[];
      },
      meta: RequestMeta,
    ) {
      const ids = new Set(input.lines.map((l) => l.stockItemId));
      if (ids.size !== input.lines.length)
        throw unprocessable('Each item may appear only once in a purchase order.');
      const id = await transaction(db, async (tx) => {
        const supplier = await maybeOne(
          tx,
          sql`select active from suppliers where id = ${input.supplierId}`,
          z.object({ active: z.boolean() }),
        );
        if (!supplier?.active) throw unprocessable('Choose an active supplier.');
        const location = await maybeOne(
          tx,
          sql`select kind from locations where id = ${input.locationId} and active`,
          z.object({ kind: z.string() }),
        );
        if (!location || (location.kind !== 'store' && location.kind !== 'pharmacy'))
          throw unprocessable('Deliveries go to the store or the pharmacy.');
        const poNo = await nextDocumentNumber(tx, 'purchase_order');
        const po = await one(
          tx,
          sql`insert into purchase_orders (po_no, supplier_id, location_id, notes, requested_by)
              values (${poNo}, ${input.supplierId}, ${input.locationId}, ${input.notes ?? null}, ${actor.userId}) returning id`,
          z.object({ id: z.uuid() }),
        );
        for (const l of input.lines) {
          const item = await maybeOne(
            tx,
            sql`select active from stock_items where id = ${l.stockItemId}`,
            z.object({ active: z.boolean() }),
          );
          if (!item?.active) throw unprocessable('Every line must be an active stock item.');
          await run(
            tx,
            sql`insert into purchase_order_lines (purchase_order_id, stock_item_id, qty_ordered, unit_cost_paise)
                values (${po.id}, ${l.stockItemId}, ${l.qty}, ${l.unitCostPaise})`,
          );
        }
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'purchase_order.requested',
          entityType: 'purchase_order',
          entityId: po.id,
          changes: { poNo, lines: input.lines.length },
        });
        await notifyHolders(
          tx,
          'po:approve',
          'po.requested',
          `Purchase order ${poNo} needs approval`,
          `/inventory/purchase-orders`,
          actor.userId,
        );
        return po.id;
      });
      return poById(db, id);
    },

    async decidePurchaseOrder(
      actor: AuthContext,
      id: string,
      decision: 'approve' | 'reject',
      note: string | undefined,
      meta: RequestMeta,
    ) {
      await transaction(db, async (tx) => {
        const po = await maybeOne(
          tx,
          sql`select status, requested_by, po_no from purchase_orders where id = ${id} for update`,
          z.object({ status: z.string(), requested_by: z.uuid(), po_no: z.string() }),
        );
        if (!po) throw notFound();
        if (po.status !== 'requested')
          throw invalidState('This purchase order has already been decided.');
        assertDifferentPerson(po.requested_by, actor.userId, 'a purchase order');
        await run(
          tx,
          sql`update purchase_orders set status = ${decision === 'approve' ? 'approved' : 'rejected'}, decided_by = ${actor.userId}, decided_at = now(),
                     decision_note = ${note ?? null} where id = ${id}`,
        );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: decision === 'approve' ? 'purchase_order.approved' : 'purchase_order.rejected',
          entityType: 'purchase_order',
          entityId: id,
          reason: note ?? null,
        });
        await notify(
          tx,
          po.requested_by,
          'po.decided',
          `Purchase order ${po.po_no} ${decision === 'approve' ? 'approved' : 'rejected'}`,
          '/inventory/purchase-orders',
        );
      });
      return poById(db, id);
    },

    async cancelPurchaseOrder(actor: AuthContext, id: string, reason: string, meta: RequestMeta) {
      await transaction(db, async (tx) => {
        const po = await maybeOne(
          tx,
          sql`select status from purchase_orders where id = ${id} for update`,
          z.object({ status: z.string() }),
        );
        if (!po) throw notFound();
        if (po.status !== 'requested')
          throw invalidState(
            'Only a purchase order that is still waiting for approval can be cancelled.',
          );
        await run(
          tx,
          sql`update purchase_orders set status = 'cancelled', decision_note = ${reason} where id = ${id}`,
        );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'purchase_order.cancelled',
          entityType: 'purchase_order',
          entityId: id,
          reason,
        });
      });
      return poById(db, id);
    },

    async receiveGoods(
      actor: AuthContext,
      id: string,
      input: {
        supplierInvoiceNo?: string | undefined;
        lines: readonly {
          purchaseOrderLineId: string;
          qty: number;
          batchNo: string;
          expiryDate?: string | undefined;
          salePricePaise: number;
        }[];
      },
      meta: RequestMeta,
    ) {
      return transaction(db, async (tx) => {
        const po = await maybeOne(
          tx,
          sql`select status, location_id from purchase_orders where id = ${id} for update`,
          z.object({ status: z.string(), location_id: z.uuid() }),
        );
        if (!po) throw notFound();
        if (po.status !== 'approved' && po.status !== 'partially_received')
          throw invalidState('Goods can be received only against an approved purchase order.');
        const grnNo = await nextDocumentNumber(tx, 'goods_receipt');
        const grn = await one(
          tx,
          sql`insert into goods_receipts (grn_no, purchase_order_id, supplier_invoice_no, received_by) values (${grnNo}, ${id}, ${input.supplierInvoiceNo ?? null}, ${actor.userId}) returning id`,
          z.object({ id: z.uuid() }),
        );
        for (const l of input.lines) {
          const line = await maybeOne(
            tx,
            sql`select pl.id, pl.stock_item_id, pl.qty_ordered, pl.qty_received, pl.unit_cost_paise, si.tracks_expiry
                  from purchase_order_lines pl join stock_items si on si.id = pl.stock_item_id
                 where pl.id = ${l.purchaseOrderLineId} and pl.purchase_order_id = ${id} for update of pl`,
            z.object({
              id: z.uuid(),
              stock_item_id: z.uuid(),
              qty_ordered: z.number(),
              qty_received: z.number(),
              unit_cost_paise: bigintNumber,
              tracks_expiry: z.boolean(),
            }),
          );
          if (!line) throw unprocessable('A received line does not belong to this purchase order.');
          if (line.qty_received + l.qty > line.qty_ordered)
            throw unprocessable(
              `More than ordered for one line (${String(line.qty_ordered - line.qty_received)} remaining).`,
            );
          if (line.tracks_expiry && !l.expiryDate)
            throw unprocessable('Medicines need an expiry date.');
          const added = await addToBatch(tx, {
            stockItemId: line.stock_item_id,
            locationId: po.location_id,
            batchNo: l.batchNo,
            expiryDate: l.expiryDate ?? null,
            unitCostPaise: line.unit_cost_paise,
            salePricePaise: l.salePricePaise,
            qty: l.qty,
            kind: 'receipt',
            refType: 'goods_receipt',
            refId: grnNo,
            actorId: actor.userId,
          });
          await run(
            tx,
            sql`update purchase_order_lines set qty_received = qty_received + ${l.qty} where id = ${line.id}`,
          );
          await run(
            tx,
            sql`insert into goods_receipt_lines (goods_receipt_id, purchase_order_line_id, batch_id, qty, stock_movement_id)
                values (${grn.id}, ${line.id}, ${added.batchId}, ${l.qty}, ${added.movementId}::bigint)`,
          );
        }
        const remaining = await one(
          tx,
          sql`select coalesce(sum(qty_ordered - qty_received), 0)::int as n from purchase_order_lines where purchase_order_id = ${id}`,
          z.object({ n: z.number() }),
        );
        const status = remaining.n === 0 ? 'received' : 'partially_received';
        await run(tx, sql`update purchase_orders set status = ${status} where id = ${id}`);
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'goods.received',
          entityType: 'purchase_order',
          entityId: id,
          changes: { grnNo, lines: input.lines.length },
        });
        return { id: grn.id, grnNo, purchaseOrderStatus: status };
      });
    },

    // ---------------------------------------------------------------- transfers
    async transfers(status?: string) {
      const rows = await many(
        db,
        sql`select t.id, coalesce(mp.brand_name, si.name) as item_name, fb.batch_no, fl.name as from_location, tl.name as to_location, t.qty, t.status,
                   ${staffName(sql`t.dispatched_by`)} as dispatched_by, t.dispatched_at, ${staffName(sql`t.received_by`)} as received_by, t.received_at, t.note
              from stock_transfers t join stock_batches fb on fb.id = t.from_batch_id join stock_items si on si.id = fb.stock_item_id
              left join medicine_products mp on mp.stock_item_id = si.id
              join locations fl on fl.id = fb.location_id join locations tl on tl.id = t.to_location_id
             where (${status ?? null}::text is null or t.status = ${status ?? null}) order by t.dispatched_at desc limit 200`,
        z.object({
          id: z.uuid(),
          item_name: z.string(),
          batch_no: z.string(),
          from_location: z.string(),
          to_location: z.string(),
          qty: z.number(),
          status: z.enum(['in_transit', 'received']),
          dispatched_by: z.string(),
          dispatched_at: timestamptz,
          received_by: z.string().nullable(),
          received_at: nullableTimestamptz,
          note: z.string().nullable(),
        }),
      );
      return rows.map((r) => ({
        id: r.id,
        itemName: r.item_name,
        batchNo: r.batch_no,
        fromLocation: r.from_location,
        toLocation: r.to_location,
        qty: r.qty,
        status: r.status,
        dispatchedBy: r.dispatched_by,
        dispatchedAt: r.dispatched_at,
        receivedBy: r.received_by,
        receivedAt: r.received_at,
        note: r.note,
      }));
    },

    async dispatch(
      actor: AuthContext,
      input: { fromBatchId: string; toLocationId: string; qty: number; note?: string | undefined },
      meta: RequestMeta,
    ) {
      return transaction(db, async (tx) => {
        const b = await maybeOne(
          tx,
          sql`select b.id, b.qty_on_hand, b.location_id, b.status, (b.expiry_date is not null and b.expiry_date < ${TODAY}) as expired, l.kind
                from stock_batches b join locations l on l.id = b.location_id where b.id = ${input.fromBatchId} for update of b`,
          z.object({
            id: z.uuid(),
            qty_on_hand: z.number(),
            location_id: z.uuid(),
            status: z.string(),
            expired: z.boolean(),
            kind: z.enum(['pharmacy', 'store', 'lab', 'opd_room']),
          }),
        );
        if (!b) throw notFound();
        if (!actor.permissions.has(dispatchPermission(b.kind)))
          throw forbidden('You may not dispatch stock from this location.');
        if (b.location_id === input.toLocationId)
          throw unprocessable('Choose a different destination.');
        if (b.status !== 'active' || b.expired)
          throw unprocessable('Expired, quarantined or recalled stock cannot be transferred.');
        if (input.qty > b.qty_on_hand)
          throw unprocessable(`Only ${String(b.qty_on_hand)} on hand in this batch.`);
        const to = await maybeOne(
          tx,
          sql`select id from locations where id = ${input.toLocationId} and active`,
          z.object({ id: z.uuid() }),
        );
        if (!to) throw unprocessable('Unknown destination.');
        const updated = await one(
          tx,
          sql`update stock_batches set qty_on_hand = qty_on_hand - ${input.qty} where id = ${b.id} returning qty_on_hand`,
          z.object({ qty_on_hand: z.number() }),
        );
        const t = await one(
          tx,
          sql`insert into stock_transfers (from_batch_id, to_location_id, qty, dispatched_by, note) values (${b.id}, ${input.toLocationId}, ${input.qty}, ${actor.userId}, ${input.note ?? null}) returning id`,
          z.object({ id: z.uuid() }),
        );
        await run(
          tx,
          sql`insert into stock_movements (batch_id, kind, qty, balance_after, ref_type, ref_id, performed_by)
              values (${b.id}, 'transfer_out', ${-input.qty}, ${updated.qty_on_hand}, 'transfer', ${t.id}, ${actor.userId})`,
        );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'stock.transfer_dispatched',
          entityType: 'stock_transfer',
          entityId: t.id,
          changes: { qty: input.qty },
        });
        return { id: t.id };
      });
    },

    async receiveTransfer(actor: AuthContext, id: string, meta: RequestMeta) {
      return transaction(db, async (tx) => {
        const t = await maybeOne(
          tx,
          sql`select t.status, t.qty, t.to_location_id, l.kind as to_kind, b.stock_item_id, b.batch_no, b.expiry_date::text as expiry_date, b.unit_cost_paise, b.sale_price_paise
                from stock_transfers t join stock_batches b on b.id = t.from_batch_id join locations l on l.id = t.to_location_id where t.id = ${id} for update of t`,
          z.object({
            status: z.string(),
            qty: z.number(),
            to_location_id: z.uuid(),
            to_kind: z.enum(['pharmacy', 'store', 'lab', 'opd_room']),
            stock_item_id: z.uuid(),
            batch_no: z.string(),
            expiry_date: dateText.nullable(),
            unit_cost_paise: bigintNumber,
            sale_price_paise: bigintNumber,
          }),
        );
        if (!t) throw notFound();
        if (!actor.permissions.has(receivePermission(t.to_kind)))
          throw forbidden('You may not receive stock at this location.');
        if (t.status !== 'in_transit') throw invalidState('This transfer was already received.');
        const added = await addToBatch(tx, {
          stockItemId: t.stock_item_id,
          locationId: t.to_location_id,
          batchNo: t.batch_no,
          expiryDate: t.expiry_date,
          unitCostPaise: t.unit_cost_paise,
          salePricePaise: t.sale_price_paise,
          qty: t.qty,
          kind: 'transfer_in',
          refType: 'transfer',
          refId: id,
          actorId: actor.userId,
        });
        await run(
          tx,
          sql`update stock_transfers set status = 'received', to_batch_id = ${added.batchId}, received_by = ${actor.userId}, received_at = now() where id = ${id}`,
        );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'stock.transfer_received',
          entityType: 'stock_transfer',
          entityId: id,
          changes: { qty: t.qty },
        });
        return { id };
      });
    },

    // ---------------------------------------------------------------- equipment
    async equipment() {
      return (
        await many(db, sql`${EQUIPMENT_SELECT} order by e.status = 'retired', e.name`, equipmentRow)
      ).map(toEquipment);
    },
    async equipmentDetail(id: string) {
      const e = await maybeOne(db, sql`${EQUIPMENT_SELECT} where e.id = ${id}`, equipmentRow);
      if (!e) throw notFound();
      const allocations = await many(
        db,
        sql`select a.allocated_at, ${staffName(sql`a.allocated_by`)} as by, d.name as department_name, a.location_note, a.note
              from equipment_allocations a left join departments d on d.id = a.department_id where a.equipment_id = ${id} order by a.allocated_at desc`,
        z.object({
          allocated_at: timestamptz,
          by: z.string(),
          department_name: z.string().nullable(),
          location_note: z.string().nullable(),
          note: z.string().nullable(),
        }),
      );
      const maintenance = await many(
        db,
        sql`select m.id, m.kind, m.performed_on::text as performed_on, m.notes, m.cost_paise, m.vendor, m.next_due::text as next_due, ${staffName(sql`m.logged_by`)} as logged_by
              from maintenance_logs m where m.equipment_id = ${id} order by m.performed_on desc, m.id desc`,
        z.object({
          id: bigintNumber,
          kind: z.string(),
          performed_on: dateText,
          notes: z.string(),
          cost_paise: bigintNumber,
          vendor: z.string().nullable(),
          next_due: dateText.nullable(),
          logged_by: z.string(),
        }),
      );
      return {
        equipment: toEquipment(e),
        allocations: allocations.map((a) => ({
          at: a.allocated_at,
          by: a.by,
          departmentName: a.department_name,
          locationNote: a.location_note,
          note: a.note,
        })),
        maintenance: maintenance.map((m) => ({
          id: String(m.id),
          kind: m.kind,
          performedOn: m.performed_on,
          notes: m.notes,
          costPaise: m.cost_paise,
          vendor: m.vendor,
          nextDue: m.next_due,
          loggedBy: m.logged_by,
        })),
      };
    },
    async createEquipment(
      actor: AuthContext,
      input: {
        assetTag: string;
        name: string;
        category: string;
        departmentCode?: string | undefined;
        locationNote?: string | undefined;
        purchaseDate?: string | undefined;
        costPaise?: number | undefined;
        nextMaintenanceDue?: string | undefined;
      },
      meta: RequestMeta,
    ) {
      const id = await transaction(db, async (tx) => {
        const dup = await maybeOne(
          tx,
          sql`select id from equipment where asset_tag = ${input.assetTag}`,
          z.object({ id: z.uuid() }),
        );
        if (dup) throw conflict('An asset with this tag already exists.');
        const dept = await departmentIdOf(tx, input.departmentCode);
        const row = await one(
          tx,
          sql`insert into equipment (asset_tag, name, category, department_id, location_note, purchase_date, cost_paise, next_maintenance_due)
              values (${input.assetTag}, ${input.name}, ${input.category}, ${dept}, ${input.locationNote ?? null}, ${input.purchaseDate ?? null}, ${input.costPaise ?? null}, ${input.nextMaintenanceDue ?? null})
              returning id`,
          z.object({ id: z.uuid() }),
        );
        await run(
          tx,
          sql`insert into equipment_allocations (equipment_id, department_id, location_note, note, allocated_by) values (${row.id}, ${dept}, ${input.locationNote ?? null}, 'Registered', ${actor.userId})`,
        );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'equipment.registered',
          entityType: 'equipment',
          entityId: row.id,
          changes: { assetTag: input.assetTag },
        });
        return row.id;
      });
      return this.equipmentDetail(id);
    },
    async allocateEquipment(
      actor: AuthContext,
      id: string,
      input: {
        departmentCode?: string | undefined;
        locationNote?: string | undefined;
        status?: 'in_service' | 'under_maintenance' | 'retired' | undefined;
        note?: string | undefined;
      },
      meta: RequestMeta,
    ) {
      await transaction(db, async (tx) => {
        const e = await maybeOne(
          tx,
          sql`select status from equipment where id = ${id} for update`,
          z.object({ status: z.string() }),
        );
        if (!e) throw notFound();
        if (e.status === 'retired') throw invalidState('Retired equipment cannot be reallocated.');
        const dept =
          input.departmentCode === undefined
            ? undefined
            : await departmentIdOf(tx, input.departmentCode);
        await run(
          tx,
          sql`update equipment set department_id = case when ${dept !== undefined} then ${dept ?? null}::uuid else department_id end,
                     location_note = coalesce(${input.locationNote ?? null}, location_note), status = coalesce(${input.status ?? null}, status) where id = ${id}`,
        );
        await run(
          tx,
          sql`insert into equipment_allocations (equipment_id, department_id, location_note, note, allocated_by)
              select id, department_id, location_note, ${input.note ?? (input.status ? `Status: ${input.status}` : null)}, ${actor.userId} from equipment where id = ${id}`,
        );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'equipment.allocated',
          entityType: 'equipment',
          entityId: id,
          changes: { ...input },
        });
      });
      return this.equipmentDetail(id);
    },
    async logMaintenance(
      actor: AuthContext,
      id: string,
      input: {
        kind: string;
        performedOn: string;
        notes: string;
        costPaise: number;
        vendor?: string | undefined;
        nextDue?: string | undefined;
      },
      meta: RequestMeta,
    ) {
      await transaction(db, async (tx) => {
        const e = await maybeOne(
          tx,
          sql`select status from equipment where id = ${id} for update`,
          z.object({ status: z.string() }),
        );
        if (!e) throw notFound();
        await run(
          tx,
          sql`insert into maintenance_logs (equipment_id, kind, performed_on, notes, cost_paise, vendor, next_due, logged_by)
              values (${id}, ${input.kind}, ${input.performedOn}, ${input.notes}, ${input.costPaise}, ${input.vendor ?? null}, ${input.nextDue ?? null}, ${actor.userId})`,
        );
        if (input.nextDue)
          await run(
            tx,
            sql`update equipment set next_maintenance_due = ${input.nextDue} where id = ${id}`,
          );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'equipment.maintenance_logged',
          entityType: 'equipment',
          entityId: id,
          changes: { kind: input.kind, costPaise: input.costPaise },
        });
      });
      return this.equipmentDetail(id);
    },
  };
}

export type InventoryService = ReturnType<typeof createInventoryService>;
