-- Notifica del mattino anche ad app chiusa (Web Push, serve soprattutto su iPhone).
--
-- Il server conserva solo l'indirizzo push del telefono, l'ora scelta, il fuso
-- orario e i giorni della settimana. Il testo della notifica è sempre generico
-- ("Il giornale di oggi è pronto"): nessun dato di pazienti o appuntamenti.
-- Da eseguire una volta in Supabase › SQL Editor, dopo 0001-0003.

create table if not exists public.push_subscriptions (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- Indirizzo del servizio push del telefono (Apple, Google, Mozilla…).
  endpoint     text not null unique check (endpoint like 'https://%' and length(endpoint) < 1024),
  p256dh       text not null check (length(p256dh) < 256),
  auth         text not null check (length(auth) < 64),
  morning_time time not null default '07:00',
  time_zone    text not null default 'Europe/Rome' check (length(time_zone) < 64),
  -- 0 = domenica … 6 = sabato.
  weekdays     smallint[] not null default '{1,2,3,4,5,6}'
               check (weekdays <@ '{0,1,2,3,4,5,6}'::smallint[]),
  enabled      boolean not null default true,
  -- Ultimo giorno (nel fuso del telefono) in cui è partita: una sola al giorno.
  last_sent    date,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists push_subscriptions_owner on public.push_subscriptions (owner_id);

-- Fuso orario valido (un nome sbagliato farebbe fallire l'invio a tutti).
create or replace function public.push_subscriptions_before_write() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform now() at time zone new.time_zone;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists push_subscriptions_before_write on public.push_subscriptions;
create trigger push_subscriptions_before_write before insert or update on public.push_subscriptions
  for each row execute function public.push_subscriptions_before_write();

alter table public.push_subscriptions enable row level security;
drop policy if exists push_owner on public.push_subscriptions;
create policy push_owner on public.push_subscriptions for all to authenticated
  using      (owner_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2')
  with check (owner_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2');

-- Telefoni a cui tocca adesso: giorno giusto, ora passata da meno di 3 ore,
-- non ancora mandata oggi. Solo per la funzione (service role).
create or replace function public.push_due()
returns table (id uuid, endpoint text, p256dh text, auth text, local_date date)
language sql stable security definer set search_path = '' as $$
  select s.id, s.endpoint, s.p256dh, s.auth, (now() at time zone s.time_zone)::date
  from public.push_subscriptions s
  where s.enabled
    and (extract(isodow from now() at time zone s.time_zone)::int % 7)::smallint = any (s.weekdays)
    and ((now() at time zone s.time_zone)::time - s.morning_time) between interval '0' and interval '3 hours'
    and (s.last_sent is null or s.last_sent < (now() at time zone s.time_zone)::date)
$$;
revoke all on function public.push_due() from public, anon, authenticated;
grant execute on function public.push_due() to service_role;
