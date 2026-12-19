-- Lavoro: pagamenti degli studi, corsi ECM, scadenze e documenti personali.
-- Nuove tabelle cifrate da sincronizzare ('payments', 'ecm', 'deadlines', 'docs').
-- I file dei documenti vanno nel bucket "photos" come le foto (già cifrati sul telefono).
--
-- Da qui in poi il controllo accetta qualunque nome di tabella fatto di sole lettere:
-- le prossime funzioni dell'app non avranno bisogno di un'altra migrazione per sincronizzarsi.
-- Il server continua a vedere solo nome della tabella, id, data di modifica e testo cifrato.
alter table public.records drop constraint if exists records_tbl_check;
alter table public.records add constraint records_tbl_check
  check (tbl ~ '^[A-Za-z]{1,40}$');
