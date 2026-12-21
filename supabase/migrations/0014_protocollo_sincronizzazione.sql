-- Protocollo minimo di sincronizzazione, imposto dal SERVER.
--
-- Perché: le versioni dell'app già installate non conoscono nessun campo nuovo e
-- non possono essere fermate dal solo controllo nel telefono. Quando una modifica
-- incompatibile lo richiederà, si alza `min_protocol` e il server rifiuta le
-- scritture delle versioni vecchie con un messaggio leggibile ("aggiorna l'app").
-- Le versioni vecchie tengono le modifiche in coda sul telefono: nessun dato perso.
--
-- Come si riconosce una versione: ogni scrittura delle versioni nuove porta
-- `proto` = il loro protocollo; chi non lo invia vale 1. I telefoni scrivono solo con
-- upsert (insert … on conflict do update): il controllo sull'INSERT proposto ferma
-- già una versione vecchia anche quando la riga esiste. Dopo un UPDATE il trigger
-- rimette `proto` a 0. (Sull'INSERT non si azzera: in un upsert EXCLUDED.proto deve
-- restare quello inviato.) Limite noto: un UPDATE diretto senza `proto` su una riga
-- appena INSERITA da una versione nuova passerebbe. Nessuna versione dell'app fa UPDATE
-- diretti (solo upsert), quindi le versioni vecchie restano comunque fermate.
--
-- Oggi min_protocol = 1: nessuno viene rifiutato. Solo aggiunte, rieseguibile.
-- Alzarlo: `update public.sync_config set min_protocol = N;` (solo dal pannello / service_role).
-- Tornare indietro (rollback dell'app): riabbassarlo PRIMA di pubblicare la versione vecchia.

create table if not exists public.sync_config (
  id           boolean primary key default true check (id),
  min_protocol int not null default 1 check (min_protocol >= 1)
);
insert into public.sync_config (id) values (true) on conflict (id) do nothing;

alter table public.sync_config enable row level security;
drop policy if exists sync_config_read on public.sync_config;
create policy sync_config_read on public.sync_config for select to authenticated using (true);
revoke all on public.sync_config from anon, authenticated;
grant select on public.sync_config to authenticated;

alter table public.records add column if not exists proto smallint not null default 0;
alter table public.vaults  add column if not exists proto smallint not null default 0;

create or replace function public.sync_check_protocol() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  need int;
begin
  -- Solo le scritture dei telefoni (utente autenticato); il pannello/service_role passa.
  if (select auth.uid()) is not null then
    select min_protocol into need from public.sync_config where id;
    if greatest(coalesce(new.proto, 0), 1) < coalesce(need, 1) then
      raise exception using
        errcode = 'P0001',
        message = format('Aggiorna l''app per continuare a sincronizzare: questa versione è troppo vecchia (protocollo minimo %s).', need),
        hint = 'aggiorna_app';
    end if;
  end if;
  if tg_op = 'UPDATE' then
    new.proto := 0;
  end if;
  return new;
end $$;

revoke all on function public.sync_check_protocol() from public, anon, authenticated;

-- Nome che segue records_before_write in ordine alfabetico: le versioni più vecchie
-- di quella salvata sono già scartate (return null) prima di arrivare qui.
drop trigger if exists records_check_protocol on public.records;
create trigger records_check_protocol before insert or update on public.records
  for each row execute function public.sync_check_protocol();

drop trigger if exists vaults_check_protocol on public.vaults;
create trigger vaults_check_protocol before insert or update on public.vaults
  for each row execute function public.sync_check_protocol();
