-- Piattaforma multi-utente, primo passo: organizzazioni, membri, abbonamenti,
-- dati di fatturazione del cliente, amministratori della piattaforma.
--
-- SOLO AGGIUNTE: non cambia nessuna regola di accesso esistente, quindi l'app di
-- oggi continua a funzionare identica anche dopo averla eseguita.
-- Da provare PRIMA sul progetto di prova (staging), poi in produzione.
--
-- Cosa vede il server qui: nome dell'organizzazione, chi ne fa parte, piano e
-- stato dell'abbonamento, dati di fatturazione del cliente (partita IVA, codice
-- destinatario...). Sono dati dell'igienista come cliente, NON dei suoi pazienti:
-- le schede restano cifrate sul telefono come prima.
--
-- Modello:
--   organizzazione = il contenitore dei dati e dell'abbonamento. Un'igienista ha
--   la sua organizzazione personale con un solo membro; domani uno studio avrà
--   più membri con ruoli diversi.
--   Ogni nuovo account riceve da solo organizzazione + prova gratuita di 30 giorni.
--   Gli account già esistenti (prima della piattaforma) ricevono il piano "omaggio".

-- ---------- Organizzazioni ----------
create table if not exists public.organizations (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(name) between 1 and 120),
  -- individuale = igienista libera professionista; studio = più persone.
  kind       text not null default 'individuale' check (kind in ('individuale', 'studio')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- Membri ----------
-- titolare: gestisce abbonamento e fatturazione; collaboratore: igienista o
-- dentista dello studio; segreteria: agenda; commercialista: solo dati fiscali
-- (modulo fiscale, più avanti). I permessi fini arrivano con le funzioni che li usano.
create table if not exists public.memberships (
  org_id     uuid not null references public.organizations (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  role       text not null check (role in ('titolare', 'collaboratore', 'segreteria', 'commercialista')),
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index if not exists memberships_user on public.memberships (user_id);

-- ---------- Abbonamento (uno per organizzazione) ----------
-- Lo scrive solo il server (registrazione, webhook di Stripe, pannello admin).
create table if not exists public.subscriptions (
  org_id                 uuid primary key references public.organizations (id) on delete cascade,
  -- prova = 30 giorni gratis; base / completo = a pagamento; fondatrici = prezzo
  -- bloccato beta; omaggio = gratis senza scadenza (account nati prima della piattaforma).
  plan                   text not null check (plan in ('prova', 'base', 'completo', 'fondatrici', 'omaggio')),
  -- Stati allineati a Stripe dove possibile, più "sola_lettura" (pagamento non
  -- riuscito dopo i tentativi, o prova finita senza abbonarsi).
  status                 text not null check (status in ('trialing', 'active', 'past_due', 'sola_lettura', 'canceled')),
  billing_interval       text check (billing_interval in ('mese', 'anno')),
  trial_ends_at          timestamptz,
  current_period_end     timestamptz,
  cancel_at_period_end   boolean not null default false,
  -- Da quando è in sola lettura (per i promemoria e per i 30 giorni dei termini).
  read_only_since        timestamptz,
  stripe_customer_id     text unique check (stripe_customer_id like 'cus_%'),
  stripe_subscription_id text unique check (stripe_subscription_id like 'sub_%'),
  stripe_price_id        text check (stripe_price_id like 'price_%'),
  updated_at             timestamptz not null default now()
);

-- ---------- Dati di fatturazione del cliente ----------
-- Servono per la fattura elettronica che la piattaforma emette a ogni pagamento.
-- Li compila il titolare; il server li legge (sono dati del cliente, non dei pazienti).
create table if not exists public.billing_profiles (
  org_id              uuid primary key references public.organizations (id) on delete cascade,
  -- Nome e cognome o ragione sociale come in fattura.
  denominazione       text not null check (length(denominazione) between 2 and 160),
  partita_iva         text check (partita_iva ~ '^[0-9]{11}$'),
  codice_fiscale      text check (upper(codice_fiscale) ~ '^([A-Z0-9]{16}|[0-9]{11})$'),
  indirizzo           text not null check (length(indirizzo) between 3 and 200),
  cap                 text not null check (cap ~ '^[0-9]{5}$'),
  comune              text not null check (length(comune) between 2 and 80),
  provincia           text not null check (provincia ~ '^[A-Z]{2}$'),
  nazione             text not null default 'IT' check (nazione ~ '^[A-Z]{2}$'),
  -- Codice destinatario SdI (7 caratteri) oppure PEC; "0000000" se c'è solo la PEC.
  codice_destinatario text not null default '0000000' check (codice_destinatario ~ '^[A-Z0-9]{7}$'),
  pec                 text check (pec ~* '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' and length(pec) < 200),
  regime              text not null default 'forfettario' check (regime in ('forfettario', 'ordinario')),
  updated_at          timestamptz not null default now(),
  check (partita_iva is not null or codice_fiscale is not null)
);

-- ---------- Amministratori della piattaforma (Mario) ----------
-- Si aggiungono a mano dal SQL Editor. Vedono clienti e abbonamenti, mai dati clinici
-- (che comunque sono cifrati e illeggibili anche per loro).
create table if not exists public.platform_admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- ---------- Eventi Stripe già elaborati (per non elaborarli due volte) ----------
create table if not exists public.stripe_events (
  id           text primary key check (id like 'evt_%'),
  type         text not null,
  received_at  timestamptz not null default now()
);

-- ---------- I record cifrati appartengono anche a un'organizzazione ----------
-- Colonna in più, riempita da sola con l'organizzazione personale del proprietario.
-- Le regole di accesso restano per proprietario: la condivisione dentro uno studio
-- richiede di condividere anche le chiavi di cifratura (lavoro del thread sicurezza).
alter table public.records add column if not exists org_id uuid references public.organizations (id) on delete cascade;
create index if not exists records_org on public.records (org_id);

-- ---------- Funzioni di aiuto ----------
-- L'organizzazione personale di un utente (la più vecchia in cui è titolare).
create or replace function public.personal_org(uid uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select m.org_id from public.memberships m
  join public.organizations o on o.id = m.org_id
  where m.user_id = uid and m.role = 'titolare'
  order by o.created_at, o.id limit 1
$$;

-- L'utente corrente fa parte dell'organizzazione (con uno dei ruoli dati)?
-- security definer: le regole di memberships usano questa funzione senza ricorsione.
create or replace function public.is_org_member(org uuid, roles text[] default null) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.memberships m
    where m.org_id = org and m.user_id = (select auth.uid())
      and (roles is null or m.role = any (roles))
  )
$$;

create or replace function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.platform_admins a where a.user_id = (select auth.uid()))
    and (select auth.jwt() ->> 'aal') = 'aal2'
$$;

-- Accesso dell'organizzazione: 'completo' oppure 'sola_lettura'.
-- Regola dei termini: per un mancato pagamento i dati non si cancellano mai,
-- l'account passa solo in sola lettura (si può sempre esportare tutto).
create or replace function public.org_access(org uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when s.org_id is null then 'sola_lettura'
    when s.plan = 'omaggio' then 'completo'
    when s.status = 'trialing' and s.trial_ends_at > now() then 'completo'
    -- past_due: Stripe sta ancora riprovando l'addebito, si lavora normalmente.
    when s.status in ('active', 'past_due') then 'completo'
    -- Disdetta: si usa fino alla fine del periodo già pagato.
    when s.status = 'canceled' and s.current_period_end > now() then 'completo'
    else 'sola_lettura'
  end
  from (select org) x
  left join public.subscriptions s on s.org_id = x.org
$$;

-- ---------- Nuovo account: organizzazione personale + prova di 30 giorni ----------
create or replace function public.create_personal_org(uid uuid, display_name text, plan text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  org uuid := public.personal_org(uid);
begin
  if org is not null then
    return org;
  end if;
  insert into public.organizations (name, kind, created_by)
  values (coalesce(nullif(left(btrim(display_name), 120), ''), 'La mia attività'), 'individuale', uid)
  returning id into org;
  insert into public.memberships (org_id, user_id, role) values (org, uid, 'titolare');
  if plan = 'prova' then
    insert into public.subscriptions (org_id, plan, status, trial_ends_at)
    values (org, 'prova', 'trialing', now() + interval '30 days');
  else
    insert into public.subscriptions (org_id, plan, status) values (org, plan, 'active');
  end if;
  return org;
end $$;

create or replace function public.on_auth_user_created() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.create_personal_org(
    new.id,
    coalesce(new.raw_user_meta_data ->> 'nome', split_part(coalesce(new.email, ''), '@', 1)),
    'prova'
  );
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.on_auth_user_created();

-- Account già esistenti: organizzazione personale con piano omaggio (nessun cambiamento per loro).
select public.create_personal_org(u.id, split_part(coalesce(u.email, ''), '@', 1), 'omaggio')
from auth.users u
where public.personal_org(u.id) is null;

-- Record: org_id riempito da solo (e non modificabile da chi scrive).
create or replace function public.records_set_org() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    new.org_id := old.org_id;
  end if;
  if new.org_id is null or not exists (
    select 1 from public.memberships m where m.org_id = new.org_id and m.user_id = new.owner_id
  ) then
    new.org_id := public.personal_org(new.owner_id);
  end if;
  return new;
end $$;

drop trigger if exists records_set_org on public.records;
create trigger records_set_org before insert or update on public.records
  for each row execute function public.records_set_org();

update public.records r set org_id = public.personal_org(r.owner_id) where r.org_id is null;

-- updated_at automatico.
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists organizations_touch on public.organizations;
create trigger organizations_touch before update on public.organizations
  for each row execute function public.touch_updated_at();
drop trigger if exists subscriptions_touch on public.subscriptions;
create trigger subscriptions_touch before update on public.subscriptions
  for each row execute function public.touch_updated_at();
drop trigger if exists billing_profiles_touch on public.billing_profiles;
create trigger billing_profiles_touch before insert or update on public.billing_profiles
  for each row execute function public.touch_updated_at();

-- ---------- Regole di accesso (RLS) ----------
alter table public.organizations    enable row level security;
alter table public.memberships      enable row level security;
alter table public.subscriptions    enable row level security;
alter table public.billing_profiles enable row level security;
alter table public.platform_admins  enable row level security;
alter table public.stripe_events    enable row level security;

-- Lettura di organizzazione, membri e stato abbonamento anche prima del secondo
-- fattore (aal1): servono alla schermata di benvenuto e all'avviso "prova scaduta".
-- Nessun dato di pazienti qui dentro.
drop policy if exists organizations_read on public.organizations;
create policy organizations_read on public.organizations for select to authenticated
  using (public.is_org_member(id) or public.is_platform_admin());
drop policy if exists organizations_rename on public.organizations;
create policy organizations_rename on public.organizations for update to authenticated
  using      (public.is_org_member(id, array['titolare']) and (select auth.jwt() ->> 'aal') = 'aal2')
  with check (public.is_org_member(id, array['titolare']) and (select auth.jwt() ->> 'aal') = 'aal2');

drop policy if exists memberships_read on public.memberships;
create policy memberships_read on public.memberships for select to authenticated
  using (user_id = (select auth.uid()) or public.is_org_member(org_id, array['titolare']) or public.is_platform_admin());

drop policy if exists subscriptions_read on public.subscriptions;
create policy subscriptions_read on public.subscriptions for select to authenticated
  using (public.is_org_member(org_id) or public.is_platform_admin());

-- Fatturazione: solo il titolare, solo con secondo fattore.
drop policy if exists billing_owner on public.billing_profiles;
create policy billing_owner on public.billing_profiles for all to authenticated
  using      (public.is_org_member(org_id, array['titolare']) and (select auth.jwt() ->> 'aal') = 'aal2')
  with check (public.is_org_member(org_id, array['titolare']) and (select auth.jwt() ->> 'aal') = 'aal2');
drop policy if exists billing_admin_read on public.billing_profiles;
create policy billing_admin_read on public.billing_profiles for select to authenticated
  using (public.is_platform_admin());

drop policy if exists platform_admins_self on public.platform_admins;
create policy platform_admins_self on public.platform_admins for select to authenticated
  using (user_id = (select auth.uid()));
-- stripe_events: nessuna regola = nessun accesso dai telefoni, solo dal server.

-- Colonne modificabili dai telefoni: solo il nome dell'organizzazione e la fatturazione.
-- Piani, stati e membri li cambia solo il server.
revoke all on public.organizations, public.memberships, public.subscriptions,
  public.billing_profiles, public.platform_admins, public.stripe_events from anon, authenticated;
grant select on public.organizations, public.memberships, public.subscriptions, public.platform_admins to authenticated;
grant update (name) on public.organizations to authenticated;
grant select, insert, update, delete on public.billing_profiles to authenticated;

revoke all on function public.create_personal_org(uuid, text, text) from public, anon, authenticated;
revoke all on function public.on_auth_user_created() from public, anon, authenticated;
revoke all on function public.records_set_org() from public, anon, authenticated;
revoke all on function public.personal_org(uuid) from public, anon;
grant execute on function public.personal_org(uuid) to service_role;
grant execute on function public.is_org_member(uuid, text[]), public.is_platform_admin(),
  public.org_access(uuid) to authenticated;

-- ---------- Per l'app: "il mio account" in una chiamata ----------
create or replace function public.my_account() returns table (
  org_id uuid, org_name text, role text, plan text, status text,
  trial_ends_at timestamptz, current_period_end timestamptz, cancel_at_period_end boolean,
  access text, is_admin boolean
)
language sql stable security definer set search_path = '' as $$
  select o.id, o.name, m.role, s.plan, s.status, s.trial_ends_at, s.current_period_end,
         coalesce(s.cancel_at_period_end, false), public.org_access(o.id), public.is_platform_admin()
  from public.memberships m
  join public.organizations o on o.id = m.org_id
  left join public.subscriptions s on s.org_id = o.id
  where m.user_id = (select auth.uid())
  order by (m.role = 'titolare') desc, o.created_at
$$;
revoke all on function public.my_account() from public, anon;
grant execute on function public.my_account() to authenticated;

-- ---------- Per il pannello di amministrazione ----------
-- Clienti, piani, stati e attività (ultima sincronizzazione, quanti record): mai contenuti.
create or replace function public.admin_overview() returns table (
  org_id uuid, org_name text, kind text, created_at timestamptz, owner_email text,
  plan text, status text, trial_ends_at timestamptz, current_period_end timestamptz,
  cancel_at_period_end boolean, access text, members bigint, records bigint, last_sync timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then
    raise exception 'solo amministratori' using errcode = '42501';
  end if;
  return query
  select o.id, o.name, o.kind, o.created_at,
         (select u.email::text from public.memberships m join auth.users u on u.id = m.user_id
          where m.org_id = o.id and m.role = 'titolare' order by m.created_at limit 1),
         s.plan, s.status, s.trial_ends_at, s.current_period_end, coalesce(s.cancel_at_period_end, false),
         public.org_access(o.id),
         (select count(*) from public.memberships m where m.org_id = o.id),
         (select count(*) from public.records r where r.org_id = o.id and not r.deleted),
         (select max(r.server_at) from public.records r where r.org_id = o.id)
  from public.organizations o
  left join public.subscriptions s on s.org_id = o.id
  order by o.created_at desc;
end $$;
revoke all on function public.admin_overview() from public, anon;
grant execute on function public.admin_overview() to authenticated;
