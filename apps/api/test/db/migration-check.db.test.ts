import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { one } from '../../src/db/sql';
import { checkPatients, parseCsv, renderReports, type Mapping } from '../../src/migration/check';

import { registerPatient, signedIn, startTestApi, type TestApi } from './api-support';

let api: TestApi;
beforeAll(async () => {
  api = await startTestApi();
});
afterAll(async () => {
  await api.close();
});

const mapping: Mapping = {
  fields: {
    sourceRecordNo: 'HOSP_NO',
    firstName: 'FIRST',
    lastName: 'LAST',
    dob: 'DOB',
    sex: 'GENDER',
    phone: 'MOBILE',
    bloodGroup: 'BG',
  },
  dobFormat: 'DD/MM/YYYY',
  sexValues: { M: 'male', F: 'female' },
  stripPhonePrefix: '91',
};

describe('patient migration check (validation only, synthetic data)', () => {
  it('parses quoted CSV fields', () => {
    const { header, rows } = parseCsv('A,B\r\n"x, y","say ""hi"""\n');
    expect(header).toEqual(['A', 'B']);
    expect(rows).toEqual([['x, y', 'say "hi"']]);
  });

  it('classifies every row, finds duplicates and existing patients, and writes nothing', async () => {
    const rec = await signedIn(api, ['REC']);
    const existing = await registerPatient(api, rec); // Test <Patient…>, 1990-04-12
    const existingRow = await one(
      api.owner,
      sql`select first_name, last_name, phone from patients where id = ${existing.id}`,
      z.object({ first_name: z.string(), last_name: z.string(), phone: z.string() }),
    );
    const unique = Date.now().toString().slice(-7);
    const csv = [
      'HOSP_NO,FIRST,LAST,DOB,GENDER,MOBILE,BG',
      `S-1,Synth,Alpha${unique},05/03/1980,F,+91 98${unique}1,o+`,
      `S-2,Synth,Beta${unique},31/02/1980,M,98${unique}2,`,
      `S-3,Synth,Gamma${unique},01/01/1975,X,98${unique}3,`,
      `S-4,Synth,Delta${unique},01/01/1975,M,12,`,
      `S-5,Synth,Echo${unique},02/02/1985,M,98${unique}5,`,
      `S-5,Synth,Foxtrot${unique},03/03/1986,F,98${unique}6,`,
      `S-7,Synth,Golf${unique},04/04/1987,M,98${unique}7,`,
      `S-8,Synth,Golf${unique},04/04/1987,M,98${unique}7,`,
      `S-9,${existingRow.first_name},${existingRow.last_name},12/04/1990,F,${existingRow.phone},`,
    ].join('\r\n');
    const before = await one(
      api.owner,
      sql`select count(*)::int as n from patients`,
      z.object({ n: z.number() }),
    );
    const r = await checkPatients(api.db, csv, mapping, '2026-11-22');
    const after = await one(
      api.owner,
      sql`select count(*)::int as n from patients`,
      z.object({ n: z.number() }),
    );
    expect(after.n).toBe(before.n);

    const byNo = (no: string) => r.rows.filter((x) => x.sourceRecordNo === no);
    expect(byNo('S-1')[0]?.status).toBe('ready'); // +91 stripped, "o+" normalised
    expect(byNo('S-2')[0]?.issues.join(' ')).toContain('not a valid DD/MM/YYYY date');
    expect(byNo('S-3')[0]?.issues.join(' ')).toContain('sex code "X"');
    expect(byNo('S-4')[0]?.issues.join(' ')).toContain('phone');
    expect(
      byNo('S-5').every(
        (x) => x.status === 'rejected' && x.issues.join(' ').includes('appears on rows'),
      ),
    ).toBe(true);
    expect(byNo('S-7')[0]?.status).toBe('review');
    expect(byNo('S-8')[0]?.matches.join(' ')).toContain('same person as row');
    expect(byNo('S-9')[0]?.status).toBe('review');
    expect(byNo('S-9')[0]?.matches.join(' ')).toContain(existing.mrn);

    expect(r.sourceRows).toBe(9);
    expect(r.ready + r.needsReview + r.rejected).toBe(r.sourceRows);
    expect(r.duplicateSourceRecordNos).toBe(1);
    expect(r.possibleMatchesInHospitalOS).toBe(1);
    const { summary, csv: rowsCsv } = renderReports(r, 'synthetic.csv', '2026-11-22T00:00:00Z');
    expect(summary).toContain('Nothing was imported');
    expect(summary).toContain('| Rows in source file | 9 |');
    expect(rowsCsv.split('\r\n')[0]).toBe('row,source_record_no,status,issues,possible_matches');
  });

  it('reports missing columns', async () => {
    const r = await checkPatients(api.db, 'HOSP_NO,FIRST\r\nS-1,X\r\n', mapping, '2026-11-22');
    expect(r.missingColumns).toEqual(expect.arrayContaining(['LAST', 'DOB', 'GENDER', 'MOBILE']));
    expect(r.rejected).toBe(1);
  });
});
