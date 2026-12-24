-- Simula il progetto di oggi: utente creato a mano PRIMA della 0010, con record.
\set ON_ERROR_STOP 1
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'esistente@example.com');
insert into public.records (owner_id, tbl, id, updated_at, payload)
values ('00000000-0000-0000-0000-00000000000a', 'patients', gen_random_uuid(), now(), 'v1.x');
