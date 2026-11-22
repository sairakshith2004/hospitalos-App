import { BLOOD_GROUPS, SEXES } from '@hospitalos/contracts';

import { humanize } from '../../lib/format';
import { SelectInput, TextArea, TextInput } from '../../ui/core';

export type PatientFormValue = {
  firstName: string;
  lastName: string;
  dob: string;
  sex: string;
  phone: string;
  email: string;
  address: string;
  bloodGroup: string;
};

export const EMPTY_PATIENT: PatientFormValue = {
  firstName: '',
  lastName: '',
  dob: '',
  sex: '',
  phone: '',
  email: '',
  address: '',
  bloodGroup: '',
};

/** Shared by registration and the demographics edit. Field errors come from the server. */
export function PatientFields({
  value,
  onChange,
  errors,
}: {
  value: PatientFormValue;
  onChange: (v: PatientFormValue) => void;
  errors: Record<string, string>;
}) {
  const set = (k: keyof PatientFormValue) => (e: { target: { value: string } }) => {
    onChange({ ...value, [k]: e.target.value });
  };
  return (
    <div className="form-grid">
      <TextInput
        label="First name"
        required
        maxLength={60}
        value={value.firstName}
        onChange={set('firstName')}
        error={errors.firstName}
        autoFocus
      />
      <TextInput
        label="Last name"
        required
        maxLength={60}
        value={value.lastName}
        onChange={set('lastName')}
        error={errors.lastName}
      />
      <TextInput
        label="Date of birth"
        type="date"
        required
        value={value.dob}
        onChange={set('dob')}
        error={errors.dob}
      />
      <SelectInput
        label="Sex"
        required
        placeholder="Select…"
        value={value.sex}
        onChange={set('sex')}
        error={errors.sex}
        options={SEXES.map((s) => ({ value: s, label: humanize(s) }))}
      />
      <TextInput
        label="Phone"
        required
        inputMode="numeric"
        hint="7–15 digits, no spaces"
        value={value.phone}
        onChange={set('phone')}
        error={errors.phone}
      />
      <TextInput
        label="Email"
        type="email"
        value={value.email}
        onChange={set('email')}
        error={errors.email}
      />
      <SelectInput
        label="Blood group"
        placeholder="Not known"
        value={value.bloodGroup}
        onChange={set('bloodGroup')}
        error={errors.bloodGroup}
        options={BLOOD_GROUPS.map((b) => ({ value: b, label: b }))}
      />
      <TextArea
        label="Address"
        maxLength={300}
        value={value.address}
        onChange={set('address')}
        error={errors.address}
      />
    </div>
  );
}

/** Only the fields the person filled in (the API rejects empty strings for optional fields). */
export function patientBody(v: PatientFormValue) {
  return {
    firstName: v.firstName.trim(),
    lastName: v.lastName.trim(),
    dob: v.dob,
    sex: v.sex,
    phone: v.phone.trim(),
    ...(v.email.trim() ? { email: v.email.trim() } : {}),
    ...(v.address.trim() ? { address: v.address.trim() } : {}),
    ...(v.bloodGroup ? { bloodGroup: v.bloodGroup } : {}),
  };
}

export function fieldErrors(
  fields: readonly { path: string; message: string }[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) out[f.path.split('.')[0] ?? f.path] ??= f.message;
  return out;
}
