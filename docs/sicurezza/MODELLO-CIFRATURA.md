# Modello di cifratura misto (approvato)

Stato: **APPROVATO da Mario il 2026-12-19** (opzione B, misto). Si può costruire;
ogni PR passa dalla revisione del thread Sicurezza. Spiegazione semplice e confronto delle
alternative: documento "Sicurezza della versione pubblica"
(https://claude.ai/artifact/Wd4GKVk6quSqShSzrQwzDE).

Data: 2026-12-19. Autore: thread Sicurezza.

## 1. Obiettivo

Passare da "tutto a conoscenza zero, un utente" a una piattaforma multi-utente
che:

- tiene a conoscenza zero tutto il clinico e l'identità dei pazienti;
- permette al server di inviare al Sistema TS e di mostrare il fiscale al
  commercialista;
- recupera sempre account e fiscale, e il clinico con fattori in mano all'utente;
- è pronta per gli studi (più membri) senza riscrivere il database.

Fatti normativi che semplificano (verificati 2026-12-19):

- Fatture per prestazioni sanitarie a persone fisiche: **divieto di SdI
  permanente** (D.Lgs. 81/2025 art. 2 c. 1, modifica art. 10-bis DL 119/2018).
  La fattura al paziente può nascere sul telefono (PDF cifrato nella cassaforte
  clinica). Lo SdI serve solo per le fatture B2B agli studi, senza dati di
  pazienti.
- Invio al Sistema TS: **una scadenza annuale** dal 2025 (D.Lgs. 81/2025), invii
  anticipati sempre possibili.

## 2. Classi di dati

| Classe | Esempi | Cifratura | Chiave | Leggibile dal server |
| --- | --- | --- | --- | --- |
| C1 Clinica | note, perio, foto, anamnesi, consensi, aiNotes, nome/telefono/data di nascita paziente, appuntamenti, condivisioni, PDF fattura paziente | AES-256-GCM sul client (come oggi) | ODK (chiave dell'organizzazione) | No |
| F1 Fiscale-paziente minima | CF paziente, data pagamento, importo, n. documento, tipo spesa TS, flag pagamento tracciabile, flag opposizione | AES-256-GCM lato server, envelope | FDK per organizzazione, incartata da KEK in KMS UE | Sì, solo in edge function, con audit |
| F2 Fiscale-igienista | fatture B2B agli studi (SdI), incassi, F24, scadenze, studi e compensi | cifratura a riposo del provider | gestita da Supabase | Sì (RLS) |
| A Account | email, piano, dispositivi, log sicurezza, chiavi pubbliche | cifratura a riposo del provider | Supabase | Sì (RLS) |

Regole:

1. F1 non contiene nome, cognome, trattamento, note. Il legame
   `fiscal_entry.id` ↔ paziente sta solo dentro il payload C1 del paziente/della
   visita (campo `fiscalEntryIds`).
2. Con opposizione del paziente all'invio TS, il CF **non** viene caricato:
   la riga F1 ha `cf_ct = null`, `opposizione = true`.
3. Il CF in F1 ha anche un indice cieco `cf_bidx = HMAC-SHA256(K_bidx_org, CF
   normalizzato)` per trovare duplicati senza decifrare. `K_bidx_org` è derivata
   dalla FDK (HKDF, info `bidx v1`).
4. Importi e date in F1 sono in chiaro (servono a totali e scadenze, non
   identificano il paziente da soli). Solo `cf_ct` è cifrato a livello di colonna.

## 3. Gerarchia delle chiavi

```
Fattori dell'utente (sul client)
  frase segreta ──Argon2id──► KEK_pass ─┐
  chiave di recupero ──HKDF──► KEK_rec ─┤
  passkey PRF ──HKDF──► KEK_prf ────────┼──► incartano UK (chiave personale, AES-256)
  altro dispositivo (ECDH) ─────────────┘
UK ──► decifra la chiave privata del membro (X25519 o P-256), IK_priv
IK_pub (server, in chiaro) ◄── usata per consegnare l'ODK a un nuovo membro
ODK_v (per organizzazione, versionata) incartata per ogni membro con ECDH(IK_pub)
ODK_v ──► payload C1 (AAD = "org:<org_id>:<tbl>:<id>:v2")

Server
KMS UE (KEK fiscale, non esportabile) ──► incarta FDK_org ──► cf_ct (AAD = "f1:<org_id>:<entry_id>")
```

- **Migrazione da oggi**: la DEK attuale diventa `ODK_1` dell'organizzazione
  personale; il `VaultRecord` attuale (frase/recupero/passkey) diventa
  l'incarto della UK. Nessuna ri-cifratura dei dati: si aggiunge solo il livello
  UK/IK e la nuova AAD per i record scritti da quel momento (lettura accetta
  `v1` e `v2`, scrittura solo `v2`).
- **Uscita di un membro**: nuova `ODK_{v+1}` consegnata ai rimasti; i dati nuovi
  usano v+1; ri-cifratura dei vecchi in background, facoltativa (chi è uscito
  può aver copiato i dati che vedeva: limite inevitabile, va scritto).
- **WebCrypto**: X25519 dove disponibile (Safari 17+, Chrome 133+, Firefox 130+),
  altrimenti ECDH P-256. HKDF-SHA256 per derivare le chiavi di incarto.
- **FDK**: una per organizzazione, generata in edge function, salvata solo
  incartata (`fiscal_keys.wrapped_fdk`). Decifratura con chiamata al KMS a ogni
  avvio della funzione, cache in memoria max 5 minuti. Il KMS registra ogni uso.
  Rotazione annuale della KEK nel KMS (gli incarti si aggiornano senza toccare i
  dati).

## 4. Schema database (schizzo)

```sql
organizations(id, name, kind 'personal'|'studio', created_at)
memberships(org_id, user_id, role 'owner'|'clinician'|'accountant'|'support_grant',
            expires_at, created_at)           -- support_grant/accountant: niente C1
member_keys(user_id, ik_pub, uk_wrapped jsonb)    -- uk_wrapped = VaultRecord di oggi
org_keys(org_id, version, member_id, wrapped_odk) -- un incarto per membro clinico
records(org_id, tbl, id, updated_at, deleted, payload, rev, key_version)  -- C1
fiscal_keys(org_id, wrapped_fdk, kms_key_id, created_at)
fiscal_entries(org_id, id, doc_number, paid_on, amount_cents, tipo_spesa,
               traceable, opposizione, cf_ct, cf_bidx, ts_status, ts_sent_at)
access_log(org_id, actor_id, actor_role, action, target, at, ip_hash)  -- solo insert
```

RLS:

- `is_member(org_id, roles[])` = funzione `security definer` stabile; tutte le
  policy chiedono anche `aal = 'aal2'`.
- `records`, `org_keys`: solo ruoli `owner`, `clinician`.
- `fiscal_entries`: `select/insert/update` per `owner`; `accountant` e
  `support_grant` **nessun accesso diretto**: leggono solo tramite edge function
  che decifra, filtra e scrive `access_log`. `cf_ct` non è mai restituito da
  PostgREST (revoke della colonna o vista senza la colonna).
- `access_log`: insert solo da funzioni; select per `owner` della sua org.
- Test RLS automatici (pgTAP o script con due utenti) in CI per ogni tabella.

## 5. Funzioni del server (edge functions)

| Funzione | Chi la chiama | Cosa fa | Log |
| --- | --- | --- | --- |
| `fiscal-write` | owner | cifra CF, calcola bidx, salva riga F1 | sì |
| `fiscal-read` | owner, accountant | decifra CF delle righe richieste | sì, per riga |
| `ts-send` | owner (o pianificata con consenso) | costruisce il tracciato TS, invia al fornitore, salva esito | sì |
| `support-grant` | owner | crea membership a tempo (max 72 h) per il supporto | sì |
| `recovery-*` | supporto con verifica | reset fattori di login dopo attesa di 7 giorni | sì + email |

Il service role key esiste solo nelle funzioni. Nessun CF nei log delle
funzioni (redazione obbligatoria, test).

## 6. Recupero

Login (A, F2, F1): email + passkey (primario) o TOTP. Fattori persi →
verifica d'identità (documento + videochiamata; in futuro SPID/CIE) →
attesa di 7 giorni con avviso via email e su ogni dispositivo, annullabile →
reset dei fattori di login. Il clinico non cambia: resta chiuso.

Clinico (C1), in ordine di comodità:

1. **Collegamento dispositivo**: il nuovo telefono genera una coppia effimera e
   mostra QR (chiave pubblica + codice di 6 cifre); il vecchio telefono,
   sbloccato, conferma il codice e invia la UK incartata con ECDH. Il server fa
   solo da corriere (messaggio cifrato, scade in 10 minuti).
2. **Passkey PRF**: già in `src/platform/passkey.ts`. Con passkey sincronizzate
   (portachiavi iCloud/Google) copre anche il telefono perso.
3. **Chiave di recupero**: già in `vault.ts` (20 byte, HKDF). Obbligatoria alla
   registrazione con verifica (riscrivere 2 gruppi). Promemoria ogni 90 giorni.
4. **Backup `.agenda` cifrato**: già presente.

Non previsto: deposito della chiave clinica presso di noi (rompe la conoscenza
zero). Da riconsiderare solo come scelta esplicita dell'utente, in futuro, con
chiave divisa (es. 2 su 3 con un contatto fidato).

## 7. Altre decisioni collegate

- Blocco all'apertura: oggi spento di default (decisione di Mario per uso
  personale). Per il prodotto pubblico proporre acceso con Face ID durante
  l'inserimento guidato, spegnibile.
- Passkey Supabase: beta (2026-05-28), RP ID = dominio nudo → serve il dominio
  dedicato. Da verificare che la sessione da passkey soddisfi `aal2`; se no,
  TOTP resta il secondo fattore o si adatta la policy.
- Notifiche push: restano senza nomi.
- "Esporta per la tua AI" e collegamento MCP: azione esplicita, mai automatica,
  nessun dato C1 al server.
- Catena di rilascio: ramo `main` protetto, revisione obbligatoria, deploy solo
  da Actions, dipendenze bloccate (`npm ci`), Dependabot, CodeQL, secret
  scanning, CSP senza `unsafe-inline`, SRI, Trusted Types dove possibile.

## 8. Stima

Circa 3-5 settimane di sviluppo in più rispetto al modello C (tutto
leggibile): livello UK/IK e organizzazioni (1-2), cassaforte fiscale e funzioni
(1), collegamento dispositivo (0,5-1), test RLS e revisione (0,5-1).
