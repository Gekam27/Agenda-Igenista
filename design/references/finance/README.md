# Stripe · Importi, azioni e riconciliazione

![Esempio Stripe iOS, dal totale del carrello al foglio di pagamento](stripe-payment-sheet.png)

**Leggi da sinistra a destra.** Nella tavola della documentazione il bordo destro allinea prezzi, subtotale e totale. Un filetto e il peso del testo isolano il totale. Nella seconda vista la stessa cifra ricompare nell’azione finale. La selezione del metodo è marcata dal contorno. In Agenda verificare che importo e studio restino identificabili al momento della conferma. Usare convenzioni italiane per i numeri.

**Segui un importo.** Nel [report di riconciliazione](https://docs.stripe.com/reports/payout-reconciliation) i totali conducono ai movimenti. Il periodo contabile e l’arrivo del denaro in banca possono differire. Nella [ricerca della Dashboard](https://docs.stripe.com/dashboard/search) verifica come data, campo e valore restringono i risultati.

**Prova.** Scomponi un totale di 350,00 € in due righe da 150,00 € e 200,00 €. Controlla che l’apertura del dettaglio mantenga il periodo. Distingui per iscritto «Da incassare» da «Incassato». L’esempio di pagamento serve a studiare la gerarchia e non implica un’integrazione.

**Provenienza.** [Stripe iOS SDK, PaymentSheet Example](https://github.com/stripe/stripe-ios/tree/master/Example/PaymentSheet%20Example) · [PNG originale](https://user-images.githubusercontent.com/89988962/153276097-9b3369a0-e732-45c4-96ec-ff9d48ad0fb6.png) · [Licenza MIT della documentazione](stripe-ios-LICENSE.txt). Copyright Stripe, Inc. Tavola integrale per riferimento, senza estrazione dei marchi o riuso nell’interfaccia.
