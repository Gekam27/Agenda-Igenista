// Supabase Edge Function (Deno): notifica del mattino via Web Push.
//
// La chiama pg_cron ogni 5 minuti (migrations/0006_cron_mattino.sql) con
// l'intestazione x-agenda-cron. Chiede al database chi deve riceverla adesso
// (push_due) e manda a ognuno lo stesso testo generico: nessun dato di
// pazienti esce mai dal telefono (il server non li ha, sono cifrati).
//
// Segreti (Edge Functions › Secrets): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY,
// VAPID_SUBJECT (es. mailto:tuo@indirizzo), CRON_SECRET.
// SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY li mette Supabase da solo.
// "Verify JWT" va spento: l'accesso è protetto da CRON_SECRET.

import webpush from 'npm:web-push@3.6.7'
import { createClient } from 'npm:@supabase/supabase-js@2'

const MESSAGE = JSON.stringify({
  kind: 'morning',
  title: 'Buongiorno',
  body: 'Il giornale di oggi è pronto.',
  url: '/',
})

function sameSecret(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

Deno.serve(async (req) => {
  const secret = Deno.env.get('CRON_SECRET') ?? ''
  if (!secret || !sameSecret(req.headers.get('x-agenda-cron') ?? '', secret)) {
    return new Response('no', { status: 401 })
  }
  webpush.setVapidDetails(
    Deno.env.get('VAPID_SUBJECT') ?? 'mailto:admin@example.invalid',
    Deno.env.get('VAPID_PUBLIC_KEY')!,
    Deno.env.get('VAPID_PRIVATE_KEY')!,
  )
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  })

  const { data, error } = await sb.rpc('push_due')
  if (error) return new Response(error.message, { status: 500 })
  const due = (data ?? []) as { id: string; endpoint: string; p256dh: string; auth: string; local_date: string }[]

  let sent = 0
  let gone = 0
  let failed = 0
  await Promise.all(
    due.map(async (s) => {
      // Si segna PRIMA di mandare: se il database non lo permette non si manda niente,
      // altrimenti la stessa notifica ripartirebbe ogni 5 minuti per 3 ore.
      const { data: marked, error: markError } = await sb
        .from('push_subscriptions').update({ last_sent: s.local_date }).eq('id', s.id)
        // Due giri sovrapposti: la prende solo il primo.
        .or(`last_sent.is.null,last_sent.lt.${s.local_date}`).select('id')
      if (markError) {
        failed++
        console.error('push non segnata', markError.message)
        return
      }
      if (!marked?.length) return
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, MESSAGE, {
          TTL: 3 * 60 * 60,
          urgency: 'normal',
          topic: 'giornale',
        })
        sent++
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode
        if (status === 404 || status === 410) {
          // Il telefono ha revocato il permesso o disinstallato l'app.
          await sb.from('push_subscriptions').delete().eq('id', s.id)
          gone++
        } else {
          failed++
          // Non arrivata: si riprova al prossimo giro.
          const { error: undo } = await sb.from('push_subscriptions').update({ last_sent: null }).eq('id', s.id)
          if (undo) console.error('push da rimandare non segnata', undo.message)
          console.error('push', status ?? '', (e as Error).message)
        }
      }
    }),
  )
  return Response.json({ due: due.length, sent, gone, failed })
})
