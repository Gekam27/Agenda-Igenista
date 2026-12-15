-- Sincronizzazione cifrata di Agenda Igienista (Supabase, regione UE).
--
-- Il server vede SOLO: proprietario, nome della tabella, id, data di ultima
-- modifica, se è cancellato, e testo cifrato. Nomi, note cliniche, date degli
-- appuntamenti, foto: tutto cifrato sul telefono con la DEK, che il server non ha.
--
-- Accesso: solo il proprietario, solo dopo il secondo fattore (TOTP, aal2).
-- Da eseguire una volta in Supabase › SQL Editor.

-- ---------- Cassaforte: la DEK incartata (frase segreta / chiave di recupero) ----------
create table if not exists public.vaults (
  owner_id   uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  -- Record della cassaforte: parametri Argon2id, DEK cifrata. Nessun segreto in chiaro.
  record     jsonb not null check (pg_column_size(record) < 8192),
  -- Valore noto cifrato con la DEK: un telefono verifica di avere la stessa chiave.
  dek_check  text  not null check (length(dek_check) < 512),
  updated_at timestamptz not null
);

-- ---------- Record cifrati ----------
create sequence if not exists public.sync_rev;

create table if not exists public.records (
  owner_id   uuid not null default auth.uid() references auth.users (id) on delete cascade,
  tbl        text not null check (tbl in ('studios', 'treatmentTypes', 'patients', 'appointments', 'visits', 'photos')),
  id         uuid not null,
  -- updatedAt del record sul telefono: vince la modifica più recente.
  updated_at timestamptz not null,
  deleted    boolean not null default false,
  -- "v1." + base64url(IV ‖ ciphertext), AAD "sync:<tbl>:<id>:v1". Vuoto per i cancellati.
  payload    text not null check (length(payload) < 1000000),
  -- Numero progressivo per proprietario: i telefoni scaricano "tutto dopo rev N".
  rev        bigint not null default 0,
  server_at  timestamptz not null default now(),
  primary key (owner_id, tbl, id)
);
create index if not exists records_owner_rev on public.records (owner_id, rev);

create or replace function public.records_before_write() returns trigger
-- security definer: gli utenti non hanno accesso diretto alla sequenza sync_rev.
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.owner_id <> old.owner_id or new.tbl <> old.tbl or new.id <> old.id then
      raise exception 'chiave non modificabile';
    end if;
    -- Una modifica più vecchia di quella salvata non sovrascrive (last writer wins).
    if new.updated_at < old.updated_at then
      return null;
    end if;
  end if;
  -- Scritture in fila per proprietario: rev cresce nell'ordine di commit,
  -- così chi scarica "dopo rev N" non salta mai una riga.
  perform pg_advisory_xact_lock(hashtextextended(new.owner_id::text, 0));
  new.rev := nextval('public.sync_rev');
  new.server_at := now();
  return new;
end $$;

drop trigger if exists records_before_write on public.records;
create trigger records_before_write before insert or update on public.records
  for each row execute function public.records_before_write();

-- ---------- Regole di accesso (RLS) ----------
alter table public.vaults  enable row level security;
alter table public.records enable row level security;

drop policy if exists vaults_owner on public.vaults;
create policy vaults_owner on public.vaults for all to authenticated
  using      (owner_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2')
  with check (owner_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2');

drop policy if exists records_owner on public.records;
create policy records_owner on public.records for all to authenticated
  using      (owner_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2')
  with check (owner_id = (select auth.uid()) and (select auth.jwt() ->> 'aal') = 'aal2');

revoke all on public.vaults, public.records from anon;
grant select, insert, update, delete on public.vaults, public.records to authenticated;
revoke all on sequence public.sync_rev from anon, authenticated;

-- ---------- Foto: file già cifrati sul telefono, bucket privato ----------
insert into storage.buckets (id, name, public, file_size_limit)
values ('photos', 'photos', false, 10485760)
on conflict (id) do update set public = false, file_size_limit = 10485760;

-- Percorso: <owner_id>/<photo_id>/image|thumb
drop policy if exists photos_owner on storage.objects;
create policy photos_owner on storage.objects for all to authenticated
  using (
    bucket_id = 'photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select auth.jwt() ->> 'aal') = 'aal2'
  )
  with check (
    bucket_id = 'photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select auth.jwt() ->> 'aal') = 'aal2'
  );
