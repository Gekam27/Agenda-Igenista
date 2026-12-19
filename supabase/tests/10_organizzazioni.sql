-- Prove della migrazione 0010 (organizzazioni e abbonamenti).
-- Ogni controllo che fallisce interrompe lo script con un errore.
\set ON_ERROR_STOP 1

create or replace function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'FALLITO: %', what; end if;
  raise notice 'ok: %', what;
end $$;

-- Utenti di prova
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'anna@example.com', '{"nome":"Anna Rossi"}'),
  ('22222222-2222-2222-2222-222222222222', 'bea@example.com', '{}'),
  ('99999999-9999-9999-9999-999999999999', 'admin@example.com', '{}');
insert into public.platform_admins values ('99999999-9999-9999-9999-999999999999');
select public.personal_org('11111111-1111-1111-1111-111111111111') as anna_org \gset
select public.personal_org('22222222-2222-2222-2222-222222222222') as bea_org \gset

-- Registrazione: organizzazione + prova di 30 giorni
select pg_temp.check((select count(*) = 1 from public.memberships where user_id = '11111111-1111-1111-1111-111111111111' and role = 'titolare'), 'nuovo utente diventa titolare di una organizzazione');
select pg_temp.check((select name = 'Anna Rossi' from public.organizations where id = public.personal_org('11111111-1111-1111-1111-111111111111')), 'nome preso dai metadati');
select pg_temp.check((select name = 'bea' from public.organizations where id = public.personal_org('22222222-2222-2222-2222-222222222222')), 'nome dalla email se mancano i metadati');
select pg_temp.check((select plan = 'prova' and status = 'trialing' and trial_ends_at between now() + interval '29 days' and now() + interval '31 days'
  from public.subscriptions where org_id = public.personal_org('11111111-1111-1111-1111-111111111111')), 'prova gratuita di 30 giorni');
select pg_temp.check(public.org_access(public.personal_org('11111111-1111-1111-1111-111111111111')) = 'completo', 'in prova: accesso completo');

-- Fine prova e stati Stripe
update public.subscriptions set trial_ends_at = now() - interval '1 minute' where org_id = public.personal_org('22222222-2222-2222-2222-222222222222');
select pg_temp.check(public.org_access(public.personal_org('22222222-2222-2222-2222-222222222222')) = 'sola_lettura', 'prova scaduta: sola lettura');
update public.subscriptions set plan = 'base', status = 'past_due' where org_id = public.personal_org('22222222-2222-2222-2222-222222222222');
select pg_temp.check(public.org_access(public.personal_org('22222222-2222-2222-2222-222222222222')) = 'completo', 'past_due: si lavora mentre Stripe riprova');
update public.subscriptions set status = 'canceled', current_period_end = now() + interval '3 days' where org_id = public.personal_org('22222222-2222-2222-2222-222222222222');
select pg_temp.check(public.org_access(public.personal_org('22222222-2222-2222-2222-222222222222')) = 'completo', 'disdetta: si usa fino a fine periodo pagato');
update public.subscriptions set current_period_end = now() - interval '1 day' where org_id = public.personal_org('22222222-2222-2222-2222-222222222222');
select pg_temp.check(public.org_access(public.personal_org('22222222-2222-2222-2222-222222222222')) = 'sola_lettura', 'disdetta scaduta: sola lettura');

-- I record prendono da soli l'organizzazione, e non si può spostarli
select public.test_login('11111111-1111-1111-1111-111111111111');
insert into public.records (tbl, id, updated_at, payload) values ('patients', gen_random_uuid(), now(), 'v1.x');
insert into public.records (tbl, id, updated_at, payload, org_id)
  values ('patients', gen_random_uuid(), now(), 'v1.x', :'bea_org');
reset role;
select pg_temp.check((select bool_and(org_id = public.personal_org(owner_id)) from public.records), 'record nella organizzazione personale, anche se si prova a indicarne un''altra');

