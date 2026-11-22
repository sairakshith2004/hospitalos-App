import { registerPatientRequestSchema } from '@hospitalos/contracts';
import { sql } from 'drizzle-orm';
import { z } from 'zod';

import { many, type Executor } from '../db/sql';

/**
 * Pre-migration validation of a hospital's patient export (CSV). READ-ONLY: nothing is written to
 * the HospitalOS database. It maps source columns to HospitalOS fields, validates every row with
 * the same rules as live registration, finds duplicates inside the file and possible matches
 * already in HospitalOS (the same rule registration uses), checks that source record numbers are
 * unique, and returns a reconciliation summary. Importing records is a separate, authorized step.
 */

export const mappingSchema = z.strictObject({
  fields: z.strictObject({
    sourceRecordNo: z.string().min(1),
    firstName: z.string().min(1),
    lastName: z.string().min(1),
    dob: z.string().min(1),
    sex: z.string().min(1),
    phone: z.string().min(1),
    email: z.string().min(1).optional(),
    address: z.string().min(1).optional(),
    bloodGroup: z.string().min(1).optional(),
  }),
  /** How dates are written in the source: DD/MM/YYYY, MM/DD/YYYY, YYYY-MM-DD or DD-MM-YYYY. */
  dobFormat: z.enum(['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'DD-MM-YYYY']),
  /** Source sex codes → HospitalOS values, e.g. {"M": "male", "F": "female"}. */
  sexValues: z.record(z.string(), z.enum(['female', 'male', 'other', 'unknown'])),
  /** Removes a leading country code from phone numbers, e.g. "91". */
  stripPhonePrefix: z
    .string()
    .regex(/^\d{1,3}$/)
    .optional(),
});
export type Mapping = z.infer<typeof mappingSchema>;

/** RFC 4180 CSV (quoted fields, doubled quotes, CRLF or LF). The first row is the header. */
export function parseCsv(text: string): { header: string[]; rows: string[][] } {
  const records: string[][] = [];
  let field = '';
  let record: string[] = [];
  let quoted = false;
  const input = text.replace(/^﻿/, '');
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i] ?? '';
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      record.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i += 1;
      record.push(field);
      field = '';
      if (record.some((f) => f.trim() !== '')) records.push(record);
      record = [];
    } else field += ch;
  }
  record.push(field);
  if (record.some((f) => f.trim() !== '')) records.push(record);
  const [header = [], ...rows] = records;
  return { header: header.map((h) => h.trim()), rows };
}

function toIsoDate(value: string, format: Mapping['dobFormat']): string | null {
  const v = value.trim();
  const m =
    format === 'YYYY-MM-DD'
      ? /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v)
      : /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(v);
  if (!m) return null;
  const [y, mo, d] =
    format === 'YYYY-MM-DD'
      ? [m[1], m[2], m[3]]
      : format === 'MM/DD/YYYY'
        ? [m[3], m[1], m[2]]
        : [m[3], m[2], m[1]];
  const iso = `${y ?? ''}-${(mo ?? '').padStart(2, '0')}-${(d ?? '').padStart(2, '0')}`;
  const t = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== iso ? null : iso;
}

export type RowResult = {
  row: number;
  sourceRecordNo: string;
  status: 'ready' | 'rejected' | 'review';
  issues: string[];
  matches: string[];
};

export type Reconciliation = {
  sourceRows: number;
  ready: number;
  needsReview: number;
  rejected: number;
  duplicateSourceRecordNos: number;
  duplicatesWithinFile: number;
  possibleMatchesInHospitalOS: number;
  missingColumns: string[];
  rows: RowResult[];
};

