-- Prove delle regole di sincronizzazione sul server (records e vaults):
-- vince il più recente, a parità vince l'ultimo arrivato, rev cresce sempre,
-- nessun accesso tra account diversi.
\set ON_ERROR_STOP 1

create or replace function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'FALLITO: %', what; end if;
  raise notice 'ok: %', what;
end $$;

reset role;
insert into auth.users (id, email) values
  ('33333333-3333-3333-3333-333333333333', 'sync-a@example.com'),
  ('44444444-4444-4444-4444-444444444444', 'sync-b@example.com')
on conflict do nothing;

select public.test_login('33333333-3333-3333-3333-333333333333');
insert into public.records (tbl, id, updated_at, payload)
  values ('patients', 'aaaaaaaa-0000-4000-8000-000000000001', '2026-12-19 12:00:00+00', 'v1.prima');
select rev as rev1 from public.records where id = 'aaaaaaaa-0000-4000-8000-000000000001' \gset

-- Versione più vecchia: ignorata in silenzio (nessun errore, nessun nuovo rev).
insert into public.records (tbl, id, updated_at, payload)
  values ('patients', 'aaaaaaaa-0000-4000-8000-000000000001', '2026-12-19 11:00:00+00', 'v1.vecchia')
  on conflict (owner_id, tbl, id) do update set updated_at = excluded.updated_at, payload = excluded.payload;
select pg_temp.check((select payload = 'v1.prima' and rev = :rev1 from public.records where id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  'record: una versione più vecchia non sovrascrive');

-- Stessa ora: vince l'ultimo arrivato (il client si allinea a questa regola).
insert into public.records (tbl, id, updated_at, payload)
  values ('patients', 'aaaaaaaa-0000-4000-8000-000000000001', '2026-12-19 12:00:00+00', 'v1.pari')
  on conflict (owner_id, tbl, id) do update set updated_at = excluded.updated_at, payload = excluded.payload;
select pg_temp.check((select payload = 'v1.pari' and rev > :rev1 from public.records where id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  'record: a parità di ora vince l''ultimo arrivato, con rev nuovo');

-- Lapide più recente: vince; poi una modifica più vecchia non la resuscita.
insert into public.records (tbl, id, updated_at, deleted, payload)
  values ('patients', 'aaaaaaaa-0000-4000-8000-000000000001', '2026-12-19 12:00:00.001+00', true, '')
  on conflict (owner_id, tbl, id) do update set updated_at = excluded.updated_at, deleted = excluded.deleted, payload = excluded.payload;
insert into public.records (tbl, id, updated_at, payload)
  values ('patients', 'aaaaaaaa-0000-4000-8000-000000000001', '2026-12-19 12:00:00+00', 'v1.zombie')
  on conflict (owner_id, tbl, id) do update set updated_at = excluded.updated_at, deleted = excluded.deleted, payload = excluded.payload;
select pg_temp.check((select deleted from public.records where id = 'aaaaaaaa-0000-4000-8000-000000000001'),
  'record: una modifica più vecchia non resuscita un record cancellato');

-- Cassaforte: stessa regola (migrazione 0013).
insert into public.vaults (record, dek_check, updated_at) values ('{"v":1}', 'c', '2026-12-19 12:00:00+00');
insert into public.vaults (record, dek_check, updated_at) values ('{"v":0}', 'c', '2026-12-19 11:00:00+00')
  on conflict (owner_id) do update set record = excluded.record, updated_at = excluded.updated_at;
select pg_temp.check((select record ->> 'v' = '1' from public.vaults), 'cassaforte: una versione più vecchia non sovrascrive');
insert into public.vaults (record, dek_check, updated_at) values ('{"v":2}', 'c', '2026-12-19 12:00:01+00')
  on conflict (owner_id) do update set record = excluded.record, updated_at = excluded.updated_at;
select pg_temp.check((select record ->> 'v' = '2' from public.vaults), 'cassaforte: una versione più recente sovrascrive');

-- Un altro account non vede né tocca niente.
select public.test_login('44444444-4444-4444-4444-444444444444');
select pg_temp.check((select count(*) = 0 from public.records where id = 'aaaaaaaa-0000-4000-8000-000000000001'), 'record: invisibili a un altro account');
select pg_temp.check((select count(*) = 0 from public.vaults), 'cassaforte: invisibile a un altro account');
update public.records set payload = 'v1.intruso' where id = 'aaaaaaaa-0000-4000-8000-000000000001';
reset role;
select pg_temp.check((select payload = '' from public.records where id = 'aaaaaaaa-0000-4000-8000-000000000001'), 'record: un altro account non può modificarli');

-- Senza secondo fattore (aal1) niente accesso.
select public.test_login('33333333-3333-3333-3333-333333333333', 'aal1');
select pg_temp.check((select count(*) = 0 from public.records), 'record: niente accesso senza secondo fattore');
reset role;
