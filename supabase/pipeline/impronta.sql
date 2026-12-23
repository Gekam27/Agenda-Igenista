-- Impronta del database: UN oggetto JSON {"chiave": "valore", …} con lo stato della
-- struttura (tabelle, colonne, regole, permessi, funzioni, trigger, bucket, sveglie).
-- Sola lettura. Nessun dato delle tabelle. Si esegue con: psql -XqtA -f impronta.sql
--
-- Due database con la stessa struttura danno lo stesso testo, chiunque la legga: le
-- impostazioni che cambiano il modo in cui Postgres riscrive le definizioni sono fissate qui.
-- I valori lunghi diventano una somma md5. I permessi stanno in chiavi a parte
-- ("permessi:…") solo per PUBLIC, anon, authenticated e service_role: quelli del
-- proprietario non servono. MAINTAIN (solo da Postgres 17) non è elencato.
-- cron, storage e vault possono mancare: in quel caso le loro chiavi non compaiono.
begin transaction isolation level repeatable read, read only;
set local search_path = '';
set local timezone = 'UTC';
set local datestyle = 'ISO, YMD';
set local intervalstyle = 'postgres';
set local quote_all_identifiers = off;
set local extra_float_digits = 1;

with
-- public più ogni schema creato dalle migrazioni: tutti tranne quelli di Postgres, di Supabase
-- e delle estensioni.
schemi as (
  select n.* from pg_namespace n
  where n.nspname !~ '^pg_' and n.nspname <> all (array['information_schema', 'auth', 'storage', 'extensions', 'vault', 'realtime', '_realtime',
    'graphql', 'graphql_public', 'pgbouncer', 'supabase_functions', 'supabase_migrations', 'cron', 'net', 'pgsodium', 'pgsodium_masks', 'pgtle',
    'pgmq', '_analytics', '_supavisor', 'tiger', 'tiger_data', 'topology'])
    and not exists (select 1 from pg_depend d where d.classid = 'pg_namespace'::regclass and d.objid = n.oid and d.deptype = 'e')
),
ruoli(oid, nome) as (
  select 0::oid, 'PUBLIC'
  union all
  select oid, rolname::text from pg_roles where rolname in ('anon', 'authenticated', 'service_role')
),
-- Oggetti creati da noi (non da un'estensione).
rel as (
  select c.*, n.nspname, format('%I.%I', n.nspname, c.relname) as nome
  from pg_class c join schemi n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
    and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
),
fun as (
  select p.*, format('%I.%I(%s)', n.nspname, p.proname, oidvectortypes(p.proargtypes)) as nome
  from pg_proc p join schemi n on n.oid = p.pronamespace
  where not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
),
-- cron e storage si leggono solo se esistono e si possono leggere: la domanda è un testo,
-- eseguito da query_to_xml; la risposta passa in esadecimale per non subire modifiche.
domande(tabella, domanda) as (
  values
    ('storage.buckets', $q$select coalesce(json_agg(json_build_object('k', 'bucket:' || id, 'v',
        concat_ws('; ', case when public then 'PUBBLICO' else 'privato' end, 'limite=' || coalesce(file_size_limit::text, 'nessuno'),
        'tipi=' || coalesce(array_to_string(allowed_mime_types, ','), 'tutti')))), '[]') from storage.buckets$q$),
    ('cron.job', $q$select coalesce(json_agg(json_build_object('k', 'sveglia:' || coalesce(jobname, 'numero ' || jobid), 'v',
        concat_ws('; ', schedule, case when active then 'attiva' else 'spenta' end, 'utente=' || username, 'comando=' || md5(replace(command, E'\r', ''))))), '[]') from cron.job$q$)
),
esterne as (
  select case when to_regclass(tabella) is null then null
    when not coalesce(has_schema_privilege(split_part(tabella, '.', 1), 'usage') and has_table_privilege(to_regclass(tabella), 'select'), false)
      then json_build_array(json_build_object('k', 'illeggibile:' || tabella, 'v', 'si'))
    else convert_from(decode((xpath('/row/t/text()', query_to_xml(
      'select encode(convert_to((' || domanda || ')::text, ''UTF8''), ''hex'') as t', false, true, '')))[1]::text, 'hex'), 'UTF8')::json
    end as j
  from domande
),
voci(k, v) as (
  -- Tabelle, viste, sequenze
  select case relkind when 'S' then 'sequenza:' when 'v' then 'vista:' when 'm' then 'vista:' else 'tabella:' end || nome,
    concat_ws('; ', 'proprietario=' || pg_get_userbyid(relowner),
      case when relkind = 'p' then 'partizionata' when relkind = 'f' then 'esterna' when relkind = 'm' then 'materializzata' when relpersistence = 'u' then 'unlogged' end,
      nullif(array_to_string(reloptions, ','), ''),
      case when relkind in ('v', 'm') then 'definizione=' || md5(pg_get_viewdef(oid)) end,
      (select format('%s da %s a %s passo %s%s', format_type(s.seqtypid, null), s.seqmin, s.seqmax, s.seqincrement, case when s.seqcycle then ' ciclica' else '' end)
       from pg_sequence s where s.seqrelid = rel.oid))
  from rel
  union all
  select 'rls:' || format('%I.%I', n.nspname, c.relname),
    case when c.relrowsecurity then 'attiva' else 'SPENTA' end || case when c.relforcerowsecurity then ' anche per il proprietario' else '' end
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.oid in (select oid from rel where relkind in ('r', 'p')) or c.oid = to_regclass('storage.objects') or c.oid = to_regclass('storage.buckets')
  union all
  select 'colonna:' || rel.nome || '.' || quote_ident(a.attname),
    concat_ws(' ', format_type(a.atttypid, a.atttypmod),
      case when a.attcollation <> 0 and a.attcollation <> (select t.typcollation from pg_type t where t.oid = a.atttypid) then 'collate ' || a.attcollation::regcollation end,
      case when a.attnotnull then 'not null' end,
      case a.attidentity when 'a' then 'identity always' when 'd' then 'identity' end,
      case when d.oid is not null then case a.attgenerated when 's' then 'generata ' else 'default ' end
        || case when length(pg_get_expr(d.adbin, d.adrelid)) <= 100 then pg_get_expr(d.adbin, d.adrelid) else 'md5:' || md5(pg_get_expr(d.adbin, d.adrelid)) end end)
  from rel join pg_attribute a on a.attrelid = rel.oid and a.attnum > 0 and not a.attisdropped
  left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
  where rel.relkind <> 'S'
  union all
  -- Vincoli (da Postgres 18 anche "not null" è un vincolo: qui è già nella colonna)
  select 'vincolo:' || rel.nome || '.' || quote_ident(c.conname),
    case when length(x.def) <= 160 then x.def else 'md5:' || md5(x.def) end
  from pg_constraint c join rel on rel.oid = c.conrelid cross join lateral (select pg_get_constraintdef(c.oid) as def) x
  where c.contype <> 'n' and c.contype <> 't'
  union all
  select 'indice:' || rel.nome || '.' || quote_ident(ic.relname),
    pg_get_indexdef(i.indexrelid) || case when i.indisvalid and i.indisready then '' else ' (NON VALIDO)' end
  from pg_index i join rel on rel.oid = i.indrelid join pg_class ic on ic.oid = i.indexrelid
  union all
  select 'tipo:' || format('%I.%I', n.nspname, t.typname),
    case t.typtype when 'e' then 'enum ' || (select string_agg(quote_literal(e.enumlabel), ',' order by e.enumsortorder) from pg_enum e where e.enumtypid = t.oid)
      when 'd' then concat_ws(' ', 'dominio', format_type(t.typbasetype, t.typtypmod), case when t.typnotnull then 'not null' end, 'default ' || t.typdefault,
        (select string_agg(pg_get_constraintdef(c.oid), ' ' order by c.conname) from pg_constraint c where c.contypid = t.oid and c.contype = 'c'))
      else 'composto ' || md5((select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ',' order by a.attnum) from pg_attribute a where a.attrelid = t.typrelid and a.attnum > 0 and not a.attisdropped)) end
  from pg_type t join schemi n on n.oid = t.typnamespace
  where (t.typtype in ('e', 'd') or t.typtype = 'c' and (select relkind from pg_class where oid = t.typrelid) = 'c')
    and not exists (select 1 from pg_depend d where d.classid = 'pg_type'::regclass and d.objid = t.oid and d.deptype = 'e')
  union all
  -- Funzioni: intestazione, corpo, impostazioni. Gli a capo di Windows non contano.
  select 'funzione:' || nome,
    concat_ws('; ', case when prosecdef then 'security definer' else 'security invoker' end, 'proprietario=' || pg_get_userbyid(proowner),
      coalesce(array_to_string(proconfig, ', '), 'search_path NON fissato'),
      'definizione=' || md5(case when prokind = 'a' then 'aggregato' else replace(pg_get_functiondef(oid), E'\r', '') end))
  from fun
  union all
  -- Trigger: i nostri sulle tabelle public e quelli messi su auth e storage (non quelli di Supabase)
  select 'trigger:' || format('%I.%I.%I', n.nspname, c.relname, t.tgname),
    case t.tgenabled when 'O' then '' when 'D' then 'SPENTO ' else 'modo ' || t.tgenabled::text || ' ' end || pg_get_triggerdef(t.oid)
  from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
  join pg_proc p on p.oid = t.tgfoid join pg_namespace pn on pn.oid = p.pronamespace
  where not t.tgisinternal and (n.oid in (select oid from schemi) or n.nspname in ('auth', 'storage') and pn.nspname not in ('auth', 'storage'))
  union all
  -- Controlli interni (chiavi esterne) spenti con "disable trigger all"
  select 'controlli spenti:' || rel.nome, count(*)::text from pg_trigger t join rel on rel.oid = t.tgrelid
  where t.tgisinternal and t.tgenabled <> 'O' group by rel.nome
  union all
  -- Regole di riscrittura (CREATE RULE), diverse da quelle delle viste
  select 'riscrittura:' || format('%I.%I.%I', n.nspname, c.relname, w.rulename), md5(pg_get_ruledef(w.oid))
  from pg_rewrite w join pg_class c on c.oid = w.ev_class join pg_namespace n on n.oid = c.relnamespace
  where w.rulename <> '_RETURN' and (n.oid in (select oid from schemi) or n.nspname in ('auth', 'storage'))
  union all
  -- I ruoli dell'app: se saltano le regole RLS o ereditano i poteri di un altro ruolo
  select 'ruolo:' || o.rolname, concat_ws('; ', case when o.rolsuper then 'SUPERUTENTE' end, case when o.rolbypassrls then 'SALTA LA RLS' end,
    'membro di=' || coalesce((select string_agg(g.rolname::text, ',' order by g.rolname) from pg_auth_members m join pg_roles g on g.oid = m.roleid where m.member = o.oid), 'nessuno'))
  from pg_roles o where o.rolname in ('anon', 'authenticated')
  union all
  -- Regole di accesso (RLS)
  select 'regola:' || format('%I.%I.%I', schemaname, tablename, policyname),
    concat_ws('; ', cmd, lower(permissive), 'ruoli=' || (select string_agg(r::text, ',' order by r::text) from unnest(roles) r),
      'using=' || md5(qual), 'check=' || md5(with_check))
  from pg_policies where schemaname = 'storage' or schemaname in (select nspname from schemi)
  union all
  -- Permessi su tabelle e sequenze
  select format('permessi:%s:%s', rel.nome, r.nome),
    string_agg(a.privilege_type || case when a.is_grantable then '*' else '' end, ',' order by a.privilege_type)
  from rel cross join lateral aclexplode(coalesce(rel.relacl, acldefault(case when rel.relkind = 'S' then 's' else 'r' end::"char", rel.relowner))) a
  join ruoli r on r.oid = a.grantee
  where a.privilege_type <> 'MAINTAIN'
  group by rel.nome, r.nome
  union all
  -- Permessi sulle singole colonne
  select format('permessi:%s.%I:%s', rel.nome, at.attname, r.nome),
    string_agg(a.privilege_type || case when a.is_grantable then '*' else '' end, ',' order by a.privilege_type)
  from rel join pg_attribute at on at.attrelid = rel.oid and at.attnum > 0 and not at.attisdropped and at.attacl is not null
  cross join lateral aclexplode(at.attacl) a join ruoli r on r.oid = a.grantee
  group by rel.nome, at.attname, r.nome
  union all
  select format('permessi:%s:%s', fun.nome, r.nome), 'EXECUTE' || case when bool_or(a.is_grantable) then '*' else '' end
  from fun cross join lateral aclexplode(coalesce(fun.proacl, acldefault('f', fun.proowner))) a join ruoli r on r.oid = a.grantee
  group by fun.nome, r.nome
  union all
  select 'schema:' || quote_ident(nspname), 'proprietario=' || pg_get_userbyid(nspowner) from schemi where nspname <> 'public'
  union all
  select format('permessi:schema %I:%s', n.nspname, r.nome), string_agg(a.privilege_type, ',' order by a.privilege_type)
  from schemi n cross join lateral aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a join ruoli r on r.oid = a.grantee
  group by n.nspname, r.nome
  union all
  -- Solo per avviso (nome senza punto, così non blocca): permessi dati a mano ad altri ruoli, o
  -- sugli schemi di Supabase ai ruoli dell'app.
  select format('concessione:%s in %s:%s', c.relname, c.nspname, g.rolname), string_agg(a.privilege_type, ',' order by a.privilege_type)
  from rel c cross join lateral aclexplode(c.relacl) a join pg_roles g on g.oid = a.grantee
  where a.grantee <> c.relowner and a.privilege_type <> 'MAINTAIN' and g.rolname !~ '^(supabase_|pg_)'
    and g.rolname not in ('postgres', 'anon', 'authenticated', 'service_role', 'dashboard_user', 'authenticator', 'pgbouncer')
  group by c.relname, c.nspname, g.rolname
  union all
  select format('concessione:schema %s:%s', n.nspname, r.nome), string_agg(a.privilege_type, ',' order by a.privilege_type)
  from pg_namespace n cross join lateral aclexplode(n.nspacl) a join ruoli r on r.oid = a.grantee
  where n.nspname in ('auth', 'storage', 'vault', 'cron') group by n.nspname, r.nome
  union all
  -- Permessi che riceveranno da soli gli oggetti creati da "postgres" in public
  select format('predefiniti:%s:%s', case d.defaclobjtype when 'r' then 'tabelle' when 'S' then 'sequenze' when 'f' then 'funzioni' else d.defaclobjtype::text end, r.nome),
    string_agg(a.privilege_type, ',' order by a.privilege_type)
  from pg_default_acl d cross join lateral aclexplode(d.defaclacl) a join ruoli r on r.oid = a.grantee
  where d.defaclnamespace = 'public'::regnamespace and pg_get_userbyid(d.defaclrole) = 'postgres' and a.privilege_type <> 'MAINTAIN'
  group by d.defaclobjtype, r.nome
  union all
  select 'estensione:' || e.extname, n.nspname from pg_extension e join pg_namespace n on n.oid = e.extnamespace
  union all
  -- Tabelle nostre trasmesse in tempo reale
  select format('pubblicazione:%s:%s', pubname, format('%I.%I', schemaname, tablename)), 'si' from pg_publication_tables where schemaname in (select nspname from schemi)
  union all
  select e.value ->> 'k', e.value ->> 'v' from esterne cross join lateral json_array_elements(coalesce(j, '[]')) e
)
select json_object_agg(k, coalesce(v, '') order by k collate "C") from voci;
commit;
