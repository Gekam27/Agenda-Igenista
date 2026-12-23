# Studi, compensi e amministrazione

Logica pura in `src/domain/work.ts`; schermate in `src/pages/Work.tsx`, `Studios.tsx`, `StudioPayEditor.tsx`.
Tutto sta nel payload cifrato: nessuna tabella nuova, nessuna migrazione.

## Cosa c'è

| Funzione | Stato |
| --- | --- |
| Studi (dati, colore, giorni, orario, archivio) e tipi di seduta | completa |
| Compenso per studio: seduta, percentuale, ora, giornata, fisso mensile | completa |
| Maturato del mese, "Da incassare" (12 mesi), pagamenti ricevuti | completa |
| ECM con attestati, scadenze professionali, documenti cifrati, avvisi in Oggi | completa |
| Fatture, Sistema TS, tasse, accesso del commercialista | assente (solo progettata) |
| Abbonamento dell'app (Stripe) | solo lato server (`supabase/functions`), nessuna schermata la usa |
| Scadenze professionali nelle notifiche | assente: si vedono solo aprendo l'app |

## Regole

- **Numeri**: "1.200" è milleduecento (punto e tre cifre = migliaia). Un testo illeggibile blocca il salvataggio con un messaggio, non diventa mai 0.
- **Mesi**: Safari e Firefox sul computer non hanno il selettore del mese; `parseMonth` accetta "11/2026" e "novembre 2026".
- **Cambio di compenso**: `StudioPay.previous` conserva le condizioni di prima con il mese fino a cui valgono (`until`). `withPayHistory`
  le aggiunge quando si salva; chi sceglie "Sempre, anche nei mesi passati" corregge invece tutto il passato e lo storico si cancella. Aggiungere un prezzo mancante al
  listino a percentuale vale sempre anche per il passato.
- **Turno e giornata**: un giorno si paga una volta, anche se ha sedute fatte e altre ancora previste.
- **Fisso mensile**: un mese futuro è previsto, non maturato.
- **Moduli aperti a lungo**: `mergeEdits` applica solo i campi cambiati lì, quindi non cancella ciò che è arrivato da un altro telefono. Nel compenso, modello, importo e listino vanno insieme (`mergeStudio`).
  Se lo stesso campo è cambiato da tutte e due le parti vince quello scritto qui, e con la PR 55 l'altra versione resta come conflitto.
- **File**: al massimo 10 MB, come accetta il cloud; vale anche per gli attestati ECM. Le foto si riducono prima del controllo.
- **Scadenze annuali**: una già segnata oggi non avanza di un altro anno con un secondo tocco.
- **ECM**: il triennio in corso non si salva nelle impostazioni, così il successivo parte da solo.

## Limiti noti

- Un prezzo mancante in un vecchio listino a percentuale non si può più aggiungere dopo essere passati a un altro modello.
- Cancellare per sempre un paziente cancella anche le sue sedute: il maturato dei mesi passati scende.
- Un'app non aggiornata conserva `previous`, ma calcola tutti i mesi con il compenso attuale.
- Lo stesso pagamento segnato su due telefoni offline resta doppio: sono due record diversi.
- "Da incassare" guarda gli ultimi 12 mesi; una seduta passata rimasta "prevista" non si conta.

## Da provare su un dispositivo vero

- iPhone, app installata: aprire un PDF e una foto da Documenti (il download da app installata cambia tra versioni di iOS).
- iPhone: allegare una foto HEIC dalla libreria e una scattata al momento.
- Safari sul Mac: i campi del mese, che lì sono testo libero.
