-- Isolamento fra account, livelli di accesso e ruoli: un'utente curiosa (Elena) prova a
-- leggere, cambiare, cancellare o "rubare" i dati di un'altra (Franca), tabella per tabella.
\set ON_ERROR_STOP 1

create or replace function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'FALLITO: %', what; end if;
  raise notice 'ok: %', what;
end $$;
-- Righe toccate da un'istruzione, con i permessi di chi chiama.
create or replace function pg_temp.touched(stmt text) returns bigint language plpgsql as $$
declare n bigint;
begin execute stmt; get diagnostics n = row_count; return n; end $$;
create or replace function pg_temp.as_anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', false);
  execute 'set role anon';
end $$;

reset role;
grant select, insert, update, delete on storage.objects to anon, authenticated;
insert into auth.users (id, email) values
  ('66666666-6666-6666-6666-666666666666', 'elena@example.com'),
  ('77777777-7777-7777-7777-777777777777', 'franca@example.com'),
  ('88888888-8888-8888-8888-888888888888', 'collaboratrice@example.com'),
  ('88888888-8888-8888-8888-888888888889', 'segreteria@example.com'),
  ('88888888-8888-8888-8888-88888888888a', 'commercialista@example.com')
on conflict do nothing;
select public.personal_org('77777777-7777-7777-7777-777777777777') as franca_org \gset
insert into public.memberships (org_id, user_id, role) values
  (:'franca_org', '88888888-8888-8888-8888-888888888888', 'collaboratore'),
  (:'franca_org', '88888888-8888-8888-8888-888888888889', 'segreteria'),
  (:'franca_org', '88888888-8888-8888-8888-88888888888a', 'commercialista')
on conflict do nothing;

-- ---------- I dati di Franca, scritti dal suo telefono ----------
select public.test_login('77777777-7777-7777-7777-777777777777');
insert into public.vaults (record, dek_check, updated_at) values ('{"v":"franca"}', 'c', now());
insert into public.records (tbl, id, updated_at, payload) values ('patients', 'cccccccc-0000-4000-8000-000000000001', now(), 'v1.franca');
insert into public.shared_cards (id, expires_at, ciphertext, pin_check)
  values ('cccccccc-0000-4000-8000-000000000002', now() + interval '7 days', 'v1.scheda', repeat('p', 43));
insert into public.push_subscriptions (endpoint, p256dh, auth) values ('https://push.example/franca', 'k', 'a');
insert into public.billing_profiles (org_id, denominazione, partita_iva, indirizzo, cap, comune, provincia)
  values (:'franca_org', 'Franca Verdi', '12345678902', 'Via Po 1', '10100', 'Torino', 'TO');
insert into storage.objects (bucket_id, name) values ('photos', '77777777-7777-7777-7777-777777777777/foto/image');
select pg_temp.check((select count(*) = 1 from public.push_subscriptions), 'push: la proprietaria registra e vede il suo telefono');
reset role;

-- ---------- Un'altra utente, con il secondo fattore ----------
select public.test_login('66666666-6666-6666-6666-666666666666');
do $$
declare t text; n bigint;
begin
  foreach t in array array['public.records', 'public.vaults', 'public.shared_cards', 'public.push_subscriptions', 'public.billing_profiles', 'storage.objects'] loop
    execute format('select count(*) from %s', t) into n;
    if n <> 0 then raise exception 'FALLITO: % legge righe altrui', t; end if;
    execute format('delete from %s', t);
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FALLITO: % cancella righe altrui', t; end if;
    raise notice 'ok: %: righe altrui né lette né cancellate', t;
  end loop;
end $$;
select pg_temp.check(pg_temp.touched($$update public.records set payload = 'v1.x'$$) = 0, 'records: nessuna modifica altrui');
select pg_temp.check(pg_temp.touched($$update public.vaults set dek_check = 'x'$$) = 0, 'vaults: nessuna modifica altrui');
select pg_temp.check(pg_temp.touched($$update public.shared_cards set revoked = false, max_opens = 20$$) = 0, 'link: nessuna modifica altrui');
select pg_temp.check(pg_temp.touched($$update public.push_subscriptions set enabled = false$$) = 0, 'push: nessuna modifica altrui');
select pg_temp.check(pg_temp.touched($$update storage.objects set name = '66666666-6666-6666-6666-666666666666/foto/image'$$) = 0, 'file: non si spostano nella propria cartella');
-- Scrivere fingendosi la proprietaria, o sopra una sua riga con un upsert.
select public.test_expect_denied($$insert into public.records (owner_id, tbl, id, updated_at, payload) values ('77777777-7777-7777-7777-777777777777', 'patients', gen_random_uuid(), now(), 'v1.x')$$, 'records: non si scrive a nome di altri');
select public.test_expect_denied($$insert into public.records (owner_id, tbl, id, updated_at, payload) values ('77777777-7777-7777-7777-777777777777', 'patients', 'cccccccc-0000-4000-8000-000000000001', now() + interval '1 day', 'v1.x')
  on conflict (owner_id, tbl, id) do update set payload = excluded.payload, updated_at = excluded.updated_at$$, 'records: upsert sopra una riga altrui');
