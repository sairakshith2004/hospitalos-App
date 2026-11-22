-- Greenfield deployment: hospital master data configured through the API, and privacy-notice
-- consent recorded at registration.

-- Hospital profile shown on receipts, and the privacy notice reception shows to new patients.
alter table hospital_settings
  add column address text check (address is null or length(trim(address)) between 1 and 300),
  add column phone text check (phone is null or phone ~ '^[0-9+ ()-]{6,40}$'),
  add column email citext check (email is null or (length(email) <= 254 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  add column registration_no text check (registration_no is null or length(trim(registration_no)) between 1 and 60),
  add column gstin text check (gstin is null or gstin ~ '^[0-9A-Z]{15}$'),
  add column receipt_footer text check (receipt_footer is null or length(receipt_footer) <= 300),
  add column privacy_notice_version text check (privacy_notice_version is null or privacy_notice_version ~ '^[A-Za-z0-9._-]{1,20}$'),
  add column privacy_notice_text text check (privacy_notice_text is null or length(trim(privacy_notice_text)) between 20 and 5000),
  add constraint hospital_settings_privacy_notice check ((privacy_notice_version is null) = (privacy_notice_text is null));

-- Which privacy-notice version the patient acknowledged, when, and who recorded it. The MRN stays
-- the only patient identifier; phone numbers are contact details and are not unique.
alter table patients
  add column privacy_notice_version text,
  add column consent_recorded_at timestamptz,
  add column consent_recorded_by uuid references users (id) on delete restrict,
  add constraint patients_consent_fields check (
    (privacy_notice_version is null) = (consent_recorded_at is null)
    and (consent_recorded_at is null) = (consent_recorded_by is null));

-- Laboratory catalogue maintained by authorized administrators (was seed-only). INSERT only:
-- existing tests and parameters are not rewritten by the application role.
grant insert on lab_tests, lab_test_parameters to hos_app;
