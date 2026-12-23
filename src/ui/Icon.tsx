// Icone del design system (griglia 24, tratto 1.75, estremi arrotondati).

const ICONS: Record<string, string> = {
  lavoro: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V4h6v3M3 12q9 3 18 0M12 12v3"/>',
  riepilogo: '<path d="M4 20h16M6 16v-6m6 6V4m6 12V8"/>',
  "oggi": "<path d=\"M4 4.5h12v14.5a1.5 1.5 0 0 0 1.5 1.5H5.5A1.5 1.5 0 0 1 4 19z\"/><path d=\"M16 8.5h3.5V19a1.5 1.5 0 0 1-3 0\"/><path d=\"M7 8h6M7 11.5h6M7 15h4\"/>",
  "agenda": "<rect x=\"3.5\" y=\"5\" width=\"17\" height=\"15.5\" rx=\"2.5\"/><path d=\"M3.5 10h17M8 3v4M16 3v4\"/>",
  "pazienti": "<circle cx=\"12\" cy=\"8\" r=\"3.75\"/><path d=\"M4.5 20.5c.8-3.7 3.7-5.75 7.5-5.75s6.7 2.05 7.5 5.75\"/>",
  "recap": "<path d=\"M19.5 14.6A7.9 7.9 0 1 1 9.4 4.5a6.4 6.4 0 0 0 10.1 10.1z\"/>",
  "studio": "<path d=\"M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z\"/><circle cx=\"12\" cy=\"10\" r=\"2.3\"/>",
  "orologio": "<circle cx=\"12\" cy=\"12\" r=\"8.5\"/><path d=\"M12 7.5V12l3 2\"/>",
  "igiene": "<path d=\"M7.6 3.5c-2.3 0-3.6 1.9-3.6 4.3 0 2 .8 3.5 1.3 5.1.6 2 .8 4.3 1.5 6.5.4 1.3 2 1.5 2.4.1l.9-3.1c.3-1 1.5-1 1.8 0l.9 3.1c.4 1.4 2 1.2 2.4-.1.7-2.2.9-4.5 1.5-6.5.5-1.6 1.3-3.1 1.3-5.1 0-2.4-1.3-4.3-3.6-4.3-1.7 0-2.6 1-4.4 1s-2.7-1-4.4-1z\"/>",
  "parodontale": "<path d=\"M7.6 3.5c-2.3 0-3.6 1.9-3.6 4.3 0 2 .8 3.5 1.3 5.1.6 2 .8 4.3 1.5 6.5.4 1.3 2 1.5 2.4.1l.9-3.1c.3-1 1.5-1 1.8 0l.9 3.1c.4 1.4 2 1.2 2.4-.1.7-2.2.9-4.5 1.5-6.5.5-1.6 1.3-3.1 1.3-5.1 0-2.4-1.3-4.3-3.6-4.3-1.7 0-2.6 1-4.4 1s-2.7-1-4.4-1z\"/><path d=\"M2.5 11c2.4 1.4 4.8 1.4 7.2 0M14.3 11c2.4 1.4 4.8 1.4 7.2 0\"/>",
  "sbiancamento": "<path d=\"M7.6 3.5c-2.3 0-3.6 1.9-3.6 4.3 0 2 .8 3.5 1.3 5.1.6 2 .8 4.3 1.5 6.5.4 1.3 2 1.5 2.4.1l.9-3.1c.3-1 1.5-1 1.8 0l.9 3.1c.4 1.4 2 1.2 2.4-.1.7-2.2.9-4.5 1.5-6.5.5-1.6 1.3-3.1 1.3-5.1 0-2.4-1.3-4.3-3.6-4.3-1.7 0-2.6 1-4.4 1s-2.7-1-4.4-1z\"/><path d=\"M20 1.8v3.4M18.3 3.5h3.4\"/>",
  "sigillature": "<path d=\"M7.6 3.5c-2.3 0-3.6 1.9-3.6 4.3 0 2 .8 3.5 1.3 5.1.6 2 .8 4.3 1.5 6.5.4 1.3 2 1.5 2.4.1l.9-3.1c.3-1 1.5-1 1.8 0l.9 3.1c.4 1.4 2 1.2 2.4-.1.7-2.2.9-4.5 1.5-6.5.5-1.6 1.3-3.1 1.3-5.1 0-2.4-1.3-4.3-3.6-4.3-1.7 0-2.6 1-4.4 1s-2.7-1-4.4-1z\"/><path d=\"M9 8.5h6\"/>",
  "fluoro": "<path d=\"M12 3.5s6 6.4 6 10.5a6 6 0 0 1-12 0c0-4.1 6-10.5 6-10.5z\"/><path d=\"M9.5 14.5a2.5 2.5 0 0 0 2.5 2.5\"/>",
  "prima-visita": "<circle cx=\"10\" cy=\"8\" r=\"3.5\"/><path d=\"M3.5 20c.7-3.4 3.3-5.5 6.5-5.5 1.3 0 2.5.3 3.5.9M18 14v6M15 17h6\"/>",
  "preparare": "<rect x=\"5\" y=\"4.5\" width=\"14\" height=\"16\" rx=\"2\"/><path d=\"M9 4.5V3h6v1.5M8.5 11l1.5 1.5 3-3M8.5 16.5h7\"/>",
  "attenzione": "<path d=\"M10.3 4.9 2.8 18a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3L13.7 4.9a2 2 0 0 0-3.4 0z\"/><path d=\"M12 10v4M12 17.2v.3\"/>",
  "foto": "<path d=\"M4 8.5A1.5 1.5 0 0 1 5.5 7h2.3l1.4-2h5.6l1.4 2h2.3A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z\"/><circle cx=\"12\" cy=\"13\" r=\"3.2\"/>",
  "nota": "<path d=\"M15.5 4.5l4 4L9 19H5v-4z\"/><path d=\"M13.5 6.5l4 4\"/>",
  "condividi": "<path d=\"M12 3.5v11M8 7.5l4-4 4 4\"/><path d=\"M5.5 12v6.5A1.5 1.5 0 0 0 7 20h10a1.5 1.5 0 0 0 1.5-1.5V12\"/>",
  "pdf": "<path d=\"M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10.5a.5.5 0 0 1-.5-.5V4a.5.5 0 0 1 .5-.5z\"/><path d=\"M14 3.5V8h4M9.5 13h5M9.5 16.5h5\"/>",
  "link": "<path d=\"M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1\"/><path d=\"M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1\"/>",
  "fatto": "<path d=\"M5 12.5l4.5 4.5L19 7.5\"/>",
  "chiudi": "<path d=\"M6 6l12 12M18 6 6 18\"/>",
  "meno": "<path d=\"M5 12h14\"/>",
  "aggiungi": "<path d=\"M12 5v14M5 12h14\"/>",
  "cerca": "<circle cx=\"11\" cy=\"11\" r=\"6.5\"/><path d=\"M16 16l4 4\"/>",
  "avanti": "<path d=\"M9 5l7 7-7 7\"/>",
  "indietro": "<path d=\"M15 5l-7 7 7 7\"/>",
  "giu": "<path d=\"M5 9l7 7 7-7\"/>",
  "telefono": "<path d=\"M6.5 3.5h3l1.5 4.5-2 1.3a11 11 0 0 0 5.7 5.7l1.3-2 4.5 1.5v3a2 2 0 0 1-2 2A16 16 0 0 1 4.5 5.5a2 2 0 0 1 2-2z\"/>",
  "notifica": "<path d=\"M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z\"/><path d=\"M10 20.5a2 2 0 0 0 4 0\"/>",
  "impostazioni": "<path d=\"M4 7h10M18 7h2M4 17h4M12 17h8\"/><circle cx=\"16\" cy=\"7\" r=\"2\"/><circle cx=\"10\" cy=\"17\" r=\"2\"/>",
  "non-presentato": "<circle cx=\"10\" cy=\"8\" r=\"3.5\"/><path d=\"M3.5 20c.7-3.4 3.3-5.5 6.5-5.5 1.1 0 2.1.2 3 .6M16 15l4.5 4.5M20.5 15 16 19.5\"/>",
  "annullato": "<circle cx=\"12\" cy=\"12\" r=\"8.5\"/><path d=\"M6 18 18 6\"/>",
  "su": "<path d=\"M12 19V5M6 11l6-6 6 6\"/>",
  "giu-freccia": "<path d=\"M12 5v14M6 13l6 6 6-6\"/>",
  "altro": "<circle cx=\"5.5\" cy=\"12\" r=\"1\"/><circle cx=\"12\" cy=\"12\" r=\"1\"/><circle cx=\"18.5\" cy=\"12\" r=\"1\"/>",
  "sole": "<circle cx=\"12\" cy=\"12\" r=\"4\"/><path d=\"M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4\"/>",
  "info": "<circle cx=\"12\" cy=\"12\" r=\"8.5\"/><path d=\"M12 11v5.5M12 7.8v.2\"/>",
  "lucchetto": "<rect x=\"5.5\" y=\"10.5\" width=\"13\" height=\"10\" rx=\"2\"/><path d=\"M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3\"/>",
  "ascolta": "<path d=\"M4 9.5h3.5L12 5.5v13l-4.5-4H4z\"/><path d=\"M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.7 7.7 0 0 1 0 11\"/>",
  "stop": "<rect x=\"6.5\" y=\"6.5\" width=\"11\" height=\"11\" rx=\"1.5\"/>",
  "mostra": "<path d=\"M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z\"/><circle cx=\"12\" cy=\"12\" r=\"2.75\"/>",
  "nascondi": "<path d=\"M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z\"/><circle cx=\"12\" cy=\"12\" r=\"2.75\"/><path d=\"M4 4l16 16\"/>",
  "elenco": "<path d=\"M9 6.5h11M9 12h11M9 17.5h11\"/><circle cx=\"4.5\" cy=\"6.5\" r=\"1\"/><circle cx=\"4.5\" cy=\"12\" r=\"1\"/><circle cx=\"4.5\" cy=\"17.5\" r=\"1\"/>",
  "cestino": "<path d=\"M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13\"/>"
}

