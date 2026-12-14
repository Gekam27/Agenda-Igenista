-- Link della scheda: numero massimo di aperture e PIN facoltativo.
-- Da eseguire dopo 0003_link_scheda.sql.
--
-- max_opens   : dopo tante aperture riuscite il link non si apre più (predefinito 5).
-- pin_check   : prova del PIN calcolata sul telefono dalla chiave del "#" e dal PIN.
--               Il server non conosce la chiave del "#", quindi non può risalire al PIN.
-- pin_failures: tentativi sbagliati; al quinto il link si revoca da solo.

alter table public.shared_cards
  add column if not exists max_opens    integer not null default 5 check (max_opens between 1 and 20),
  add column if not exists pin_check    text check (pin_check is null or length(pin_check) between 40 and 64),
  add column if not exists pin_failures integer not null default 0;

-- La vecchia funzione restituiva solo il testo cifrato: la nuova risponde con uno stato.
drop function if exists public.open_shared_card(uuid);

create or replace function public.open_shared_card(p_id uuid, p_pin_check text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.shared_cards%rowtype;
begin
  select * into c from public.shared_cards where id = p_id for update;
  if not found or c.revoked or c.expires_at <= now() then
    return jsonb_build_object('status', 'gone');
  end if;
  if c.opened_count >= c.max_opens then
    return jsonb_build_object('status', 'used');
  end if;
  if c.pin_check is not null then
    if p_pin_check is null then
      return jsonb_build_object('status', 'pin', 'left', 5 - c.pin_failures);
    end if;
    if p_pin_check <> c.pin_check then
      update public.shared_cards
         set pin_failures = pin_failures + 1,
             revoked      = (pin_failures + 1 >= 5),
             ciphertext   = case when pin_failures + 1 >= 5 then '' else ciphertext end
       where id = p_id;
      if c.pin_failures + 1 >= 5 then
        return jsonb_build_object('status', 'gone');
      end if;
      return jsonb_build_object('status', 'pin_wrong', 'left', 4 - c.pin_failures);
    end if;
  end if;
  update public.shared_cards
     set opened_count = opened_count + 1, last_opened_at = now()
   where id = p_id;
  return jsonb_build_object('status', 'ok', 'ciphertext', c.ciphertext, 'left', c.max_opens - c.opened_count - 1);
end $$;
revoke all on function public.open_shared_card(uuid, text) from public;
grant execute on function public.open_shared_card(uuid, text) to anon, authenticated;