export async function checkPatients(
  db: Executor,
  csvText: string,
  mapping: Mapping,
  todayIso: string,
): Promise<Reconciliation> {
  const { header, rows } = parseCsv(csvText);
  const col = new Map(header.map((h, i) => [h, i]));
  const missingColumns = Object.values(mapping.fields).filter(
    (c): c is string => c !== undefined && !col.has(c),
  );
  const value = (r: string[], key: keyof Mapping['fields']) => {
    const name = mapping.fields[key];
    const i = name === undefined ? undefined : col.get(name);
    return i === undefined ? '' : (r[i] ?? '').trim();
  };
  const results: RowResult[] = [];
  const recordNos = new Map<string, number[]>();
  const phoneDob = new Map<string, number[]>();
  const nameDob = new Map<string, number[]>();

  for (const [index, r] of rows.entries()) {
    const rowNo = index + 2; // header is row 1
    const issues: string[] = [];
    const recordNo = value(r, 'sourceRecordNo');
    if (recordNo === '') issues.push('source record number is empty');
    else recordNos.set(recordNo, [...(recordNos.get(recordNo) ?? []), rowNo]);
    const dobRaw = value(r, 'dob');
    const dob = toIsoDate(dobRaw, mapping.dobFormat);
    if (dob === null)
      issues.push(`date of birth "${dobRaw}" is not a valid ${mapping.dobFormat} date`);
    else if (dob > todayIso) issues.push('date of birth is in the future');
    else if (Number(todayIso.slice(0, 4)) - Number(dob.slice(0, 4)) > 120)
      issues.push('date of birth gives an age over 120');
    const sexRaw = value(r, 'sex');
    const sex = mapping.sexValues[sexRaw] ?? mapping.sexValues[sexRaw.toUpperCase()];
    if (!sex) issues.push(`sex code "${sexRaw}" is not in the mapping`);
    let phone = value(r, 'phone').replace(/[\s()+-]/g, '');
    if (mapping.stripPhonePrefix && phone.length > 10 && phone.startsWith(mapping.stripPhonePrefix))
      phone = phone.slice(mapping.stripPhonePrefix.length);
    const candidate = {
      firstName: value(r, 'firstName'),
      lastName: value(r, 'lastName'),
      dob: dob ?? '',
      sex: sex ?? '',
      phone,
      ...(value(r, 'email') ? { email: value(r, 'email') } : {}),
      ...(value(r, 'address') ? { address: value(r, 'address') } : {}),
      ...(value(r, 'bloodGroup')
        ? { bloodGroup: value(r, 'bloodGroup').toUpperCase().replace(/\s/g, '') }
        : {}),
    };
    const parsed = registerPatientRequestSchema.safeParse(candidate);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0] ?? 'row');
        if ((field === 'dob' && dob === null) || (field === 'sex' && !sex)) continue;
        issues.push(`${field}: ${issue.message}`);
      }
    }
    const matches: string[] = [];
    if (parsed.success) {
      const p = parsed.data;
      const key1 = `${p.phone}|${p.dob}`;
      const key2 = `${`${p.firstName} ${p.lastName}`.toLowerCase().replace(/\s+/g, ' ')}|${p.dob}`;
      phoneDob.set(key1, [...(phoneDob.get(key1) ?? []), rowNo]);
      nameDob.set(key2, [...(nameDob.get(key2) ?? []), rowNo]);
      // Same rule as live registration (patients.service duplicates()).
      const found = await many(
        db,
        sql`select mrn, case when phone = ${p.phone} then 'same phone and date of birth' else 'similar name and same date of birth' end as reason
              from patients where dob = ${p.dob}::date
               and (phone = ${p.phone} or similarity(first_name || ' ' || last_name, ${`${p.firstName} ${p.lastName}`}) >= 0.5)
             order by mrn limit 5`,
        z.object({ mrn: z.string(), reason: z.string() }),
      );
      for (const f of found) matches.push(`HospitalOS ${f.mrn} (${f.reason})`);
    }
    results.push({
      row: rowNo,
      sourceRecordNo: recordNo,
      status: issues.length > 0 ? 'rejected' : matches.length > 0 ? 'review' : 'ready',
      issues,
      matches,
    });
  }

  // Cross-row findings: duplicate record numbers and the same person twice in the file.
  let duplicateRecordNos = 0;
  for (const [no, at] of recordNos) {
    if (at.length < 2) continue;
    duplicateRecordNos += 1;
    for (const rowNo of at) {
      const r = results.find((x) => x.row === rowNo);
      if (r) {
        r.issues.push(`source record number ${no} appears on rows ${at.join(', ')}`);
        r.status = 'rejected';
      }
    }
  }
  let withinFile = 0;
  for (const groups of [phoneDob, nameDob]) {
    for (const at of groups.values()) {
      if (at.length < 2) continue;
      withinFile += 1;
      for (const rowNo of at) {
        const r = results.find((x) => x.row === rowNo);
        if (r && r.status !== 'rejected') {
          r.matches.push(
            `same person as row(s) ${at.filter((x) => x !== rowNo).join(', ')} in this file?`,
          );
          r.status = 'review';
        }
      }
    }
  }
  return {
    sourceRows: rows.length,
    ready: results.filter((r) => r.status === 'ready').length,
    needsReview: results.filter((r) => r.status === 'review').length,
    rejected: results.filter((r) => r.status === 'rejected').length,
    duplicateSourceRecordNos: duplicateRecordNos,
    duplicatesWithinFile: withinFile,
    possibleMatchesInHospitalOS: results.filter((r) =>
      r.matches.some((m) => m.startsWith('HospitalOS')),
    ).length,
    missingColumns,
    rows: results,
  };
}

const csvCell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** The per-row report (CSV) and the summary (Markdown) for the hospital's review. */
export function renderReports(
  rec: Reconciliation,
  sourceName: string,
  generatedAt: string,
): { csv: string; summary: string } {
  const csv = [
    'row,source_record_no,status,issues,possible_matches',
    ...rec.rows.map((r) =>
      [String(r.row), r.sourceRecordNo, r.status, r.issues.join('; '), r.matches.join('; ')]
        .map(csvCell)
        .join(','),
    ),
    '',
  ].join('\r\n');
  const summary = [
    '# Patient migration — reconciliation report (validation only)',
    '',
    `Source file: ${sourceName} · generated ${generatedAt}`,
    '',
    '**Nothing was imported.** This report must be reviewed and approved by the hospital before any',
    'import. Keep it with the migration authorization. It contains patient identifiers: store it securely.',
    '',
    '| Measure | Count |',
    '|---|---|',
    `| Rows in source file | ${String(rec.sourceRows)} |`,
    `| Ready (valid, no possible duplicate) | ${String(rec.ready)} |`,
    `| Needs human review (possible duplicate) | ${String(rec.needsReview)} |`,
    `| Rejected (invalid or duplicate record number) | ${String(rec.rejected)} |`,
    `| Source record numbers used more than once | ${String(rec.duplicateSourceRecordNos)} |`,
    `| Groups of rows that may be the same person | ${String(rec.duplicatesWithinFile)} |`,
    `| Rows matching a patient already in HospitalOS | ${String(rec.possibleMatchesInHospitalOS)} |`,
    '',
    `Check: ready + review + rejected = ${String(rec.ready + rec.needsReview + rec.rejected)} (must equal ${String(rec.sourceRows)}).`,
    ...(rec.missingColumns.length > 0
      ? ['', `**Missing columns in the source:** ${rec.missingColumns.join(', ')}`]
      : []),
    '',
    'New HospitalOS MRNs are assigned only at import; source record numbers will be kept as a',
    'cross-reference. Clinical and financial history are not part of this check (see the migration plan).',
    '',
  ].join('\n');
  return { csv, summary };
}
