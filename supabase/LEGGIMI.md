# Cloud per la sincronizzazione (Supabase, UE)

Il cloud conserva solo dati **già cifrati sul telefono**. Il server vede: account,
nome della tabella, id, data di modifica, se un record è cancellato. Non vede nomi,
note, date degli appuntamenti né foto leggibili.

## Da fare una volta (Mario)

1. Su <https://supabase.com> crea un progetto, regione **Central EU (Frankfurt)**.
   Piano gratuito va bene per iniziare (attenzione: i progetti gratuiti si mettono in
   pausa dopo una settimana senza uso; per l'uso reale conviene il piano Pro, che ha
   anche i backup giornalieri).
2. **SQL Editor** › incolla ed esegui `migrations/0001_sync_cifrata.sql`, poi `migrations/0002_condivisione_gdpr.sql`.
3. **Authentication › Sign In / Providers › Email**: lascia attivo. Se tieni la conferma
   email, in **Authentication › URL Configuration** metti come Site URL l'indirizzo
   dell'app (es. `https://gekam27.github.io/Agenda-Igienista/`).
4. **Authentication › Multi-Factor**: TOTP attivo (lo è di default).
5. **Project Settings › API**: copia `Project URL` e la chiave `anon` / publishable.
6. **Legale**: accetta il DPA di Supabase (Project/Organization settings › Legal).

## Collegare l'app

Le due voci vanno in `.env.production` nella radice del repo (sono pubbliche: la
protezione sono le regole RLS e la cifratura lato client):

```
VITE_SUPABASE_URL=https://<progetto>.supabase.co
VITE_SUPABASE_ANON_KEY=<chiave anon>
```

La build aggiunge da sola l'indirizzo alla Content-Security-Policy (`connect-src`).
Senza queste voci l'app funziona come prima, solo sul telefono.

## Come funziona

- Primo telefono: Impostazioni › Più telefoni › Attiva. Crea l'account, attiva il
  codice a 6 cifre (app di autenticazione), poi carica cassaforte e dati.
- Secondo telefono: al primo avvio «Uso già l'app su un altro telefono», accesso con
  email + codice, poi la **frase segreta** dell'altro telefono. Scarica tutto.
- Conflitti: vince la modifica più recente (anche lato server, con un trigger).
  Le cancellazioni viaggiano come «lapidi».
- Cambio della frase segreta su un telefono: arriva anche sugli altri.
- Le regole RLS chiedono proprietario = utente **e** secondo fattore (`aal2`).
