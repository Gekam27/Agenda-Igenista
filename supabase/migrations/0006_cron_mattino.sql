-- Sveglia ogni 5 minuti la funzione "giornale-mattino", che manda la notifica
-- ai telefoni a cui tocca. Da eseguire DOPO aver pubblicato la funzione e
-- salvato i due segreti nel Vault (vedi LEGGIMI.md, passo "Notifica del mattino").

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule('giornale-mattino') where exists (select 1 from cron.job where jobname = 'giornale-mattino');

select cron.schedule(
  'giornale-mattino',
  '*/5 * * * *',
  $$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'agenda_url') || '/functions/v1/giornale-mattino',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-agenda-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'agenda_cron_secret')
    ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 20000
  );
  $$
);
