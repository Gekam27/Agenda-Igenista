-- Dopo la 0010 l'utente di prima ha il piano omaggio e i suoi record l'organizzazione.
\set ON_ERROR_STOP 1
do $$ begin
  if (select plan <> 'omaggio' from public.subscriptions where org_id = public.personal_org('00000000-0000-0000-0000-00000000000a')) then
    raise exception 'FALLITO: utente esistente senza piano omaggio';
  end if;
  if exists (select 1 from public.records where owner_id = '00000000-0000-0000-0000-00000000000a' and org_id is null) then
    raise exception 'FALLITO: record esistenti senza organizzazione';
  end if;
  if public.org_access(public.personal_org('00000000-0000-0000-0000-00000000000a')) <> 'completo' then
    raise exception 'FALLITO: utente esistente perde l''accesso';
  end if;
  raise notice 'ok: utenti esistenti passano al piano omaggio senza perdere nulla';
end $$;
