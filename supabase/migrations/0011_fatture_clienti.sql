-- Fatture della piattaforma alle clienti (una per ogni pagamento riuscito su Stripe).
-- Stripe incassa ma non emette fattura elettronica italiana: il webhook mette qui
-- la fattura "da emettere"; un invio automatico tramite il fornitore accreditato
-- SdI (scelto dal thread fiscale) la emette e aggiorna stato e numero.
-- SOLO AGGIUNTE. Dopo la 0010.

create table if not exists public.customer_invoices (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references public.organizations (id) on delete restrict,
  stripe_invoice_id text not null unique check (stripe_invoice_id like 'in_%'),
  -- Importi in centesimi di euro. I prezzi sono IVA inclusa.
  totale_cents      integer not null check (totale_cents >= 0),
  imponibile_cents  integer not null check (imponibile_cents >= 0),
  iva_cents         integer not null check (iva_cents >= 0),
  descrizione       text not null check (length(descrizione) between 3 and 300),
  pagata_il         timestamptz not null,
  -- Fotografia dei dati di fatturazione al momento del pagamento.
  dati_cliente      jsonb,
  stato             text not null default 'da_emettere'
                    check (stato in ('da_emettere', 'in_invio', 'emessa', 'scartata', 'mancano_dati')),
  numero            text,
  sdi_id            text,
  errore            text check (length(errore) < 2000),
  emessa_il         timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  check (imponibile_cents + iva_cents = totale_cents)
);
create index if not exists customer_invoices_org on public.customer_invoices (org_id, pagata_il desc);
create index if not exists customer_invoices_todo on public.customer_invoices (stato) where stato in ('da_emettere', 'mancano_dati');

drop trigger if exists customer_invoices_touch on public.customer_invoices;
create trigger customer_invoices_touch before update on public.customer_invoices
  for each row execute function public.touch_updated_at();

-- Le clienti vedono le proprie fatture (titolare); scrive solo il server.
alter table public.customer_invoices enable row level security;
drop policy if exists customer_invoices_read on public.customer_invoices;
create policy customer_invoices_read on public.customer_invoices for select to authenticated
  using (public.is_org_member(org_id, array['titolare']) or public.is_platform_admin());
revoke all on public.customer_invoices from anon, authenticated;
grant select on public.customer_invoices to authenticated;
