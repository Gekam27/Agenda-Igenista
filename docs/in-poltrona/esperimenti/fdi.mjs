// Prototipo: normalizzazione numeri dentali FDI da testo dettato (solo dati sintetici).
const UNITA = { uno:1, due:2, tre:3, quattro:4, cinque:5, sei:6, sette:7, otto:8 }
const DECINE = { dieci:10, undici:11, dodici:12, tredici:13, quattordici:14, quindici:15, sedici:16, diciassette:17, diciotto:18 }
const DEC = { venti:2, trenta:3, quaranta:4, cinquanta:5, sessanta:6, settanta:7, ottanta:8 }
const valid = (n) => { const q = Math.floor(n/10), d = n%10; return ((q>=1&&q<=4&&d>=1&&d<=8) || (q>=5&&q<=8&&d>=1&&d<=5)) }
function compound(w) {
  if (DECINE[w]) return DECINE[w]
  for (const [p, q] of Object.entries(DEC)) {
    if (w.startsWith(p) || w.startsWith(p.slice(0,-1))) {
      const rest = w.startsWith(p) ? w.slice(p.length) : w.slice(p.length-1) // ventuno, trentotto
      if (UNITA[rest]) return q*10 + UNITA[rest]
    }
  }
}
export function normalizeTeeth(text) {
  let t = ' ' + text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '') + ' '
  // "dente uno sei", "elemento tre sei" -> cifra cifra (solo dopo una parola chiave, per non toccare "uno" generico)
  t = t.replace(/\b(dente|denti|elemento|elementi|il|sul|al|e)\s+(uno|due|tre|quattro|cinque|sei|sette|otto)\s+(uno|due|tre|quattro|cinque|sei|sette|otto)\b/g,
    (m, k, a, b) => { const n = UNITA[a]*10+UNITA[b]; return valid(n) ? `${k} ${n}` : m })
  t = t.replace(/\b([a-z]+)\b/g, (m) => { const n = compound(m); return n && valid(n) ? String(n) : m })
  t = t.replace(/\b(primo|secondo|terzo|quarto)\s+quadrante\b/g, (m, o) => `Q${{primo:1,secondo:2,terzo:3,quarto:4}[o]}`)
  t = t.replace(/\bquadrante\s+(uno|due|tre|quattro|1|2|3|4)\b/g, (m, q) => `Q${UNITA[q] ?? q}`)
  return t.trim()
}
const cases = [
  ['tasca di sei millimetri sul trentasei', 'tasca di sei millimetri sul 36'],
  ['dente uno sei con sanguinamento', 'dente 16 con sanguinamento'],
  ['elemento quattro sette mobilità grado uno', 'elemento 47 mobilità grado uno'],
  ['tartaro linguale da trentuno a quarantuno', 'tartaro linguale da 31 a 41'],
  ['recessione sul ventitré', 'recessione sul 23'], ['sondaggio 6 5 6 sul 16', 'sondaggio 6 5 6 sul 16'],
  ['terzo quadrante sondaggio', 'Q3 sondaggio'],
  ['quadrante due ok', 'Q2 ok'],
  ['diciannove anni', 'diciannove anni'],        // 19 non valido FDI: invariato
  ['trentanove', 'trentanove'],                  // 39 non valido
  ['sei mesi richiamo', 'sei mesi richiamo'],    // non toccare quantità
  ['sessantacinque deciduo', '65 deciduo'],
]
let ok = 0
for (const [i, exp] of cases) { const got = normalizeTeeth(i); const pass = got === exp; ok += pass; console.log(pass ? 'OK  ' : 'FAIL', JSON.stringify(i), '->', JSON.stringify(got)) }
console.log(`${ok}/${cases.length}`)
