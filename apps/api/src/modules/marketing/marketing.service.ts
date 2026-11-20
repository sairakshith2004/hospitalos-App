import { sql } from 'drizzle-orm';
import { z } from 'zod';

import { userActor, writeAudit } from '../../audit';
import type { AuthContext, RequestMeta } from '../../http/context';
import {
  bigintNumber,
  dateText,
  many,
  maybeOne,
  one,
  run,
  timestamptz,
  transaction,
  type Db,
} from '../../db/sql';
import { notFound } from '../shared/access';
import { conflict, invalidState, staffName, unprocessable } from '../shared/ops';

const campaignRow = z.object({
  id: z.uuid(),
  name: z.string(),
  channel: z.enum([
    'health_camp',
    'print',
    'radio',
    'social',
    'referral_program',
    'corporate',
    'other',
  ]),
  status: z.enum(['planned', 'active', 'completed', 'cancelled']),
  start_date: dateText.nullable(),
  end_date: dateText.nullable(),
  budget_paise: bigintNumber.nullable(),
  description: z.string().nullable(),
  enquiries: z.number(),
  converted: z.number(),
  reached: bigintNumber,
  spent: bigintNumber,
});
const CAMPAIGN_SELECT = sql`select c.id, c.name, c.channel, c.status, c.start_date::text as start_date, c.end_date::text as end_date, c.budget_paise, c.description,
    (select count(*)::int from enquiries q where q.campaign_id = c.id) as enquiries,
    (select count(*)::int from enquiries q where q.campaign_id = c.id and q.status = 'converted') as converted,
    coalesce((select sum(people_reached) from campaign_activities a where a.campaign_id = c.id), 0) as reached,
    coalesce((select sum(cost_paise) from campaign_activities a where a.campaign_id = c.id), 0) as spent
  from campaigns c`;
const toCampaign = (r: z.infer<typeof campaignRow>) => ({
  id: r.id,
  name: r.name,
  channel: r.channel,
  status: r.status,
  startDate: r.start_date,
  endDate: r.end_date,
  budgetPaise: r.budget_paise,
  description: r.description,
  enquiries: r.enquiries,
  converted: r.converted,
  peopleReached: r.reached,
  spentPaise: r.spent,
});

const enquiryRow = z.object({
  id: z.uuid(),
  name: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  source: z.enum(['walk_in', 'phone', 'website', 'referral', 'campaign', 'other']),
  referrer: z.string().nullable(),
  campaign_id: z.uuid().nullable(),
  campaign_name: z.string().nullable(),
  department_name: z.string().nullable(),
  interest: z.string().nullable(),
  status: z.enum(['new', 'contacted', 'converted', 'lost']),
  consent_to_contact: z.boolean(),
  converted_patient_id: z.uuid().nullable(),
  notes: z.string().nullable(),
  created_at: timestamptz,
  follow_ups: z.array(
    z.object({
      id: z.union([z.string(), z.number()]).transform(String),
      dueDate: dateText.nullable(),
      note: z.string(),
      outcome: z.string().nullable(),
      loggedBy: z.string(),
      loggedAt: z.string(),
    }),
  ),
});
const ENQUIRY_SELECT = sql`select q.id, q.name, q.phone, q.email::text as email, q.source, q.referrer, c.id as campaign_id, c.name as campaign_name, d.name as department_name,
    q.interest, q.status, q.consent_to_contact, q.converted_patient_id, q.notes, q.created_at,
    coalesce((select json_agg(json_build_object('id', f.id, 'dueDate', f.due_date, 'note', f.note, 'outcome', f.outcome,
              'loggedBy', ${staffName(sql`f.logged_by`)}, 'loggedAt', to_char(f.logged_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) order by f.logged_at desc)
       from enquiry_follow_ups f where f.enquiry_id = q.id), '[]'::json) as follow_ups
  from enquiries q left join campaigns c on c.id = q.campaign_id left join departments d on d.id = q.department_id`;
