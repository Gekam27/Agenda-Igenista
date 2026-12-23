-- Privilegi predefiniti nuovi (progetti nati dal 30 maggio 2026, tutti dal 30 ottobre 2026):
-- leggere e scrivere una tabella nuova va concesso a mano, ANCHE a service_role.
-- https://supabase.com/changelog/45329-breaking-change-tables-not-exposed-to-data-and-graphql-api-automatically
alter default privileges in schema public grant truncate, references, trigger on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
