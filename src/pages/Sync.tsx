import { PasswordInput } from '../ui/PasswordInput'
import { useEffect, useState, type FormEvent } from 'react'
import { store } from '../data'
import {
  cloudConfigured,
  currentSession,
  enrollTotp,
  signIn,
  signOut,
  signUp,
  supabaseRemote,
  verifyTotp,
  type AuthStep,
} from '../sync/cloud'
import { dropUnlinkedSession, leaveAccount } from '../sync/leave'
import { NoCloudDataError } from '../sync/engine'
import { onSyncStatus, resolveRestore, syncEngine, syncNow, syncStatus, type SyncStatus } from '../sync'
import { Sheet, useToast } from '../ui/Feedback'
import { useAsyncAction } from '../ui/hooks'

/**
 * Accesso al cloud: email e password, poi SEMPRE il secondo fattore
 * (codice a 6 cifre da un'app di autenticazione). Chiama onDone con l'email
 * quando la sessione è al livello aal2.
 */
export function CloudLogin({ onDone, allowSignUp = true }: { onDone: (email: string) => Promise<void> | void; allowSignUp?: boolean }) {
  const [mode, setMode] = useState<'in' | 'up'>('in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [step, setStep] = useState<AuthStep | 'form'>('form')
  const [enroll, setEnroll] = useState<{ factorId: string; qr: string; secret: string }>()
  const [code, setCode] = useState('')

  const after = async (s: AuthStep) => {
    if (s === 'enroll') setEnroll(await enrollTotp())
    if (s === 'ok') await onDone(email)
    setStep(s)
  }
  const login = useAsyncAction(async () => after(mode === 'up' ? await signUp(email.trim(), password) : await signIn(email.trim(), password)))
  const verify = useAsyncAction(async () => {
    await verifyTotp(code, step === 'enroll' ? enroll?.factorId : undefined)
    try {
      await onDone(email)
    } catch (e) {
      if (await currentSession()) throw e
      // Accesso rifiutato (account sbagliato): si ricomincia da email e password.
      setStep('form')
      setCode('')
      login.setError(e instanceof Error ? e.message : String(e))
      return
    }
    setStep('ok')
  })

  if (step === 'confirm-email')
    return (
      <div className="stack">
        <p className="soft">Ti abbiamo mandato un'email: apri il link per confermare l'indirizzo, poi torna qui e accedi.</p>
        <button className="btn btn-primary" onClick={() => { setMode('in'); setStep('form') }}>Ho confermato, accedi</button>
      </div>
    )

  if (step === 'enroll' || step === 'challenge')
    return (
      <form className="stack" onSubmit={(e: FormEvent) => { e.preventDefault(); verify.run() }}>
        {step === 'enroll' && enroll ? (
          <>
            <p className="soft">
              Per proteggere l'account serve un secondo controllo. Inquadra il codice con un'app di autenticazione
              (Password di iPhone, Google Authenticator, Authy…) e scrivi il codice a 6 cifre che compare.
            </p>
            <img src={enroll.qr} alt="Codice QR per l'app di autenticazione" width={200} height={200} style={{ alignSelf: 'center', background: '#fff', borderRadius: 8 }} />
            <p className="muted small" style={{ wordBreak: 'break-all' }}>Oppure inserisci a mano: <span className="strong">{enroll.secret}</span></p>
          </>
        ) : (
          <p className="soft">Scrivi il codice a 6 cifre dell'app di autenticazione.</p>
        )}
        <label className="field">
          <span>Codice</span>
          <input className="input" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" value={code} onChange={(e) => setCode(e.target.value)} autoFocus required />
        </label>
        {verify.error && <p role="alert" className="error-text">{verify.error}</p>}
        <button className="btn btn-primary" disabled={verify.busy}>{verify.busy ? 'Controllo…' : 'Conferma'}</button>
      </form>
    )

  if (step === 'ok') return <p className="soft" aria-busy="true">Collegamento in corso…</p>

  return (
    <form className="stack" onSubmit={(e: FormEvent) => { e.preventDefault(); login.run() }}>
      <label className="field">
        <span>Email</span>
        <input className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
      </label>
      <label className="field">
        <span>Password del cloud{mode === 'up' ? ' (almeno 12 caratteri, diversa dalla frase segreta)' : ''}</span>
        <PasswordInput className="input" autoComplete={mode === 'up' ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} required />
      </label>
      {login.error && <p role="alert" className="error-text">{login.error}</p>}
      <button className="btn btn-primary" disabled={login.busy}>{login.busy ? 'Un momento…' : mode === 'up' ? 'Crea account' : 'Accedi'}</button>
      {allowSignUp && (
        <button type="button" className="btn btn-ghost" onClick={() => setMode(mode === 'in' ? 'up' : 'in')}>
          {mode === 'in' ? 'Non ho ancora un account' : 'Ho già un account'}
        </button>
      )}
    </form>
  )
}

function useSyncStatus(): SyncStatus {
  const [s, setS] = useState(syncStatus())
  useEffect(() => {
    const off = onSyncStatus(setS)
    void syncNow()
    return off
  }, [])
  return s
}

const LABEL: Record<SyncStatus['state'], string> = {
  off: 'Non attiva',
  idle: 'Attiva',
  syncing: 'Sincronizzo…',
  offline: 'Senza rete: riprovo quando torna',
  'needs-login': "Serve un nuovo accesso",
  'restore-pending': 'In pausa dopo il ripristino di un backup',
  error: 'Errore',
}

/** Dopo un ripristino con la sync attiva: il backup sostituisce il cloud, o si riscarica dal cloud. */
export function RestoreChoice({ onDone }: { onDone?: () => void }) {
  const toast = useToast()
  const act = useAsyncAction(async (choice: 'backup' | 'cloud') => {
    if (choice === 'backup' && !confirm('I dati del backup sostituiranno quelli nel cloud e sugli altri dispositivi collegati. Continuare?')) return
    const out = await resolveRestore(choice)
    toast(choice === 'backup' ? 'Il backup ora è anche nel cloud' : 'Dati riscaricati dal cloud')
    if (out === 'locked') location.hash = '#/'
    onDone?.()
  })
  return (
    <div className="callout callout-danger">
      <p className="callout-title">Sincronizzazione in pausa</p>
      <p className="small">
        Hai ripristinato un backup mentre la sincronizzazione era attiva. Scegli quale versione tenere: altrimenti i dati di
        questo dispositivo e quelli del cloud si mescolerebbero.
      </p>
      {act.error && <p role="alert" className="error-text">{act.error}</p>}
      <button className="btn btn-primary" disabled={act.busy} onClick={() => act.run('backup')}>
        Tieni il backup (sostituisce il cloud)
      </button>
      <button className="btn" disabled={act.busy} onClick={() => act.run('cloud')}>
        Annulla il ripristino: riscarica dal cloud
      </button>
    </div>
  )
}

/** Sezione delle impostazioni. */
export function SyncSection() {
  const st = useSyncStatus()
  const toast = useToast()
  const [sheet, setSheet] = useState<'link' | 'relogin'>()
  const unlink = useAsyncAction(async () => {
    await leaveAccount()
    await syncNow()
    toast('Dispositivo scollegato dal cloud')
  })

  if (!cloudConfigured())
    return (
      <section className="box" id="sincronizzazione">
        <p className="eyebrow">Telefono, iPad e computer</p>
        <p className="soft small">La sincronizzazione cifrata tra telefono, iPad e computer non è ancora attiva in questa versione.</p>
      </section>
    )

  const on = st.state !== 'off'
  const last = st.meta?.lastSyncAt ? new Date(st.meta.lastSyncAt) : undefined
  return (
    <section className="box" id="sincronizzazione">
      <p className="eyebrow">Telefono, iPad e computer</p>
      <p className="soft small">
        Tieni l'agenda uguale su telefono, iPad e computer: quello che scrivi su uno compare sugli altri in pochi secondi. I dati partono già cifrati: il server (in Europa) conserva solo
        testo illeggibile. Per aprirli su un altro dispositivo servono la stessa frase segreta e l'accesso con codice.
      </p>
      {on ? (
        <>
          <p className="small">
            Stato: <span className="strong">{LABEL[st.state]}</span>
            {st.meta?.email ? ` · ${st.meta.email}` : ''}
          </p>
          <p className="muted small">
            Ultima sincronizzazione: {last ? last.toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'mai'}
            {st.pending ? ` · ${st.pending} modifiche da inviare` : ''}
          </p>
          {/* Non è un role="alert": torna a ogni giro di sincronizzazione e verrebbe riletto di continuo. */}
          {st.error && <p className="error-text">{st.error}</p>}
          {st.state === 'restore-pending' ? (
            <RestoreChoice />
          ) : st.state === 'needs-login' ? (
            <button className="btn btn-primary" onClick={() => setSheet('relogin')}>Accedi di nuovo</button>
          ) : (
            <button className="btn" disabled={st.state === 'syncing'} onClick={() => void syncNow()}>Sincronizza adesso</button>
          )}
          {unlink.error && <p role="alert" className="error-text">{unlink.error}</p>}
          <button className="btn btn-ghost" disabled={unlink.busy} onClick={() => unlink.run()}>Scollega questo dispositivo</button>
        </>
      ) : (
        <button className="btn btn-primary" onClick={() => setSheet('link')}>Attiva la sincronizzazione</button>
      )}
      {sheet === 'link' && <LinkSheet onClose={() => setSheet(undefined)} />}
      {sheet === 'relogin' && (
        <Sheet title="Accedi al cloud" onClose={() => { setSheet(undefined); void dropUnlinkedSession() }}>
          <CloudLogin allowSignUp={false} onDone={async (email) => {
            // Solo l'account a cui è collegato questo dispositivo: un altro lascerebbe la
            // sincronizzazione bloccata, e link e notifiche finirebbero nell'account sbagliato.
            const session = await currentSession()
            if (st.meta && session?.userId !== st.meta.userId) {
              await signOut()
              throw new Error(`${email} non è l'account collegato a questo dispositivo${st.meta.email ? ` (${st.meta.email})` : ''}.`)
            }
            setSheet(undefined)
            await syncNow()
          }} />
        </Sheet>
      )}
    </section>
  )
}

function LinkSheet({ onClose }: { onClose: () => void }) {
  const toast = useToast()
  const [conflict, setConflict] = useState<{ email: string; localEmpty: boolean }>()
  const adopt = useAsyncAction(async () => {
    await syncEngine.adoptRemoteVault(await supabaseRemote(), conflict?.email)
    // Il dispositivo ora è bloccato: si entra con la frase segreta dell'account.
  })
  // Comunque si chiuda, se il dispositivo non è collegato la sessione di quell'account non resta qui.
  const giveUp = async () => { await dropUnlinkedSession(); onClose() }
  if (conflict)
    return (
      <Sheet title="Su questo account c'è già un'agenda" onClose={giveUp}>
        {conflict.localEmpty ? (
          <>
            <p className="soft">
              L'account contiene già i dati di un altro dispositivo. Puoi usarli anche qui: questo dispositivo si blocca e si
              apre con la frase segreta dell'altro dispositivo.
            </p>
            {adopt.error && <p role="alert" className="error-text">{adopt.error}</p>}
            <button className="btn btn-primary" disabled={adopt.busy} onClick={() => adopt.run()}>Usa i dati del cloud</button>
          </>
        ) : (
          <p className="soft">
            L'account contiene i dati di un'altra agenda e questo dispositivo ha già dei dati suoi: per non mescolarli non
            facciamo niente. Usa un altro account, oppure fai un backup di questo dispositivo, cancella i dati e collegalo di nuovo.
          </p>
        )}
        <button className="btn btn-ghost" onClick={giveUp}>Annulla</button>
      </Sheet>
    )
  return (
    <Sheet title="Attiva la sincronizzazione" onClose={giveUp}>
      <CloudLogin
        onDone={async (email) => {
          const res = await syncEngine.link(await supabaseRemote(), email)
          if (res === 'other-vault') {
            setConflict({ email, localEmpty: await store.backup.isEmpty() })
            return
          }
          await syncNow()
          toast(res === 'joined' ? 'Dispositivo collegato: dati uniti' : 'Sincronizzazione attiva')
          onClose()
        }}
      />
    </Sheet>
  )
}

/** Dal primo avvio: "uso già l'app su un altro dispositivo". */
export function JoinFromCloud({ onCancel: back, onDone }: { onCancel: () => void; onDone: () => void }) {
  const onCancel = () => { void dropUnlinkedSession(); back() }
  const [empty, setEmpty] = useState(false)
  if (empty)
    return (
      <div className="stack">
        <h1 className="title">Il cloud è ancora vuoto</h1>
        <p className="soft">
          L'accesso è riuscito, ma nessun dispositivo ha ancora caricato l'agenda. Fai così:
        </p>
        <ol className="soft" style={{ paddingLeft: '1.2em', display: 'grid', gap: 8 }}>
          <li>Sul dispositivo che ha già i dati (di solito il telefono) apri Altro › Impostazioni › <strong>Telefono, iPad e computer</strong> › <strong>Attiva la sincronizzazione</strong>.</li>
          <li>Aspetta che dica «Sincronizzazione attiva».</li>
          <li>Torna qui e scegli di nuovo «Uso già l'app su un altro dispositivo».</li>
        </ol>
        <p className="muted small">Se invece questo è il primo dispositivo, torna indietro, scegli la frase segreta e attiva la sincronizzazione dalle impostazioni.</p>
        <button type="button" className="btn btn-primary" onClick={() => { setEmpty(false); onCancel() }}>Ho capito, torna indietro</button>
      </div>
    )
  return (
    <div className="stack">
      <h1 className="title">Collega questo dispositivo</h1>
      <p className="soft">
        Accedi con l'account del cloud usato sull'altro dispositivo (telefono, iPad o computer). Poi ti chiederemo la frase segreta di quel dispositivo:
        i dati si scaricano e si aprono solo qui.
      </p>
      <p className="muted small">Prima attiva la sincronizzazione sul dispositivo che ha già i dati.</p>
      <CloudLogin
        allowSignUp={false}
        onDone={async (email) => {
          try {
            await syncEngine.adoptRemoteVault(await supabaseRemote(), email)
          } catch (e) {
            if (e instanceof NoCloudDataError) {
              setEmpty(true)
              return
            }
            throw e
          }
          onDone()
        }}
      />
      <button type="button" className="btn btn-ghost" onClick={onCancel}>Indietro</button>
    </div>
  )
}
