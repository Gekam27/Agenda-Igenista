-- Revisione di sicurezza della PR 32 (security/review-pr32.md, punto 2):
-- org_access(org) non è più chiamabile dai telefoni su un'organizzazione qualsiasi.
-- L'app legge il proprio accesso da my_account(); le funzioni del server e le
-- regole del database continuano a usare org_access internamente.
revoke execute on function public.org_access(uuid) from public, anon, authenticated;
grant execute on function public.org_access(uuid) to service_role;

-- Webhook Stripe: un evento "prenotato" ma mai completato (funzione morta per
-- timeout) torna rielaborabile dopo 10 minuti. processed_at = elaborazione finita.
alter table public.stripe_events add column if not exists processed_at timestamptz;
update public.stripe_events set processed_at = received_at where processed_at is null;
