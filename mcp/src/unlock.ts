/**
 * Pagina di sblocco, solo su questo PC (http://127.0.0.1:<porta>/<gettone>).
 *
 * La frase segreta si scrive qui, nel browser del PC, e NON passa mai dall'AI:
 * l'AI vede solo il link. Il gettone casuale nel link cambia a ogni blocco,
 * il server ascolta solo su 127.0.0.1 e rifiuta richieste con Host/Origin
 * diversi (protezione da DNS rebinding e da altri siti aperti nel browser).
 * Dopo lo sblocco la stessa pagina mostra la legenda codice → nome, che resta sul PC.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { spawn } from 'node:child_process'
import { WrongSecretError } from './backup'
import type { Session } from './session'

const MAX_BODY = 4096

export class UnlockPage {
  private session: Session
  private server: Server | null = null
  private port = 0
  private token = newToken()
  private openBrowser: boolean

  constructor(session: Session, opts: { openBrowser?: boolean } = {}) {
    this.session = session
    this.openBrowser = opts.openBrowser ?? true
    // A ogni blocco il vecchio link smette di valere.
    session.onLock(() => {
      this.token = newToken()
    })
  }

  async url(): Promise<string> {
    if (!this.server) await this.start()
    return `http://127.0.0.1:${this.port}/${this.token}`
  }

  /** Prova ad aprire il link nel browser predefinito (se non ci riesce, l'utente clicca il link). */
  async open(): Promise<string> {
    const u = await this.url()
    if (!this.openBrowser) return u
    try {
      const [cmd, args] =
        process.platform === 'darwin'
          ? ['open', [u]]
          : process.platform === 'win32'
            ? ['rundll32', ['url.dll,FileProtocolHandler', u]]
            : ['xdg-open', [u]]
      const child = spawn(cmd, args as string[], { stdio: 'ignore', detached: true })
      child.on('error', () => {})
      child.unref()
    } catch {
      /* nessun browser: resta il link */
    }
    return u
  }

  async close(): Promise<void> {
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()))
    this.server = null
  }

  private start(): Promise<void> {
    return new Promise((resolve, reject) => {
      const srv = createServer((req, res) => {
        this.handle(req, res).catch(() => send(res, 500, page('Errore', '<p>Errore imprevisto.</p>')))
      })
      srv.on('error', reject)
      srv.listen(0, '127.0.0.1', () => {
        this.port = (srv.address() as AddressInfo).port
        this.server = srv
        srv.unref()
        resolve()
      })
    })
  }

  private validToken(candidate: string): boolean {
    const a = Buffer.from(candidate)
    const b = Buffer.from(this.token)
    return a.length === b.length && timingSafeEqual(a, b)
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const origin = `http://127.0.0.1:${this.port}`
    if (req.headers.host !== `127.0.0.1:${this.port}`) return send(res, 421, page('Non permesso', ''))
    const [, tok, action = ''] = (req.url ?? '/').split('?')[0].split('/')
    if (!tok || !this.validToken(tok)) {
      return send(res, 404, page('Link scaduto', '<p>Questo link non vale più. Chiedi di nuovo alla tua AI di aprire l’agenda.</p>'))
    }
    const base = `/${this.token}`

    if (req.method === 'POST') {
      if (req.headers.origin && req.headers.origin !== origin) return send(res, 403, page('Non permesso', ''))
      const body = await readBody(req)
      if (body === null) return send(res, 413, page('Troppo lungo', ''))
      const form = new URLSearchParams(body)
      if (action === 'blocca') {
        this.session.lock()
        return send(res, 200, page('Agenda chiusa', '<p>Fatto: l’agenda è di nuovo chiusa. Puoi chiudere questa pagina.</p>'))
      }
      if (action === 'scollega') {
        await this.session.unlinkCloud()
        return send(res, 200, page('PC scollegato', '<p>Fatto: questo PC non è più collegato al cloud. Puoi chiudere questa pagina.</p>'))
      }
      if (action === 'sblocca') {
        const secret = form.get('segreto') ?? ''
        const kind = form.get('tipo') === 'chiave' ? 'chiave' : 'frase'
        const login = form.has('email')
          ? { email: form.get('email') ?? '', password: form.get('password') ?? '', totp: form.get('codice') ?? '' }
          : undefined
        try {
          await this.session.unlock(kind === 'chiave' ? { recoveryKey: secret } : { passphrase: secret }, login)
        } catch (e) {
          const msg = e instanceof WrongSecretError ? e.message : e instanceof Error ? e.message : 'Errore.'
          return send(res, 200, await this.formPage(base, msg))
        }
        // PRG: dopo lo sblocco si torna alla pagina (con il nuovo stato), senza ripostare il segreto.
        res.writeHead(303, { Location: base, ...SECURITY_HEADERS })
        return res.end()
      }
      return send(res, 404, page('Non trovato', ''))
    }

    if (req.method !== 'GET') return send(res, 405, page('Non permesso', ''))
    if (!this.session.unlocked) return send(res, 200, await this.formPage(base))
    return send(res, 200, page('Agenda collegata', unlocked(base, this.session)))
  }

  private async formPage(base: string, error?: string): Promise<string> {
    const needLink = this.session.mode === 'cloud' && !(await this.session.cloudLinked())
    return page(needLink ? 'Collega questo PC' : 'Sblocca l’agenda', form_(base, this.session.mode, needLink, error))
  }
}

function newToken() {
  return randomBytes(24).toString('base64url')
}

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) {
        resolve(null)
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', () => resolve(null))
  })
}

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'Cache-Control': 'no-store',
  // same-origin e non no-referrer: con no-referrer il browser manda "Origin: null" nei POST.
  'Referrer-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
}

