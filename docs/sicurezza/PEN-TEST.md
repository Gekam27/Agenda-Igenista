# Preparazione al test di penetrazione

Obiettivo: superare un test esterno prima della beta (cancello della Fase 1
nel piano). Budget indicativo 3.000-8.000 €. Prima del test chiudiamo da soli
tutto ciò che una lista pubblica (OWASP ASVS 5.0 livello 2) già trova.

## 1. Cosa preparare prima di chiedere preventivi

- [ ] Ambiente di prova separato (secondo progetto Supabase, dominio di prova),
      solo dati finti generati.
- [ ] Account per ogni ruolo: 2 igieniste di organizzazioni diverse,
      1 commercialista, 1 supporto con permesso a tempo.
- [ ] Documento di architettura aggiornato (`docs/ARCHITETTURA.md`,
      `MODELLO-CIFRATURA.md`), elenco edge function e tabelle.
- [ ] Autovalutazione ASVS L2 con lacune chiuse o motivate.
- [ ] Controlli automatici attivi: CodeQL, Dependabot, secret scanning, test RLS.

## 2. Ambito da chiedere alla ditta

1. App web (PWA): autenticazione, sessione, blocco, CSP, XSS, archivio locale.
2. Supabase: RLS di ogni tabella, RPC, storage, edge function, chiavi esposte.
3. Isolamento tra organizzazioni e tra ruoli (commercialista non vede il
   clinico; supporto solo con permesso).
4. Recupero account: ingegneria sociale simulata sul flusso di verifica
   (solo su ambiente di prova, con regole concordate).
5. Link condivisi della scheda: enumerazione, PIN, limite aperture, revoca.
6. Cifratura lato client: revisione del codice (`src/data/crypto/`,
   `src/platform/passkey.ts`, `src/sync/`) da parte di un esperto di crittografia.
7. Collegamento AI locale (`mcp/`): cosa espone sul PC dell'utente.

Fuori ambito: infrastruttura di Supabase stessa, attacchi di negazione del
servizio, attacchi fisici.

## 3. Regole d'ingaggio (da allegare)

- Finestra temporale concordata, solo ambiente di prova.
- Nessun dato reale; nessun test di phishing verso persone reali.
- Contatto di emergenza e stop immediato se emergono dati reali.
- Riservatezza e cancellazione dei dati raccolti a fine test.
- Re-test delle correzioni incluso nel prezzo.

## 4. Criteri per scegliere la ditta

| Criterio | Peso |
| --- | --- |
| Esperienza su app web e Supabase/PostgreSQL, con esempi di report | alto |
| Certificazioni dei tester (OSCP, OSWE, CREST o simili) | medio |
| Revisione crittografica inclusa o in partnership | alto |
| Re-test incluso, report in italiano o inglese con priorità chiare | medio |
| Sede UE, NDA e accordo sul trattamento dati | alto |
| Prezzo | medio |

## 5. Testo della richiesta di preventivo (bozza)

> Oggetto: richiesta di preventivo per penetration test di applicazione web
> sanitaria (PWA + Supabase)
>
> Siamo una startup italiana che sviluppa un gestionale per igienisti dentali
> in libera professione. L'app è una PWA (React/TypeScript) con cifratura dei
> dati clinici lato client e backend Supabase (PostgreSQL, RLS, edge function)
> in UE. Chiediamo un test grey-box su ambiente di prova con dati finti,
> secondo OWASP ASVS livello 2 / WSTG, comprendente: [ambito sezione 2].
> Vi chiediamo: giorni-uomo stimati, prezzo, re-test, esempio di report,
> qualifiche dei tester, disponibilità nei prossimi 2 mesi.

Da mandare a 3 ditte quando la Fase 1 ha le funzioni principali pronte
(organizzazioni, registrazione, recupero).
