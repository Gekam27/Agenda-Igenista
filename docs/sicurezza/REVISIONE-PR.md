# Lista di controllo di sicurezza per ogni PR

Il thread Sicurezza la usa su ogni PR della piattaforma prima del merge. Chi
apre la PR la scorre prima e segnala nella descrizione i punti che tocca.

## Dati e cifratura

- [ ] Nessun dato clinico (classe C1, vedi `MODELLO-CIFRATURA.md`) né nome di
      paziente arriva in chiaro al server, ai log, alle notifiche, agli errori,
      agli URL o alla telemetria.
- [ ] Nuovi campi clinici stanno nel `payload` cifrato, non in colonne.
- [ ] AAD corretta (`tabella:id:versione`); nessun IV riusato; solo
      `crypto.subtle` e `crypto.getRandomValues`.
- [ ] Dati fiscali F1: solo i campi ammessi, CF cifrato in edge function, mai
      restituito da PostgREST.
- [ ] Nessuna chiave (DEK/ODK/UK) esportata, loggata o salvata fuori dagli
      incarti previsti.

## Database e server

- [ ] Ogni nuova tabella: `org_id`, RLS attiva, policy con `is_member(...)` e
      `aal2`, `revoke` da `anon`.
- [ ] Test che un utente di un'altra organizzazione **non** legga né scriva.
- [ ] Funzioni `security definer` con `set search_path = ''` e controllo
      esplicito del chiamante.
- [ ] Permessi scritti per esteso (tabelle anche per `service_role`; `revoke` delle funzioni da `public`,
      `anon` **e** `authenticated`), senza contare su quelli predefiniti di Supabase. Una funzione
      `security definer` nuova va aggiunta all'elenco in `supabase/tests/21_permessi.sql`.
- [ ] Service role key solo nelle edge function, mai nel client né in `.env`
      committato.
- [ ] Edge function: validano l'input (dimensioni, tipi), controllano il JWT,
      scrivono `access_log` per letture fiscali, non loggano CF o payload.
- [ ] Migrazioni SQL idempotenti e numerate; documentate in `supabase/LEGGIMI.md`.

## Client web

- [ ] Nessun `dangerouslySetInnerHTML`, `eval`, `new Function`, script esterni.
- [ ] CSP invariata o più stretta; nuove origini motivate.
- [ ] Link condivisi: chiave solo nel frammento `#`, scadenza e revoca rispettate.
- [ ] Input dell'utente mostrato sempre come testo.

## Accesso e recupero

- [ ] Ogni nuova azione sensibile chiede sessione `aal2`.
- [ ] Cambi a fattori, email, membri, permessi del supporto: avviso via email e
      voce nel registro.
- [ ] Il supporto non ottiene accesso senza permesso a tempo dato dall'utente.

## Dipendenze e rilascio

- [ ] Nuove dipendenze motivate nella PR, versione bloccata nel lockfile,
      manutenute, licenza compatibile.
- [ ] Nessun segreto nel diff (anche in test e fixture).
- [ ] Workflow GitHub: permessi minimi (`permissions:`), azioni di terzi fissate
      a commit SHA.

## Prodotto e legge

- [ ] Nessuna funzione che suggerisca diagnosi o terapie (regola dispositivo
      medico, piano generale).
- [ ] Se tratta un nuovo tipo di dato personale: aggiornare DPIA e registro
      (thread Legale).