select public.test_expect_denied($$insert into public.vaults (owner_id, record, dek_check, updated_at) values ('77777777-7777-7777-7777-777777777777', '{}', 'x', now() + interval '1 day')
  on conflict (owner_id) do update set record = excluded.record$$, 'vaults: upsert sopra la cassaforte altrui');
select public.test_expect_denied($$insert into public.shared_cards (id, expires_at, ciphertext) values ('cccccccc-0000-4000-8000-000000000002', now() + interval '1 day', 'x')
  on conflict (id) do update set ciphertext = excluded.ciphertext$$, 'link: upsert sopra un link altrui');
select public.test_expect_denied($$insert into public.push_subscriptions (endpoint, p256dh, auth) values ('https://push.example/franca', 'k', 'a')
  on conflict (endpoint) do update set enabled = false$$, 'push: upsert sopra il telefono altrui');
select public.test_expect_denied($$insert into storage.objects (bucket_id, name) values ('photos', '77777777-7777-7777-7777-777777777777/foto/altra')$$, 'file: non si carica nella cartella altrui');
-- Stesso id di record in un altro account: due righe distinte, nessuna interferenza.
insert into public.records (tbl, id, updated_at, payload) values ('patients', 'cccccccc-0000-4000-8000-000000000001', now() + interval '1 day', 'v1.elena');
-- Un record proprio non si cede a un'altra.
do $$ begin
  update public.records set owner_id = '77777777-7777-7777-7777-777777777777';
  raise exception 'FALLITO: record ceduto a un altro account';
exception when raise_exception then
  if sqlerrm like 'FALLITO%' then raise; end if;
  raise notice 'ok: records: il proprietario non si cambia';
when insufficient_privilege then raise notice 'ok: records: il proprietario non si cambia';
end $$;
-- Funzioni interne: l'organizzazione di un'altra persona non si chiede.
select public.test_expect_denied($$select public.personal_org('77777777-7777-7777-7777-777777777777')$$, 'personal_org: non si chiede l''organizzazione altrui');
select public.test_expect_denied('select * from public.push_due()', 'push_due: solo il server');
select public.test_expect_denied($$select public.create_personal_org('66666666-6666-6666-6666-666666666666', 'x', 'omaggio')$$, 'create_personal_org: solo il server');
-- TRUNCATE non rispetta le regole per riga: non deve essere concesso.
select public.test_expect_denied('truncate public.records', 'truncate records negato');
select public.test_expect_denied('truncate public.vaults', 'truncate vaults negato');
select public.test_expect_denied('truncate public.shared_cards', 'truncate shared_cards negato');
select public.test_expect_denied('truncate public.push_subscriptions', 'truncate push_subscriptions negato');
-- Non ci si promuove da sole.
select public.test_expect_denied($$insert into public.platform_admins values ('66666666-6666-6666-6666-666666666666')$$, 'non ci si nomina amministratrice');
select public.test_expect_denied($$insert into public.memberships values (gen_random_uuid(), '66666666-6666-6666-6666-666666666666', 'titolare')$$, 'non ci si aggiunge a un''organizzazione');
select public.test_expect_denied($$update public.memberships set role = 'titolare'$$, 'non ci si cambia ruolo');
select public.test_expect_denied($$update public.subscriptions set plan = 'omaggio'$$, 'non ci si cambia piano');
reset role;
select pg_temp.check((select payload = 'v1.franca' from public.records where owner_id = '77777777-7777-7777-7777-777777777777'), 'i dati di Franca sono intatti');

-- ---------- La proprietaria senza secondo fattore ----------
select public.test_login('77777777-7777-7777-7777-777777777777', 'aal1');
do $$
declare t text; n bigint;
begin
  foreach t in array array['public.records', 'public.vaults', 'public.shared_cards', 'public.push_subscriptions', 'public.billing_profiles', 'storage.objects'] loop
    execute format('select count(*) from %s', t) into n;
    if n <> 0 then raise exception 'FALLITO: % leggibile senza secondo fattore', t; end if;
    raise notice 'ok: %: niente senza secondo fattore', t;
  end loop;
