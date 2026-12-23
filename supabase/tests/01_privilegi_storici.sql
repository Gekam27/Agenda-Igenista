-- Privilegi predefiniti dei progetti Supabase nati prima di maggio 2026: ogni tabella,
-- sequenza e funzione nuova di public è concessa da sola ad anon, authenticated e
-- service_role. "revoke … from public" quindi NON basta a chiudere una funzione.
alter default privileges in schema public grant all on tables    to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
