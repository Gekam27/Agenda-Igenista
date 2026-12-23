-- Permessi scritti per esteso, senza contare su quelli predefiniti di Supabase.
--
-- Perché: Supabase concede (o, dal 30 ottobre 2026, NON concede più) da solo i permessi
-- sulle tabelle nuove, e concede l'esecuzione delle funzioni ad anon e authenticated.
-- Le migrazioni precedenti davano per scontato ora l'uno ora l'altro caso:
-- 1. personal_org(uuid) restava chiamabile da ogni utente collegato: dato l'id di
--    un'altra persona rispondeva con l'id della sua organizzazione;
-- 2. authenticated poteva avere TRUNCATE, che non rispetta le regole per riga;
-- 3. con i permessi nuovi l'app non può registrare la notifica del mattino e le
--    funzioni del server (service_role) non possono scrivere: la notifica non verrebbe
--    segnata come mandata e ripartirebbe ogni 5 minuti.
--
-- Nessun dato cambia, nessuna regola RLS cambia. Si può rieseguire. Non dipende dalla
-- 0015 e non tocca le sue tabelle.

-- ---------- Tabelle: si azzera e si concede solo ciò che serve ----------
revoke all on public.records, public.vaults, public.shared_cards, public.push_subscriptions
  from public, anon, authenticated;
grant select, insert, update, delete on public.records, public.vaults, public.shared_cards,
  public.push_subscriptions to authenticated;

-- Il server (funzioni edge): notifica del mattino e abbonamenti. Qui non riceve
-- niente su record, cassaforti e link: non gli servono (nei progetti con i permessi vecchi li ha
-- già da Supabase, e lì trova solo testo cifrato).
grant select, update, delete on public.push_subscriptions to service_role;
grant select, insert, update, delete on public.subscriptions, public.stripe_events to service_role;
grant select, insert, update, delete on public.customer_invoices to service_role;
grant select on public.organizations, public.memberships, public.billing_profiles to service_role;

-- ---------- Funzioni ----------
revoke all on function public.personal_org(uuid) from public, anon, authenticated;
grant execute on function public.personal_org(uuid) to service_role;
-- Rispondono solo su chi chiama; servono alle regole di accesso, non a chi non ha un account.
revoke all on function public.is_org_member(uuid, text[]), public.is_platform_admin() from public, anon;
grant execute on function public.is_org_member(uuid, text[]), public.is_platform_admin() to authenticated;
-- Funzioni dei trigger: nessuno le chiama a mano.
revoke all on function public.records_before_write(), public.shared_cards_cleanup(),
  public.push_subscriptions_before_write(), public.touch_updated_at() from public, anon, authenticated;
