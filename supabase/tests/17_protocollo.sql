-- Prove del protocollo minimo di sincronizzazione (migrazione 0014).
\set ON_ERROR_STOP 1

create or replace function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'FALLITO: %', what; end if;
  raise notice 'ok: %', what;
end $$;

create or replace function pg_temp.rejected(stmt text) returns boolean language plpgsql as $$
begin
  execute stmt;
  return false;
exception when others then
  return sqlerrm like 'Aggiorna l''app%';
end $$;

reset role;
insert into auth.users (id, email) values ('55555555-5555-5555-5555-555555555555', 'proto@example.com') on conflict do nothing;

-- Oggi (min 1): versioni vecchie (senza proto) e nuove passano.
select public.test_login('55555555-5555-5555-5555-555555555555');
insert into public.records (tbl, id, updated_at, payload) values ('patients', 'bbbbbbbb-0000-4000-8000-000000000001', '2026-12-19 10:00+00', 'v1.vecchia');
insert into public.records (tbl, id, updated_at, payload, proto) values ('patients', 'bbbbbbbb-0000-4000-8000-000000000002', '2026-12-19 10:00+00', 'v1.nuova', 2);
select pg_temp.check((select count(*) = 2 from public.records where id::text like 'bbbbbbbb%'), 'min 1: scritture vecchie e nuove accettate');
update public.records set payload = 'v1.agg' where id = 'bbbbbbbb-0000-4000-8000-000000000002';
select pg_temp.check((select proto = 0 from public.records where id = 'bbbbbbbb-0000-4000-8000-000000000002'), 'dopo un update proto torna a 0');
select pg_temp.check((select min_protocol = 1 from public.sync_config), 'protocollo minimo leggibile dal telefono');
select pg_temp.check(pg_temp.rejected($$update public.sync_config set min_protocol = 5$$) is distinct from true
  and (select min_protocol = 1 from public.sync_config), 'il telefono non può cambiare il protocollo minimo');

-- Si alza il minimo a 2 (dal pannello).
reset role;
update public.sync_config set min_protocol = 2;
select public.test_login('55555555-5555-5555-5555-555555555555');
select pg_temp.check(pg_temp.rejected($$insert into public.records (tbl, id, updated_at, payload) values ('patients', 'bbbbbbbb-0000-4000-8000-000000000003', '2026-12-19 11:00+00', 'v1.x')$$),
  'min 2: inserimento di una versione vecchia rifiutato');
-- Upsert di una versione vecchia su una riga scritta da una nuova (proto non inviato).
select pg_temp.check(pg_temp.rejected($$insert into public.records (tbl, id, updated_at, payload) values ('patients', 'bbbbbbbb-0000-4000-8000-000000000002', '2026-12-19 11:00+00', 'v1.x')
  on conflict (owner_id, tbl, id) do update set updated_at = excluded.updated_at, payload = excluded.payload$$),
  'min 2: upsert di una versione vecchia rifiutato anche su una riga scritta da una nuova');
select pg_temp.check(pg_temp.rejected($$update public.records set payload = 'v1.y' where id = 'bbbbbbbb-0000-4000-8000-000000000001'$$),
  'min 2: update diretto senza proto rifiutato (riga già aggiornata almeno una volta)');
select pg_temp.check(pg_temp.rejected($$insert into public.vaults (record, dek_check, updated_at) values ('{}', 'c', now())$$), 'min 2: cassaforte di una versione vecchia rifiutata');
insert into public.records (tbl, id, updated_at, payload, proto) values ('patients', 'bbbbbbbb-0000-4000-8000-000000000002', '2026-12-19 11:00+00', 'v1.nuova2', 2)
  on conflict (owner_id, tbl, id) do update set updated_at = excluded.updated_at, payload = excluded.payload, proto = excluded.proto;
select pg_temp.check((select payload = 'v1.nuova2' from public.records where id = 'bbbbbbbb-0000-4000-8000-000000000002'), 'min 2: versione nuova accettata');
select pg_temp.check((select payload = 'v1.vecchia' from public.records where id = 'bbbbbbbb-0000-4000-8000-000000000001'), 'dati esistenti intatti');

-- Rollback: si riabbassa e le versioni vecchie ripartono.
reset role;
update public.sync_config set min_protocol = 1;
delete from public.records where id::text like 'bbbbbbbb%';
