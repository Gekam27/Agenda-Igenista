-- Registro delle condivisioni e consensi firmati (PR 6): due nuove tabelle cifrate da sincronizzare.
alter table public.records drop constraint if exists records_tbl_check;
alter table public.records add constraint records_tbl_check
  check (tbl in ('studios', 'treatmentTypes', 'patients', 'appointments', 'visits', 'photos', 'shares', 'consents'));
