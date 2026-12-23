/**
 * In poltrona, Fase 4 — riconosce le richieste della pagina PC (pc.html, /pc sull'indirizzo dedicato, il suo chunk
 * assets/pc-*), che il service worker lascia sempre alla rete. Funzione pura (provata in pcScope.test.ts).
 */
export function isPcRequest(url: string, scope: string): boolean {
  try {
    const x = new URL(url)
    const s = new URL(scope)
    if (x.origin !== s.origin || !x.pathname.startsWith(s.pathname)) return false
    return /^(pc(\.html)?|assets\/pc-[^/]*)$/.test(x.pathname.slice(s.pathname.length))
  } catch {
    return false
  }
}
