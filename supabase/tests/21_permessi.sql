-- Controllo generale sul catalogo: vale anche per tabelle e funzioni aggiunte in futuro.
\set ON_ERROR_STOP 1
reset role;
do $$
declare bad text;
begin
  select string_agg(relname, ', ') into bad from pg_class
   where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and not relrowsecurity;
  if bad is not null then raise exception 'FALLITO: tabelle senza RLS: %', bad; end if;

  -- Permesso effettivo: conta anche quello dato a PUBLIC o su una sola colonna.
  select string_agg(c.relname || ' (' || t.p || ')', ', ') into bad
    from pg_class c cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) t (p)
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
     and case when t.p in ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES') then has_any_column_privilege('anon', c.oid, t.p)
              else has_table_privilege('anon', c.oid, t.p) end;
  if bad is not null then raise exception 'FALLITO: permessi concessi ad anon: %', bad; end if;

  select string_agg(distinct c.relname || ' (' || a.privilege_type || ')', ', ') into bad
    from pg_class c, lateral aclexplode(c.relacl) a join pg_roles r on r.oid = a.grantee
   where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and r.rolname = 'authenticated'
     and a.privilege_type not in ('SELECT', 'INSERT', 'UPDATE', 'DELETE');
  if bad is not null then raise exception 'FALLITO: permessi di troppo ad authenticated: %', bad; end if;

  -- Funzioni che saltano le regole per riga: solo quelle previste si chiamano da fuori.
  -- Chi ne aggiunge una deve deciderlo qui (poltrona_*: migrazione 0015).
  select string_agg(p.proname || ' → ' || r.rolname, ', ') into bad
    from pg_proc p cross join (values ('anon'), ('authenticated')) r (rolname)
   where p.pronamespace = 'public'::regnamespace and p.prosecdef
     and has_function_privilege(r.rolname, p.oid, 'execute')
     and (p.proname, r.rolname) not in (
       ('open_shared_card', 'anon'), ('open_shared_card', 'authenticated'),
       ('is_org_member', 'authenticated'), ('is_platform_admin', 'authenticated'),
       ('my_account', 'authenticated'), ('admin_overview', 'authenticated'),
       ('poltrona_pc_poll', 'anon'), ('poltrona_pc_poll', 'authenticated'),
       ('poltrona_pc_take', 'anon'), ('poltrona_pc_take', 'authenticated'),
       ('poltrona_pc_end', 'anon'), ('poltrona_pc_end', 'authenticated'),
       ('poltrona_phone_status', 'authenticated'));
  if bad is not null then raise exception 'FALLITO: funzioni security definer aperte: %', bad; end if;

  select string_agg(p.proname, ', ') into bad from pg_proc p
   where p.pronamespace = 'public'::regnamespace and p.prosecdef
     and not coalesce(p.proconfig::text like '%search_path=%', false);
  if bad is not null then raise exception 'FALLITO: security definer senza search_path: %', bad; end if;
  raise notice 'ok: RLS ovunque, niente per anon, niente TRUNCATE, funzioni privilegiate solo quelle previste';
end $$;
