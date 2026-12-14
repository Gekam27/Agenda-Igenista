-- Link cifrato per condividere la scheda di un paziente (es. col dentista).
--
-- Il PDF è cifrato sul telefono con una chiave casuale che sta SOLO nella parte
-- "#..." del link: non arriva mai al server. Il server conserva testo cifrato,
-- scadenza (max 30 giorni) e quante volte il link è stato aperto.
-- Chi ha il link legge tramite la funzione open_shared_card, senza account.

create table if not exists public.shared_cards (
  id             uuid primary key,
  owner_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null,
  revoked        boolean not null default false,
  ciphertext     text not null check (length(ciphertext) < 8000000),
  opened_count   integer not null default 0,
  last_opened_at timestamptz,
  check (expires_at <= created_at + interval '30 days')
);

alter table public.shared_cards enable row level security;

drop policy if exists shared_cards_owner on public.shared_cards;
create policy shared_cards_owner on public.shared_cards for all to authenticated
  using      (owner_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2')
  with check (owner_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2');

revoke all on public.shared_cards from anon;
grant select, insert, update, delete on public.shared_cards to authenticated;

-- Lettura per chi ha il link: solo se non scaduto e non revocato. Conta le aperture.
create or replace function public.open_shared_card(p_id uuid) returns text
language sql security definer set search_path = '' as $$
  update public.shared_cards
     set opened_count = opened_count + 1, last_opened_at = now()
   where id = p_id and not revoked and expires_at > now()
  returning ciphertext;
$$;
revoke all on function public.open_shared_card(uuid) from public;
grant execute on function public.open_shared_card(uuid) to anon, authenticated;

-- Pulizia: i link scaduti da più di un giorno si cancellano a ogni nuovo link.
create or replace function public.shared_cards_cleanup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.shared_cards where owner_id = new.owner_id and expires_at < now() - interval '1 day';
  return new;
end $$;
drop trigger if exists shared_cards_cleanup on public.shared_cards;
create trigger shared_cards_cleanup after insert on public.shared_cards
  for each row execute function public.shared_cards_cleanup();
