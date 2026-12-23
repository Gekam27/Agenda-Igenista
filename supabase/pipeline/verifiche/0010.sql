-- 0010: ogni account ha la sua organizzazione con un abbonamento, ogni record ha org_id.
-- Sola lettura. Una riga per ogni controllo fallito (solo conteggi); nessuna riga = tutto a posto.
select 'account senza organizzazione personale: ' || count(*) from auth.users u
where not exists (select 1 from public.memberships m where m.user_id = u.id and m.role = 'titolare') having count(*) > 0
union all
select 'organizzazioni con un titolare ma senza abbonamento: ' || count(*) from public.organizations o
where exists (select 1 from public.memberships m where m.org_id = o.id and m.role = 'titolare')
  and not exists (select 1 from public.subscriptions s where s.org_id = o.id) having count(*) > 0
union all
select 'record senza org_id: ' || count(*) from public.records where org_id is null having count(*) > 0;