-- Anna vede solo la sua organizzazione, Bea solo la sua
select public.test_login('11111111-1111-1111-1111-111111111111', 'aal1');
select pg_temp.check((select count(*) = 1 from public.organizations), 'aal1: vede la propria organizzazione');
select pg_temp.check((select count(*) = 1 from public.subscriptions), 'aal1: vede il proprio abbonamento');
select pg_temp.check((select count(*) = 1 from public.my_account()), 'my_account restituisce una riga');
select pg_temp.check((select access = 'completo' and not is_admin from public.my_account()), 'my_account: accesso e non admin');
select public.test_expect_denied('select public.org_access(' || quote_literal(:'bea_org') || ')', 'org_access non chiamabile dai telefoni');
reset role;

-- Nessuno può cambiarsi il piano da solo
select public.test_login('11111111-1111-1111-1111-111111111111');
select public.test_expect_denied('update public.subscriptions set plan = ''omaggio''', 'piano non modificabile dal telefono');
select public.test_expect_denied('insert into public.memberships values (' || quote_literal(:'bea_org') || ', auth.uid(), ''titolare'')', 'membri non modificabili dal telefono');
select public.test_expect_denied('update public.organizations set kind = ''studio''', 'tipo di organizzazione non modificabile');
-- Rinominare la propria organizzazione sì
update public.organizations set name = 'Studio Anna';
reset role;
select pg_temp.check((select name = 'Studio Anna' from public.organizations where id = :'anna_org'), 'titolare rinomina la propria organizzazione');
select public.test_login('11111111-1111-1111-1111-111111111111');
update public.organizations set name = 'Preso!' where id = :'bea_org';
reset role;
select pg_temp.check((select name = 'bea' from public.organizations where id = :'bea_org'), 'non rinomina organizzazioni altrui');

-- Fatturazione: titolare con secondo fattore
select public.test_login('11111111-1111-1111-1111-111111111111');
insert into public.billing_profiles (org_id, denominazione, partita_iva, indirizzo, cap, comune, provincia, pec)
values (:'anna_org', 'Anna Rossi', '12345678901', 'Via Roma 1', '20100', 'Milano', 'MI', 'anna@pec.it');
reset role;
select public.test_login('22222222-2222-2222-2222-222222222222');
select pg_temp.check((select count(*) = 0 from public.billing_profiles), 'non vede la fatturazione altrui');
reset role;
select public.test_login('11111111-1111-1111-1111-111111111111', 'aal1');
select pg_temp.check((select count(*) = 0 from public.billing_profiles), 'fatturazione nascosta senza secondo fattore');
select public.test_expect_denied('select public.admin_overview()', 'pannello admin negato agli utenti');
reset role;

-- Amministratore: vede tutti i clienti, solo con secondo fattore
select public.test_login('99999999-9999-9999-9999-999999999999');
select pg_temp.check((select count(*) = 4 from public.admin_overview()), 'admin vede tutte le organizzazioni');
select pg_temp.check((select records = 2 and owner_email = 'anna@example.com' from public.admin_overview() where org_name = 'Studio Anna'), 'admin vede conteggi, non contenuti');
reset role;
select public.test_login('99999999-9999-9999-9999-999999999999', 'aal1');
select public.test_expect_denied('select public.admin_overview()', 'admin richiede secondo fattore');
reset role;

-- Le regole di prima restano: Bea non legge i record di Anna
select public.test_login('22222222-2222-2222-2222-222222222222');
select pg_temp.check((select count(*) = 0 from public.records), 'record di altri invisibili come prima');
reset role;

-- Fatture alle clienti (0011): le scrive il server, le legge solo la titolare
insert into public.customer_invoices (org_id, stripe_invoice_id, totale_cents, imponibile_cents, iva_cents, descrizione, pagata_il)
values (:'anna_org', 'in_1', 2490, 2041, 449, 'Abbonamento Completo, gennaio 2027', now());
select public.test_login('11111111-1111-1111-1111-111111111111');
select pg_temp.check((select count(*) = 1 from public.customer_invoices), 'titolare vede le sue fatture');
select public.test_expect_denied('update public.customer_invoices set totale_cents = 0', 'fatture non modificabili dal telefono');
reset role;
select public.test_login('22222222-2222-2222-2222-222222222222');
select pg_temp.check((select count(*) = 0 from public.customer_invoices), 'fatture altrui invisibili');
reset role;
