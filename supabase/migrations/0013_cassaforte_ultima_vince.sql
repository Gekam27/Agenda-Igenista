-- Cassaforte: anche qui vince la versione più recente, come per i record.
--
-- Prima: l'upsert della cassaforte sovrascriveva sempre, anche con una versione
-- più vecchia (es. due telefoni che cambiano la frase segreta quasi insieme, o
-- un telefono con l'orologio indietro che invia per ultimo). I telefoni potevano
-- restare con frasi segrete diverse. Ora una versione più vecchia di quella
-- salvata viene ignorata; il telefono che l'ha inviata riceve la più recente al
-- giro successivo (vede updated_at più nuovo di quello che conosce).
-- Solo aggiunte: nessun dato cambia. Si può rieseguire.

create or replace function public.vaults_before_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.owner_id <> old.owner_id then
    raise exception 'proprietario non modificabile';
  end if;
  if new.updated_at < old.updated_at then
    return null;
  end if;
  return new;
end $$;

drop trigger if exists vaults_before_update on public.vaults;
create trigger vaults_before_update before update on public.vaults
  for each row execute function public.vaults_before_update();

revoke all on function public.vaults_before_update() from public, anon, authenticated;
