/**
 * Face ID / impronta con le passkey (WebAuthn) e l'estensione PRF.
 *
 * Come funziona: la passkey, dopo Face ID, restituisce 32 byte segreti
 * (PRF) calcolati sul sale che le passiamo. Da quei byte si deriva la chiave
 * che apre la DEK (vedi vault.ts). Niente server: la passkey serve solo a
 * produrre il segreto, non a "fare login" da qualche parte.
 *
 * Supporto: iPhone con iOS 18 o successivo (Safari e app dalla Home), Android
 * con Chrome e Gestore password di Google, Mac con Safari 18 / Chrome.
 * Se il browser non dà la PRF, si resta con la frase segreta.
 */
import { fromB64Url, randomBytes, toB64Url } from '../data/crypto/crypto'
import type { PrfResult } from '../data/crypto/vault'

const RP_NAME = 'Agenda Igienista'

export type PasskeySupport = 'yes' | 'maybe' | 'no'

/**
 * 'yes' se il browser dichiara la PRF, 'maybe' se c'è Face ID/impronta ma il
 * browser non dice nulla sulla PRF (lo scopriamo solo provando), 'no' altrimenti.
 */
export async function passkeySupport(): Promise<PasskeySupport> {
  const PKC = globalThis.PublicKeyCredential as
    | (typeof PublicKeyCredential & { getClientCapabilities?: () => Promise<Record<string, boolean>> })
    | undefined
  if (!PKC || !window.isSecureContext) return 'no'
  try {
    if (!(await PKC.isUserVerifyingPlatformAuthenticatorAvailable())) return 'no'
  } catch {
    return 'no'
  }
  try {
    const caps = await PKC.getClientCapabilities?.()
    if (caps && 'extension:prf' in caps) return caps['extension:prf'] ? 'yes' : 'no'
  } catch {
    /* non importa */
  }
  return 'maybe'
}

export class PasskeyUnsupportedError extends Error {
  constructor() {
    super(
      'Questo telefono o browser non permette di usare Face ID per proteggere i dati. ' +
        'Su iPhone serve iOS 18 o successivo; su Android Chrome aggiornato. Continua con la frase segreta.',
    )
    this.name = 'PasskeyUnsupportedError'
  }
}

/** L'utente ha annullato Face ID o il tempo è scaduto: non è un errore da mostrare in rosso. */
export function isCancel(e: unknown): boolean {
  return e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'AbortError')
}

interface PrfExtOutput {
  enabled?: boolean
  results?: { first?: ArrayBuffer }
}

function prfOf(cred: PublicKeyCredential): PrfExtOutput | undefined {
  return (cred.getClientExtensionResults() as { prf?: PrfExtOutput }).prf
}

function deviceLabel(): string {
  const ua = navigator.userAgent
  if (/iPhone/.test(ua)) return 'iPhone'
  if (/iPad/.test(ua)) return 'iPad'
  if (/Android/.test(ua)) return 'Android'
  if (/Macintosh/.test(ua)) return 'Mac'
  if (/Windows/.test(ua)) return 'Windows'
  return 'questo dispositivo'
}

/**
 * Crea una passkey su questo telefono e ne ricava subito il segreto PRF.
 * Può chiedere Face ID due volte (una per creare, una per leggere il segreto)
 * sui browser che non danno la PRF già alla creazione.
 */
export async function createPasskey(): Promise<PrfResult & { prfSalt: string; label: string }> {
  const prfSalt = randomBytes(32)
  const cred = (await navigator.credentials.create({
    publicKey: {
      rp: { name: RP_NAME },
      user: { id: randomBytes(16), name: 'Agenda Igienista', displayName: 'Agenda Igienista' },
      challenge: randomBytes(32),
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 }, // ES256
        { type: 'public-key', alg: -257 }, // RS256
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        residentKey: 'preferred',
        userVerification: 'required',
      },
      timeout: 120_000,
      attestation: 'none',
      extensions: { prf: { eval: { first: prfSalt } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null
  if (!cred) throw new PasskeyUnsupportedError()
  const credentialId = toB64Url(new Uint8Array(cred.rawId))
  const prf = prfOf(cred)
  if (prf?.enabled === false) throw new PasskeyUnsupportedError()
  const salt = toB64Url(prfSalt)
  const first = prf?.results?.first
  const prfOutput = first ? new Uint8Array(first) : (await getPrf(credentialId, salt)).prfOutput
  return { credentialId, prfOutput, prfSalt: salt, label: deviceLabel() }
}

/** Chiede Face ID / impronta e restituisce il segreto PRF di una delle passkey indicate. */
export async function getPrf(credentialId: string, prfSalt: string): Promise<PrfResult>
export async function getPrf(credentials: { credentialId: string; prfSalt: string }[]): Promise<PrfResult>
export async function getPrf(
  a: string | { credentialId: string; prfSalt: string }[],
  b?: string,
): Promise<PrfResult> {
  const list = typeof a === 'string' ? [{ credentialId: a, prfSalt: b! }] : a
  const evalByCredential: Record<string, { first: Uint8Array<ArrayBuffer> }> = {}
  for (const c of list) evalByCredential[c.credentialId] = { first: fromB64Url(c.prfSalt) }
  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge: randomBytes(32),
      allowCredentials: list.map((c) => ({ type: 'public-key' as const, id: fromB64Url(c.credentialId) })),
      userVerification: 'required',
      timeout: 120_000,
      extensions: { prf: { evalByCredential } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null
  if (!cred) throw new PasskeyUnsupportedError()
  const first = prfOf(cred)?.results?.first
  if (!first) throw new PasskeyUnsupportedError()
  return { credentialId: toB64Url(new Uint8Array(cred.rawId)), prfOutput: new Uint8Array(first) }
}