function send(res: ServerResponse, status: number, html: string) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', ...SECURITY_HEADERS })
  res.end(html)
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

function form_(base: string, mode: 'cloud' | 'backup', needLink: boolean, error?: string): string {
  const intro = needLink
    ? '<p>Collega questo PC all’agenda sincronizzata: <b>una volta sola</b>. Usa lo stesso account del cloud che usi sul telefono. Tutto resta su questo PC: la tua AI non vede né password né frase segreta.</p>'
    : mode === 'cloud'
      ? '<p>Scrivi la <b>frase segreta</b> dell’Agenda Igienista per aprire l’agenda sincronizzata. Resta su questo PC: la tua AI non la vede.</p>'
      : '<p>Scrivi la <b>frase segreta</b> dell’Agenda Igienista per aprire l’ultimo backup. Resta su questo PC: la tua AI non la vede.</p>'
  const login = needLink
    ? `
    <label for="email">Email del cloud</label>
    <input id="email" name="email" type="email" autocomplete="username" required autofocus>
    <label for="password">Password del cloud</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required>
    <label for="codice">Codice a 6 cifre (app di autenticazione)</label>
    <input id="codice" name="codice" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" required>`
    : ''
  return `
  ${intro}
  ${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
  <form method="post" action="${base}/sblocca">${login}
    <label for="segreto">Frase segreta</label>
    <input id="segreto" name="segreto" type="password" autocomplete="off" required${needLink ? '' : ' autofocus'}>
    <details><summary>Ho solo la chiave di recupero</summary>
      <label><input type="radio" name="tipo" value="frase" checked> Frase segreta</label>
      <label><input type="radio" name="tipo" value="chiave"> Chiave di recupero (32 caratteri)</label>
    </details>
    <button type="submit">${needLink ? 'Collega' : 'Sblocca'}</button>
  </form>`
}

function unlocked(base: string, session: Session): string {
  const info = session.backupInfo()
  const legend = session.legend()
  const rows = legend
    .map((r) => `<tr><td><code>${esc(r.code)}</code></td><td>${esc(r.name)}</td><td>${esc(r.birthDate ?? '')}</td></tr>`)
    .join('')
  return `
  <p class="ok">Agenda aperta. Torna sulla tua AI e chiedi quello che ti serve.</p>
  <p class="muted">${
    session.mode === 'cloud' ? 'Agenda sincronizzata' : `Backup del ${esc(info?.exportedAt.slice(0, 10) ?? '?')}`
  } · si richiude da solo dopo ${session.config.idleMinutes} minuti senza domande${
    session.config.rememberedPassphrase ? ' (e si riapre da sola: la frase segreta è ricordata nelle impostazioni dell’estensione)' : ''
  }.</p>
  <form method="post" action="${base}/blocca"><button type="submit" class="secondary">Chiudi adesso</button></form>
  ${
    session.mode === 'cloud'
      ? `<form method="post" action="${base}/scollega"><button type="submit" class="secondary">Scollega questo PC dal cloud</button></form>`
      : ''
  }
  <h2>Legenda dei codici</h2>
  <p class="muted">L’AI vede solo questi codici, non i nomi. Questa tabella resta su questo PC.</p>
  <table><thead><tr><th>Codice</th><th>Paziente</th><th>Nascita</th></tr></thead><tbody>${rows}</tbody></table>`
}

function page(title: string, body: string): string {
  return `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} · Agenda Igienista</title>
<style>
:root{--paper:#F5F3EE;--surface:#fff;--line:#DFDBD2;--ink:#1B1F27;--ink-2:#4B5059;--accent:#1757AC;--good:#006C10;--good-soft:#E2F3E4;--critical:#B42324;--critical-soft:#FCE7E6}
@media (prefers-color-scheme:dark){:root{--paper:#14171C;--surface:#1D2128;--line:#343A44;--ink:#F1EFEA;--ink-2:#B9BEC6;--accent:#7FB3F0;--good:#7DD38A;--good-soft:#1C3323;--critical:#F28B82;--critical-soft:#3A1F1F}}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:560px;margin:48px auto;padding:28px;background:var(--surface);border:1px solid var(--line);border-radius:16px}
h1{font:600 26px/1.2 Georgia,serif;margin:0 0 12px}h2{font:600 19px Georgia,serif;margin:28px 0 4px}
label{display:block;margin:14px 0 6px;font-weight:600}details label{font-weight:400;margin:6px 0}
input[type=password],input[type=email],input[inputmode=numeric]{width:100%;padding:12px;font-size:17px;border:1px solid var(--line);border-radius:10px;background:var(--paper);color:var(--ink)}
button{margin-top:18px;padding:12px 20px;font-size:16px;font-weight:600;border:0;border-radius:10px;background:var(--accent);color:#fff;cursor:pointer}
button.secondary{background:transparent;color:var(--accent);border:1px solid var(--line);margin-top:4px}
details{margin-top:12px;color:var(--ink-2)}.muted{color:var(--ink-2);font-size:14px}
.err{background:var(--critical-soft);color:var(--critical);padding:10px 12px;border-radius:10px}
.ok{background:var(--good-soft);color:var(--good);padding:10px 12px;border-radius:10px;font-weight:600}
table{width:100%;border-collapse:collapse;font-size:15px}td,th{text-align:left;padding:6px 4px;border-bottom:1px solid var(--line)}
</style></head><body><main><h1>${esc(title)}</h1>${body}</main></body></html>`
}
