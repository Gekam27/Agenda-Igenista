// JWT HS256 firmati con il segreto LOCALE dello stack di prova (mai quello di Supabase). Solo Node.
import { createHmac } from 'node:crypto'

/** Segreto predefinito dello stack locale: pubblico di proposito, vale solo su questo computer. */
export const LOCAL_JWT_SECRET = process.env.POLTRONA_JWT_SECRET ?? 'poltrona-stack-locale-solo-prove-non-usare-altrove-0001'

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')

/** Firma un JWT come quelli di Supabase Auth (claim role, sub, aal, amr, exp). */
export function mintJwt(claims, secret = LOCAL_JWT_SECRET) {
  const now = Math.floor(Date.now() / 1000)
  const body = { iat: now, exp: now + 24 * 3600, iss: 'poltrona-stack-locale', ...claims }
  const head = b64({ alg: 'HS256', typ: 'JWT' })
  const payload = b64(body)
  const sig = createHmac('sha256', secret).update(`${head}.${payload}`).digest('base64url')
  return `${head}.${payload}.${sig}`
}

/** Chiave "anon" pubblica dello stack locale (come VITE_SUPABASE_ANON_KEY). Scadenza lunga, deterministica. */
export function anonKey(secret = LOCAL_JWT_SECRET) {
  return mintJwt({ role: 'anon', iat: 1766400000, exp: 2081760000 }, secret)
}

/** Token di un utente sintetico (aal2 = secondo fattore fatto). */
export function userJwt(user, aal = 'aal2', secret = LOCAL_JWT_SECRET) {
  const now = Math.floor(Date.now() / 1000)
  const amr = [{ method: 'password', timestamp: now }, ...(aal === 'aal2' ? [{ method: 'totp', timestamp: now }] : [])]
  return mintJwt({ sub: user.id, email: user.email, role: 'authenticated', aud: 'authenticated', aal, amr, session_id: `locale-${user.id}` }, secret)
}

/** Verifica e decodifica (per il finto /auth/v1). undefined se la firma non torna o è scaduto. */
export function verifyJwt(token, secret = LOCAL_JWT_SECRET) {
  const [h, p, s] = String(token).split('.')
  if (!h || !p || !s) return undefined
  const sig = createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url')
  if (sig !== s) return undefined
  const claims = JSON.parse(Buffer.from(p, 'base64url').toString())
  if (claims.exp && claims.exp < Date.now() / 1000) return undefined
  return claims
}
