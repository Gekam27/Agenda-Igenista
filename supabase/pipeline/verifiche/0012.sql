-- 0012: gli eventi Stripe arrivati prima della colonna processed_at risultano già elaborati.
-- Un evento recente (o fallito) senza processed_at è normale, quindi si segnala solo il segno
-- certo che l'aggiornamento non è mai passato: eventi vecchi e NESSUNO elaborato.
-- Sola lettura. Una riga per ogni controllo fallito (solo conteggi); nessuna riga = tutto a posto.
select 'eventi Stripe vecchi mai segnati come elaborati: ' || count(*) from public.stripe_events
where processed_at is null and received_at < now() - interval '3 days'
  and not exists (select 1 from public.stripe_events where processed_at is not null)
having count(*) > 0;