const ALIAS: Record<string, string> = {
  "today": "oggi",
  "patients": "pazienti",
  "settings": "impostazioni",
  "plus": "aggiungi",
  "back": "indietro",
  "next": "avanti",
  "check": "fatto",
  "camera": "foto",
  "search": "cerca",
  "lock": "lucchetto",
  "close": "chiudi",
  "edit": "nota",
  "trash": "cestino",
  "phone": "telefono",
  "bell": "notifica",
  "prepare": "preparare",
  "alert": "attenzione"
}

/** Icona per tipo di seduta, dal nome. */
export function treatmentIcon(name?: string): string {
  const n = (name ?? '').toLowerCase()
  if (n.includes('parodont')) return 'parodontale'
  if (n.includes('sbianc')) return 'sbiancamento'
  if (n.includes('sigill')) return 'sigillature'
  if (n.includes('fluoro')) return 'fluoro'
  if (n.includes('prima')) return 'prima-visita'
  if (n.includes('controll')) return 'orologio'
  return 'igiene'
}

export function Icon({ name, size = 22, label, strokeWidth = 1.75 }: { name: string; size?: number; label?: string; strokeWidth?: number }) {
  const body = ICONS[ALIAS[name] ?? name] ?? ''
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={label ? undefined : true}
      role={label ? 'img' : undefined}
      aria-label={label}
      style={{ flex: 'none' }}
      // Markup statico del design system, nessun dato dell'utente.
      dangerouslySetInnerHTML={{ __html: body }}
    />
  )
}
