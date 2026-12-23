-- 0014: la configurazione del protocollo ha la sua unica riga (senza, il minimo non è applicabile).
-- min_protocol può essere stato alzato apposta: il valore non si controlla.
-- Sola lettura. Una riga per ogni controllo fallito (solo conteggi); nessuna riga = tutto a posto.
select 'righe in sync_config: ' || count(*) || ' invece di 1' from public.sync_config having count(*) <> 1;