end $$;
select public.test_expect_denied($$insert into public.records (tbl, id, updated_at, payload) values ('patients', gen_random_uuid(), now(), 'v1.x')$$, 'records: niente scrittura senza secondo fattore');
-- Attenzione (vedi src/share/link.ts): qui la revoca NON dà errore, tocca zero righe.
select pg_temp.check(pg_temp.touched($$update public.shared_cards set revoked = true$$) = 0, 'link: revoca senza secondo fattore = zero righe, nessun errore');
reset role;

-- ---------- Membri della stessa organizzazione, per ruolo ----------
do $$
declare u uuid; n bigint;
begin
  foreach u in array array['88888888-8888-8888-8888-888888888888', '88888888-8888-8888-8888-888888888889', '88888888-8888-8888-8888-88888888888a']::uuid[] loop
    perform public.test_login(u);
    select (select count(*) from public.records) + (select count(*) from public.vaults) + (select count(*) from public.shared_cards)
         + (select count(*) from storage.objects) into n;
    if n <> 0 then raise exception 'FALLITO: un membro vede dati clinici della titolare'; end if;
    select count(*) into n from public.billing_profiles;
    if n <> 0 then raise exception 'FALLITO: un membro vede la fatturazione'; end if;
    select count(*) into n from public.customer_invoices;
    if n <> 0 then raise exception 'FALLITO: un membro vede le fatture'; end if;
    select count(*) into n from public.memberships where user_id <> u;
    if n <> 0 then raise exception 'FALLITO: un membro vede gli altri membri'; end if;
    update public.organizations set name = 'Presa' where kind = 'individuale' and created_by <> u;
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'FALLITO: un membro rinomina l''organizzazione'; end if;
    execute 'reset role';
  end loop;
  raise notice 'ok: collaboratrice, segreteria e commercialista: nessun dato clinico, fattura o altro membro';
end $$;

-- ---------- Chi non ha un account (chiave pubblica dell'app) ----------
select pg_temp.as_anon();
do $$
declare t text;
begin
  foreach t in array array['records', 'vaults', 'shared_cards', 'push_subscriptions', 'organizations', 'memberships', 'subscriptions',
    'billing_profiles', 'customer_invoices', 'platform_admins', 'stripe_events', 'sync_config'] loop
    begin
      execute format('select 1 from public.%I limit 1', t);
      raise exception 'FALLITO: anon può interrogare %', t;
    exception when insufficient_privilege then null;
    end;
  end loop;
  raise notice 'ok: anon: nessuna tabella';
end $$;
select pg_temp.check((select count(*) = 0 from storage.objects), 'anon: nessun file');
select public.open_shared_card('cccccccc-0000-4000-8000-000000000002') ->> 'status' as s0 \gset
select pg_temp.check(:'s0' = 'pin', 'link con PIN: senza PIN niente testo cifrato');
-- Cinque PIN sbagliati: il link si revoca e il testo cifrato sparisce.
select public.open_shared_card('cccccccc-0000-4000-8000-000000000002', repeat('x', 43)) from generate_series(1, 5);
select public.open_shared_card('cccccccc-0000-4000-8000-000000000002', repeat('p', 43)) ->> 'status' as s1 \gset
select pg_temp.check(:'s1' = 'gone', 'link: dopo 5 PIN sbagliati non si apre nemmeno con quello giusto');
reset role;
select pg_temp.check((select revoked and ciphertext = '' from public.shared_cards where id = 'cccccccc-0000-4000-8000-000000000002'), 'link: il testo cifrato non resta sul server');

-- ---------- Il server (funzioni edge) può fare il suo lavoro ----------
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select pg_temp.check(pg_temp.touched($$update public.push_subscriptions set last_sent = current_date$$) = 1, 'service_role: segna la notifica del mattino come mandata');
select pg_temp.check((select count(*) >= 1 from public.subscriptions), 'service_role: legge gli abbonamenti');
select pg_temp.check((select count(*) = 1 from public.billing_profiles where org_id = :'franca_org'), 'service_role: legge i dati per la fattura');
insert into public.stripe_events (id, type) values ('evt_isolamento', 'x') on conflict (id) do nothing;
update public.stripe_events set processed_at = now() where id = 'evt_isolamento';
delete from public.stripe_events where id = 'evt_isolamento';
insert into public.customer_invoices (org_id, stripe_invoice_id, totale_cents, imponibile_cents, iva_cents, descrizione, pagata_il)
  values (:'franca_org', 'in_isolamento', 100, 82, 18, 'prova', now());
delete from public.customer_invoices where stripe_invoice_id = 'in_isolamento';
select pg_temp.check(true, 'service_role: eventi Stripe e fatture');
reset role;
select set_config('request.jwt.claims', '', false);