const toEnquiry = (r: z.infer<typeof enquiryRow>) => ({
  id: r.id,
  name: r.name,
  phone: r.phone,
  email: r.email,
  source: r.source,
  referrer: r.referrer,
  campaign: r.campaign_id && r.campaign_name ? { id: r.campaign_id, name: r.campaign_name } : null,
  departmentName: r.department_name,
  interest: r.interest,
  status: r.status,
  consentToContact: r.consent_to_contact,
  convertedPatientId: r.converted_patient_id,
  notes: r.notes,
  createdAt: r.created_at,
  followUps: r.follow_ups,
});

/**
 * Marketing and outreach (W5). HospitalOS records enquiries, referrals and campaigns; it never
 * sends messages. Contact follow-ups are refused unless the person consented to be contacted.
 */
export function createMarketingService(db: Db) {
  const enquiryById = async (id: string) => {
    const r = await maybeOne(db, sql`${ENQUIRY_SELECT} where q.id = ${id}`, enquiryRow);
    if (!r) throw notFound();
    return toEnquiry(r);
  };
  return {
    async campaigns() {
      return (
        await many(
          db,
          sql`${CAMPAIGN_SELECT} order by c.status = 'completed', c.start_date desc nulls last, c.name`,
          campaignRow,
        )
      ).map(toCampaign);
    },
    async saveCampaign(
      actor: AuthContext,
      id: string | null,
      input: {
        name: string;
        channel: string;
        status: string;
        startDate?: string | undefined;
        endDate?: string | undefined;
        budgetPaise?: number | undefined;
        description?: string | undefined;
      },
      meta: RequestMeta,
    ) {
      if (input.startDate && input.endDate && input.startDate > input.endDate)
        throw unprocessable('The end date is before the start date.');
      const savedId = await transaction(db, async (tx) => {
        const dup = await maybeOne(
          tx,
          sql`select id from campaigns where lower(name) = lower(${input.name}) and id is distinct from ${id}::uuid`,
          z.object({ id: z.uuid() }),
        );
        if (dup) throw conflict('A campaign with this name already exists.');
        const row =
          id === null
            ? await one(
                tx,
                sql`insert into campaigns (name, channel, status, start_date, end_date, budget_paise, description, created_by)
                    values (${input.name}, ${input.channel}, ${input.status}, ${input.startDate ?? null}, ${input.endDate ?? null}, ${input.budgetPaise ?? null}, ${input.description ?? null}, ${actor.userId})
                    returning id`,
                z.object({ id: z.uuid() }),
              )
            : await maybeOne(
                tx,
                sql`update campaigns set name = ${input.name}, channel = ${input.channel}, status = ${input.status}, start_date = ${input.startDate ?? null},
                           end_date = ${input.endDate ?? null}, budget_paise = ${input.budgetPaise ?? null}, description = ${input.description ?? null}
                     where id = ${id} returning id`,
                z.object({ id: z.uuid() }),
              );
        if (!row) throw notFound();
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: id === null ? 'campaign.created' : 'campaign.updated',
          entityType: 'campaign',
          entityId: row.id,
          changes: { name: input.name, status: input.status },
        });
        return row.id;
      });
      return toCampaign(
        await one(db, sql`${CAMPAIGN_SELECT} where c.id = ${savedId}`, campaignRow),
      );
    },
    async activities(campaignId: string) {
      const rows = await many(
        db,
        sql`select a.id, a.activity_date::text as activity_date, a.kind, a.notes, a.people_reached, a.cost_paise, ${staffName(sql`a.logged_by`)} as logged_by
              from campaign_activities a where a.campaign_id = ${campaignId} order by a.activity_date desc, a.id desc`,
        z.object({
          id: bigintNumber,
          activity_date: dateText,
          kind: z.string(),
          notes: z.string().nullable(),
          people_reached: z.number(),
          cost_paise: bigintNumber,
          logged_by: z.string(),
        }),
      );
      return rows.map((r) => ({
        id: String(r.id),
        activityDate: r.activity_date,
        kind: r.kind,
        notes: r.notes,
        peopleReached: r.people_reached,
        costPaise: r.cost_paise,
        loggedBy: r.logged_by,
      }));
    },
    async logActivity(
      actor: AuthContext,
      campaignId: string,
      input: {
        activityDate: string;
        kind: string;
        notes?: string | undefined;
        peopleReached: number;
        costPaise: number;
      },
      meta: RequestMeta,
    ) {
      await transaction(db, async (tx) => {
        const c = await maybeOne(
          tx,
          sql`select status from campaigns where id = ${campaignId}`,
          z.object({ status: z.string() }),
        );
        if (!c) throw notFound();
        if (c.status === 'cancelled') throw invalidState('This campaign was cancelled.');
        await run(
          tx,
          sql`insert into campaign_activities (campaign_id, activity_date, kind, notes, people_reached, cost_paise, logged_by)
              values (${campaignId}, ${input.activityDate}, ${input.kind}, ${input.notes ?? null}, ${input.peopleReached}, ${input.costPaise}, ${actor.userId})`,
        );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'campaign.activity_logged',
          entityType: 'campaign',
          entityId: campaignId,
          changes: { costPaise: input.costPaise },
        });
      });
      return this.activities(campaignId);
    },

    async enquiries(status?: string) {
      const rows = await many(
        db,
        sql`${ENQUIRY_SELECT} where (${status ?? null}::text is null or q.status = ${status ?? null}) order by q.created_at desc limit 500`,
        enquiryRow,
      );
      return rows.map(toEnquiry);
    },
    enquiry: (id: string) => enquiryById(id),
    async createEnquiry(
      actor: AuthContext,
      input: {
        name: string;
        phone?: string | undefined;
        email?: string | undefined;
        source: string;
        referrer?: string | undefined;
        campaignId?: string | undefined;
        departmentCode?: string | undefined;
        interest?: string | undefined;
        consentToContact: boolean;
        notes?: string | undefined;
      },
      meta: RequestMeta,
    ) {
      const id = await transaction(db, async (tx) => {
        let departmentId: string | null = null;
        if (input.departmentCode) {
          const d = await maybeOne(
            tx,
            sql`select id from departments where code = ${input.departmentCode}`,
            z.object({ id: z.uuid() }),
          );
          if (!d) throw unprocessable('Unknown department.');
          departmentId = d.id;
        }
        const row = await one(
          tx,
          sql`insert into enquiries (name, phone, email, source, referrer, campaign_id, department_id, interest, consent_to_contact, notes, created_by)
              values (${input.name}, ${input.phone ?? null}, ${input.email ?? null}, ${input.source}, ${input.referrer ?? null}, ${input.campaignId ?? null},
                      ${departmentId}, ${input.interest ?? null}, ${input.consentToContact}, ${input.notes ?? null}, ${actor.userId}) returning id`,
          z.object({ id: z.uuid() }),
        );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'enquiry.created',
          entityType: 'enquiry',
          entityId: row.id,
          changes: { source: input.source, consent: input.consentToContact },
        });
        return row.id;
      });
      return enquiryById(id);
    },
    async updateEnquiry(
      actor: AuthContext,
      id: string,
      input: {
        status?: string | undefined;
        consentToContact?: boolean | undefined;
        convertedPatientId?: string | undefined;
        notes?: string | undefined;
      },
      meta: RequestMeta,
    ) {
      await transaction(db, async (tx) => {
        const q = await maybeOne(
          tx,
          sql`select status from enquiries where id = ${id} for update`,
          z.object({ status: z.string() }),
        );
        if (!q) throw notFound();
        if (input.status === 'converted' && !input.convertedPatientId)
          throw unprocessable('Link the registered patient to mark an enquiry converted.');
        if (input.convertedPatientId) {
          const p = await maybeOne(
            tx,
            sql`select id from patients where id = ${input.convertedPatientId}`,
            z.object({ id: z.uuid() }),
          );
          if (!p) throw unprocessable('Unknown patient.');
        }
        const status = input.convertedPatientId ? 'converted' : input.status;
        await run(
          tx,
          sql`update enquiries set status = coalesce(${status ?? null}, status), consent_to_contact = coalesce(${input.consentToContact ?? null}::boolean, consent_to_contact),
                     converted_patient_id = case when coalesce(${status ?? null}, status) = 'converted' then coalesce(${input.convertedPatientId ?? null}::uuid, converted_patient_id) else null end,
                     notes = coalesce(${input.notes ?? null}, notes) where id = ${id}`,
        );
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'enquiry.updated',
          entityType: 'enquiry',
          entityId: id,
          changes: { status, consent: input.consentToContact },
        });
      });
      return enquiryById(id);
    },
    async logFollowUp(
      actor: AuthContext,
      id: string,
      input: { note: string; dueDate?: string | undefined; outcome?: string | undefined },
      meta: RequestMeta,
    ) {
      await transaction(db, async (tx) => {
        const q = await maybeOne(
          tx,
          sql`select status, consent_to_contact from enquiries where id = ${id} for update`,
          z.object({ status: z.string(), consent_to_contact: z.boolean() }),
        );
        if (!q) throw notFound();
        // A contact attempt needs recorded consent; a planning note does not.
        if (input.outcome !== undefined && !q.consent_to_contact)
          throw invalidState(
            'This person has not agreed to be contacted. Record their consent first.',
          );
        await run(
          tx,
          sql`insert into enquiry_follow_ups (enquiry_id, due_date, note, outcome, logged_by) values (${id}, ${input.dueDate ?? null}, ${input.note}, ${input.outcome ?? null}, ${actor.userId})`,
        );
        if (input.outcome !== undefined && q.status === 'new')
          await run(tx, sql`update enquiries set status = 'contacted' where id = ${id}`);
        await writeAudit(tx, userActor(actor.userId), meta, {
          action: 'enquiry.follow_up_logged',
          entityType: 'enquiry',
          entityId: id,
          changes: { outcome: input.outcome ?? null },
        });
      });
      return enquiryById(id);
    },

    async summary(from: string, to: string) {
      const inRange = sql`(q.created_at at time zone 'Asia/Kolkata')::date between ${from}::date and ${to}::date`;
      const totals = await one(
        db,
        sql`select count(*)::int as enquiries, count(*) filter (where q.status = 'converted')::int as converted from enquiries q where ${inRange}`,
        z.object({ enquiries: z.number(), converted: z.number() }),
      );
      const bySource = await many(
        db,
        sql`select q.source, count(*)::int as enquiries, count(*) filter (where q.status = 'converted')::int as converted from enquiries q where ${inRange} group by q.source order by enquiries desc`,
        z.object({ source: z.string(), enquiries: z.number(), converted: z.number() }),
      );
      const referrers = await many(
        db,
        sql`select q.referrer, count(*)::int as enquiries, count(*) filter (where q.status = 'converted')::int as converted from enquiries q
             where ${inRange} and q.referrer is not null group by q.referrer order by enquiries desc limit 20`,
        z.object({ referrer: z.string(), enquiries: z.number(), converted: z.number() }),
      );
      const campaigns = await many(
        db,
        sql`select c.name, (select count(*)::int from enquiries q where q.campaign_id = c.id and ${inRange}) as enquiries,
                   (select count(*)::int from enquiries q where q.campaign_id = c.id and q.status = 'converted' and ${inRange}) as converted,
                   coalesce((select sum(a.cost_paise) from campaign_activities a where a.campaign_id = c.id and a.activity_date between ${from}::date and ${to}::date), 0) as spent
              from campaigns c order by c.name`,
        z.object({
          name: z.string(),
          enquiries: z.number(),
          converted: z.number(),
          spent: bigintNumber,
        }),
      );
      return {
        from,
        to,
        ...totals,
        bySource,
        referrers,
        campaigns: campaigns.map((c) => ({
          name: c.name,
          enquiries: c.enquiries,
          converted: c.converted,
          spentPaise: c.spent,
        })),
      };
    },
  };
}

export type MarketingService = ReturnType<typeof createMarketingService>;
