-- Note scritte dalla tua AI dal PC (collegamento mcp/): nuova tabella cifrata da sincronizzare.
-- Il server vede solo che esiste una riga "aiNotes": il testo è cifrato come tutto il resto.
alter table public.records drop constraint if exists records_tbl_check;
alter table public.records add constraint records_tbl_check
  check (tbl in ('studios', 'treatmentTypes', 'patients', 'appointments', 'visits', 'photos', 'shares', 'consents', 'aiNotes'));
