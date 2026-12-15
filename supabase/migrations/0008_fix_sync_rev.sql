-- Correzione: "permission denied for sequence sync_rev" alla prima sincronizzazione.
-- La 0001 toglie agli utenti l'accesso alla sequenza (giusto: nessuno deve poter
-- scegliere o consumare i numeri) ma il trigger girava con i permessi dell'utente.
-- Ora il trigger gira con i permessi del proprietario della tabella.
alter function public.records_before_write() security definer;
alter function public.records_before_write() set search_path = '';
