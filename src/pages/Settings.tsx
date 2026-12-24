import { leaveAccount } from '../sync/leave'
import { PasswordInput } from '../ui/PasswordInput'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { store, vault, MIN_PASSPHRASE_LENGTH, type Settings as AppSettings } from '../data'
import type { SnapshotInfo } from '../data/store'
import { today } from '../domain/dates'
import { loadDemoData } from '../domain/seed'
import { notificationPermission, requestPermission, supportsBackgroundNotifications, testNotification } from '../notifications/client'
import { disablePush, enablePush, pushAvailability, pushWeekdays, refreshMorningPush } from '../notifications/push'
import { PageHeader, Sheet, useToast } from '../ui/Feedback'
import { downloadBlob } from '../ui/format'
import { useAsyncAction, useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'
import { storageStatus } from '../platform/storage'
import { DEFAULT_RECALL_MESSAGE, DEFAULT_RECALL_MONTHS } from '../domain/recalls'
import { hasGoodVoice, pickVoice, speak, speechAvailable, useItalianVoices, voiceGender, voiceQuality } from '../ui/speech'
import { createPasskey, isCancel, passkeySupport, PasskeyUnsupportedError } from '../platform/passkey'
import { InsufficientSpaceError } from '../data/dexieStore'
import { SyncSection } from './Sync'
import { setTestMode, testModeOn } from '../ui/testMode'
import { ConflictNotice } from './Conflicts'
import { syncNow } from '../sync'
import { NativeDateTime } from '../ui/NativeDateTime'

export function Settings() {
  const requireUnlock = useSyncExternalStore((cb) => vault.onChange(cb), () => vault.requireUnlock)
  const { data: s } = useQuery(() => store.settings.get(), [])
  const toast = useToast()
  const { hash } = useLocation()
  // Scorre alla sezione del link (#backup, #demo…) UNA volta sola, appena la pagina è pronta.
  // Prima scorreva a ogni salvataggio: toccando voce o velocità si finiva in fondo alla pagina.
  const scrolledFor = useRef<string | null>(null)
  const ready = !!s
  useEffect(() => {
    if (!ready || !hash || scrolledFor.current === hash) return
    scrolledFor.current = hash
    document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' })
  }, [hash, ready])
  if (!s) return <main className="page" aria-busy="true" />
  const save = async (patch: Partial<AppSettings>) => {
    await store.settings.save({ ...s, ...patch })
  }
  return (
    <main className="page">
      <PageHeader title="Impostazioni" />

      <section className="box">
        <p className="eyebrow">Lavoro</p>
        <Link className="row-between" to="/lavoro" style={{ color: 'var(--color-text)', minHeight: 44 }}><span>Compensi, ECM, scadenze e documenti</span><Icon name="next" size={18} /></Link>
        <Link className="row-between" to="/studi" style={{ color: 'var(--color-text)', minHeight: 44 }}><span>Studi e compensi</span><Icon name="next" size={18} /></Link>
        <Link className="row-between" to="/trattamenti" style={{ color: 'var(--color-text)', minHeight: 44 }}><span>Tipi di seduta e cosa preparare</span><Icon name="next" size={18} /></Link>
        <Link className="row-between" to="/privacy" style={{ color: 'var(--color-text)', minHeight: 44 }}><span>Privacy e GDPR: registro, consensi, schede da rivedere</span><Icon name="next" size={18} /></Link>
        <Link className="row-between" to="/richiami" style={{ color: 'var(--color-text)', minHeight: 44 }}><span>Lista richiami</span><Icon name="next" size={18} /></Link>
      </section>

      <RecallSettings s={s} save={save} />

      <Notifications s={s} save={save} />
      <Voice s={s} save={save} />
      <Security s={s} save={save} />
      <ConflictNotice />
      <SyncSection />
      <Backup s={s} />
      <Storage />
      <Demo />
      <TestMode />

      {requireUnlock && (
        <button className="btn btn-block" onClick={() => { vault.lock(); toast('App bloccata') }}>
          <Icon name="lock" size={18} /> Blocca adesso
        </button>
      )}
      <p className="muted" style={{ textAlign: 'center' }}>Agenda Igienista · versione {__APP_VERSION__}</p>
    </main>
  )
}

function RecallSettings({ s, save }: { s: AppSettings; save: (p: Partial<AppSettings>) => Promise<void> }) {
  const [msg, setMsg] = useState(s.recallMessage || DEFAULT_RECALL_MESSAGE)
  const toast = useToast()
  return (
    <section className="box" id="richiami">
      <p className="eyebrow">Richiami</p>
      <div className="row-between">
        <span>Richiamo predefinito</span>
        <select className="input" style={{ width: 132, flex: 'none' }} value={s.recallMonthsDefault || DEFAULT_RECALL_MONTHS} aria-label="Richiamo predefinito in mesi"
          onChange={(e) => save({ recallMonthsDefault: Number(e.target.value) })}>
          {[3, 4, 6, 9, 12].map((m) => <option key={m} value={m}>{m} mesi</option>)}
        </select>
      </div>
      <label className="field">
        <span>Messaggio WhatsApp (puoi usare {'{nome}'}, {'{cognome}'}, {'{studio}'}, {'{mesi}'}, {'{giorni}'} = i giorni in cui sei già nello studio e hai posto)</span>
        <textarea className="input" rows={5} value={msg} onChange={(e) => setMsg(e.target.value)} />
      </label>
      <div className="row wrap" style={{ gap: 8 }}>
        <button className="btn" onClick={async () => { await save({ recallMessage: msg.trim() || undefined }); toast('Messaggio salvato') }}>Salva messaggio</button>
        <button className="btn btn-ghost" onClick={async () => { setMsg(DEFAULT_RECALL_MESSAGE); await save({ recallMessage: undefined }); toast('Messaggio ripristinato') }}>Ripristina</button>
      </div>
    </section>
  )
}

/** Il giornale parlato: come ti chiama e con che voce. */
function Voice({ s, save }: { s: AppSettings; save: (p: Partial<AppSettings>) => Promise<void> }) {
  const voices = useItalianVoices()
  const [name, setName] = useState(s.userName ?? '')
  if (!speechAvailable()) return null
  const rate = s.voiceRate ?? 1
  const tryIt = () =>
    speak(`Buongiorno${name.trim() ? ` ${name.trim()}` : ''}! Così suona il tuo giornale del mattino.`, { voiceURI: s.voiceURI, rate })
  return (
    <section className="box" id="voce">
      <p className="eyebrow">Il giornale parlato</p>
      <label className="field">
        <span>Come ti chiamo</span>
        <input className="input" value={name} placeholder="Es. Lucrezia" autoComplete="given-name"
          onChange={(e) => setName(e.target.value)} onBlur={() => save({ userName: name.trim() || undefined })} />
      </label>
      <label className="field">
        <span>Voce</span>
        {voices.length ? (
          <select className="input" value={pickVoice(voices, s.voiceURI)?.voiceURI ?? ''} onChange={(e) => save({ voiceURI: e.target.value })}>
            {voices.map((v) => {
              const g = voiceGender(v)
              const q = voiceQuality(v)
              const tag = [g, q === 'premium' ? 'Premium' : q === 'migliorata' ? 'migliorata' : q === 'robotica' ? 'robotica' : '', v.localService ? '' : 'online'].filter(Boolean)
              return <option key={v.voiceURI} value={v.voiceURI}>{v.name.replace(/\s*\((enhanced|premium|migliorata)\)/i, '')}{tag.length ? ` · ${tag.join(' · ')}` : ''}</option>
            })}
          </select>
        ) : (
          <p className="soft">Nessuna voce italiana trovata su questo dispositivo.</p>
        )}
      </label>
      {!hasGoodVoice(voices) ? (
        <div className="callout callout-neutral">
          <p className="callout-title">Per una voce più naturale</p>
          <p className="small">
            Le voci sono quelle del telefono e quella di base suona metallica. Su iPhone apri <strong>Impostazioni ›
            Accessibilità › Contenuto letto ad alta voce › Voci › Italiano</strong> e scarica una voce
            <strong> Premium</strong> o <strong>Migliorata</strong> (per esempio Federica, Alice o Luca, maschile).
            Poi chiudi e riapri l’app: la sceglie da sola.
          </p>
        </div>
      ) : (
        <p className="muted small">
          Le voci Premium e Migliorate sono in cima. Per altre voci: su iPhone Impostazioni › Accessibilità › Contenuto
          letto ad alta voce › Voci › Italiano; su Android Impostazioni › Sintesi vocale.
        </p>
      )}
      <label className="field">
        <span>Velocità: {rate === 1 ? 'normale' : rate < 1 ? 'più lenta' : 'più veloce'}</span>
        <input type="range" min={0.8} max={1.3} step={0.05} value={rate} onChange={(e) => save({ voiceRate: Number(e.target.value) })} />
      </label>
      <button className="btn" onClick={() => { save({ userName: name.trim() || undefined }); tryIt() }}>
        <Icon name="ascolta" size={18} /> Prova la voce
      </button>
      <p className="muted">Il testo lo compone l’app e lo legge una voce del telefono: con le voci del telefono niente va su internet. Su iPhone, con l’interruttore laterale su silenzioso, la voce non si sente.</p>
    </section>
  )
}

function Notifications({ s, save }: { s: AppSettings; save: (p: Partial<AppSettings>) => Promise<void> }) {
  const [perm, setPerm] = useState(notificationPermission())
  const toast = useToast()
  const isIOS = /iPhone|iPad/.test(navigator.userAgent)
  const standalone = matchMedia('(display-mode: standalone)').matches
  const row = (label: string, enabled: boolean, time: string, key: 'morning' | 'evening' | 'weekly') => (
    <div className="row-between">
      <label className="checkbox grow">
        <input type="checkbox" checked={enabled} onChange={async (e) => {
          const on = e.target.checked
          // Spento il buongiorno: si spegne anche quello che arriva dal cloud.
          if (key === 'morning' && !on && s.pushMorning) {
            await disablePush().catch(() => {})
            await save({ morningEnabled: false, pushMorning: false })
          } else await save({ [`${key}Enabled`]: on } as Partial<AppSettings>)
        }} />
        {label}
      </label>
      <NativeDateTime className="input" style={{ width: 132, flex: "none" }} type="time" value={time} aria-label={`Ora: ${label}`}
        onChange={async (e) => {
          await save({ [`${key}Time`]: e.target.value } as Partial<AppSettings>)
          if (key === 'morning' && s.pushMorning) refreshMorningPush(store)
        }} />
    </div>
  )
  return (
    <section className="box" id="notifiche">
      <p className="eyebrow">Notifiche</p>
      {row('Il giornale di domani (sera)', s.eveningEnabled, s.eveningTime, 'evening')}
      {row('Buongiorno (mattino)', s.morningEnabled, s.morningTime, 'morning')}
      {row('Recap della settimana (domenica)', s.weeklyEnabled, s.weeklyTime, 'weekly')}
      <p className="muted">Le notifiche non mostrano mai nomi di pazienti: solo studio, numero di pazienti e orari.</p>
      {perm === 'granted' ? (
        <button className="btn" onClick={async () => { await testNotification(); toast('Notifica di prova inviata') }}>
          <Icon name="bell" size={18} /> Prova adesso
        </button>
      ) : perm === 'denied' ? (
        <p className="error-text">Le notifiche sono bloccate: riattivale dalle impostazioni del telefono per questa app.</p>
      ) : perm === 'unsupported' ? (
        <p className="soft">Questo browser non supporta le notifiche.{isIOS && !standalone ? ' Su iPhone aggiungi prima l’app alla schermata Home (Condividi › Aggiungi a Home).' : ''}</p>
      ) : (
        <button className="btn btn-primary" onClick={async () => setPerm(await requestPermission())}>
          <Icon name="bell" size={18} /> Attiva le notifiche
        </button>
      )}
      <MorningPush s={s} save={save} />
      {perm === 'granted' && !supportsBackgroundNotifications() && !s.pushMorning && (
        <p className="muted">
          Su questo telefono le notifiche arrivano quando l’app è aperta o in background. Per riceverle anche ad app
          chiusa attiva qui sopra «Anche ad app chiusa».
        </p>
      )}
    </section>
  )
}

/** Notifica del mattino ad app chiusa: arriva dal cloud, utile soprattutto su iPhone. */
function MorningPush({ s, save }: { s: AppSettings; save: (p: Partial<AppSettings>) => Promise<void> }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const avail = pushAvailability()
  if (avail === 'not-configured' && !s.pushMorning) return null
  const toggle = async (on: boolean) => {
    setBusy(true)
    setErr('')
    try {
      if (on) {
        await enablePush(s.morningTime, pushWeekdays(await store.studios.list()))
        await save({ pushMorning: true, morningEnabled: true })
        toast('Notifica del mattino attiva anche ad app chiusa')
      } else {
        await disablePush()
        await save({ pushMorning: false })
        toast('Notifica ad app chiusa disattivata')
      }
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="stack-sm">
      <label className="checkbox">
        <input type="checkbox" checked={!!s.pushMorning} disabled={busy || (avail !== 'ok' && !s.pushMorning)} onChange={(e) => toggle(e.target.checked)} />
        Buongiorno anche ad app chiusa
      </label>
      <p className="muted small">
        Arriva dal cloud all’ora del mattino, nei giorni in cui sei in studio, con un testo generico: «Il giornale di oggi è pronto».
        Il server non sa nulla dei tuoi pazienti.
      </p>
      {avail === 'install-first' && <p className="soft small">Su iPhone aggiungi prima l’app alla schermata Home (Condividi › Aggiungi a Home) e aprila da lì.</p>}
      {avail === 'unsupported' && <p className="soft small">Questo browser non supporta le notifiche push.</p>}
      {err && <p role="alert" className="error-text small">{err}</p>}
    </div>
  )
}

function Security({ s, save }: { s: AppSettings; save: (p: Partial<AppSettings>) => Promise<void> }) {
  const [sheet, setSheet] = useState<'pass' | 'recovery'>()
  const { data: lockOnOpen } = useQuery(() => vault.lockOnOpen(), [])
  const [on, setOn] = useState<boolean>()
  const locked = on ?? lockOnOpen
  const toast = useToast()
  const toggle = useAsyncAction(async (next: boolean) => {
    if (!next && !confirm("Senza blocco chi ha in mano il telefono sbloccato può aprire l'app e vedere i pazienti. Continuare?")) return
    await vault.setLockOnOpen(next)
    setOn(next)
    toast(next ? "Blocco all'apertura attivo" : "L'app si apre senza frase")
  })
  return (
    <section className="box" id="sicurezza">
      <p className="eyebrow">Sicurezza</p>
      <label className="checkbox">
        <input type="checkbox" checked={!!locked} disabled={locked === undefined || toggle.busy} onChange={(e) => toggle.run(e.target.checked)} />
        Chiedi frase segreta o Face ID all'apertura
      </label>
      {toggle.error && <p role="alert" className="error-text">{toggle.error}</p>}
      {locked === false && (
        <p className="soft small">
          I dati restano cifrati sul telefono e nei backup, ma l'app si apre senza chiedere nulla: chi ha in mano il
          telefono sbloccato può vedere i pazienti. Proteggi il telefono con un codice e Face ID, oppure attiva il blocco.
        </p>
      )}
      {locked && (
        <>
          <p className="soft small">I dati sono cifrati su questo telefono. Senza frase segreta o chiave di recupero nessuno può leggerli, nemmeno noi.</p>
          <label className="row-between">
            <span>Blocco automatico dopo</span>
            <select className="input" style={{ width: 140 }} value={s.autoLockMinutes} onChange={(e) => save({ autoLockMinutes: Number(e.target.value) })}>
              {[1, 2, 5, 10, 15].map((m) => <option key={m} value={m}>{m} min</option>)}
            </select>
          </label>
          <FaceId />
        </>
      )}
      <button className="btn" onClick={() => setSheet('pass')}>Cambia frase segreta</button>
      <button className="btn" onClick={() => setSheet('recovery')}>Nuova chiave di recupero</button>
      {sheet && <SecuritySheet kind={sheet} onClose={() => setSheet(undefined)} />}
    </section>
  )
}

function SecuritySheet({ kind, onClose }: { kind: 'pass' | 'recovery'; onClose: () => void }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [next2, setNext2] = useState('')
  const [newKey, setNewKey] = useState<string>()
  const toast = useToast()
  const action = useAsyncAction(async () => {
    if (kind === 'pass') {
      if (next !== next2) throw new Error('Le due frasi non coincidono.')
      await vault.changePassphrase(current, next)
      toast('Frase segreta cambiata')
      onClose()
    } else {
      setNewKey(await vault.newRecoveryKey(current))
    }
  })
  return (
    <Sheet title={kind === 'pass' ? 'Cambia frase segreta' : 'Nuova chiave di recupero'} onClose={onClose}>
      {newKey ? (
        <>
          <p className="soft">Scrivi la nuova chiave su carta. Quella vecchia non funziona più.</p>
          <p className="box" style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 18, fontWeight: 600, textAlign: 'center' }}>{newKey}</p>
          <button className="btn btn-primary" onClick={onClose}>L'ho scritta</button>
        </>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); action.run() }}>
          <label className="field"><span>Frase segreta attuale</span>
            <PasswordInput className="input" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
          </label>
          {kind === 'pass' && (
            <>
              <label className="field"><span>Nuova frase (almeno {MIN_PASSPHRASE_LENGTH} caratteri)</span>
                <PasswordInput className="input" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required />
              </label>
              <label className="field"><span>Ripeti la nuova frase</span>
                <PasswordInput className="input" value={next2} onChange={(e) => setNext2(e.target.value)} autoComplete="new-password" required />
              </label>
            </>
          )}
          {action.error && <p role="alert" className="error-text">{action.error}</p>}
          <button className="btn btn-primary" disabled={action.busy}>{action.busy ? 'Un momento…' : 'Conferma'}</button>
        </form>
      )}
    </Sheet>
  )
}

type NewPasskey = Awaited<ReturnType<typeof createPasskey>>

/** Face ID / impronta: attiva, elenca, disattiva. */
function FaceId() {
  const { data: support } = useQuery(() => passkeySupport(), [])
  const { data: keys } = useQuery(() => vault.passkeys(), [])
  const [open, setOpen] = useState(false)
  const toast = useToast()
  if (!support || !keys) return null
  if (support === 'no' && keys.length === 0) {
    return (
      <p className="muted">
        Face ID e impronta non sono disponibili qui. Su iPhone servono iOS 18 o successivo e l’app aperta dalla schermata Home.
      </p>
    )
  }
  return (
    <div className="stack" style={{ gap: 'var(--space-2)' }}>
      <p className="strong">Face ID o impronta</p>
      {keys.length === 0 ? (
        <>
          <p className="soft small">
            Apri l’app con il viso o il dito invece di scrivere la frase ogni volta. La frase segreta resta valida e
            serve se Face ID non va o cambi telefono.
          </p>
          <button className="btn btn-primary" onClick={() => setOpen(true)}>Attiva Face ID o impronta</button>
        </>
      ) : (
        keys.map((k) => (
          <div key={k.credentialId} className="row-between">
            <span>
              Attivo su {k.label} <span className="muted">dal {new Date(k.createdAt).toLocaleDateString('it-IT')}</span>
            </span>
            <button
              className="btn btn-ghost"
              onClick={async () => {
                if (!confirm('Disattivare Face ID? Per aprire l’app servirà la frase segreta.')) return
                await vault.removePasskey(k.credentialId)
                toast('Face ID disattivato')
              }}
            >
              Disattiva
            </button>
          </div>
        ))
      )}
      {open && <FaceIdSheet onClose={() => setOpen(false)} />}
    </div>
  )
}

function FaceIdSheet({ onClose }: { onClose: () => void }) {
  const [pass, setPass] = useState('')
  // Se la frase è sbagliata si riprova con la stessa passkey, senza crearne un'altra.
  const [created, setCreated] = useState<NewPasskey>()
  const toast = useToast()
  const action = useAsyncAction(async () => {
    let pk = created
    if (!pk) {
      try {
        // Prima Face ID (deve partire subito dal tocco), poi la frase.
        pk = await createPasskey()
      } catch (e) {
        if (isCancel(e)) return
        if (e instanceof PasskeyUnsupportedError) throw e
        throw new Error('Face ID non è riuscito: ' + (e instanceof Error ? e.message : String(e)))
      }
      setCreated(pk)
    }
    await vault.addPasskey(pass, pk)
    pk.prfOutput.fill(0)
    toast('Face ID attivato')
    onClose()
  })
  return (
    <Sheet title="Attiva Face ID o impronta" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); action.run() }}>
        <p className="soft small">
          Scrivi la frase segreta per confermare che sei tu. Poi il telefono ti chiederà Face ID (a volte due volte).
        </p>
        <label className="field"><span>Frase segreta</span>
          <PasswordInput className="input" value={pass} onChange={(e) => setPass(e.target.value)} autoComplete="current-password" required />
        </label>
        {action.error && <p role="alert" className="error-text">{action.error}</p>}
        <button className="btn btn-primary" disabled={action.busy || !pass}>{action.busy ? 'Un momento…' : 'Attiva'}</button>
      </form>
    </Sheet>
  )
}

function Backup({ s }: { s: AppSettings }) {
  const toast = useToast()
  const [restore, setRestore] = useState(false)
  const exp = useAsyncAction(async () => {
    const { blob, exportedAt } = await store.backup.exportFile()
    const name = `agenda-${today()}.agenda`
    const f = new File([blob], name, { type: 'application/octet-stream' })
    if (navigator.canShare?.({ files: [f] })) {
      try {
        await navigator.share({ files: [f], title: 'Backup Agenda Igienista' })
        await store.backup.markExported(exportedAt)
        toast('Backup pronto')
        return
      } catch (e) {
        // Annullato: il file non è stato salvato da nessuna parte, quindi non conta come backup.
        if ((e as Error).name === 'AbortError') return
      }
    }
    downloadBlob(blob, name)
    await store.backup.markExported(exportedAt)
    toast('Backup scaricato')
  })
  const last = s.lastBackupAt ? new Date(s.lastBackupAt) : undefined
  return (
    <section className="box" id="backup">
      <p className="eyebrow">Backup</p>
      <p className="soft small">
        I dati sono solo su questo telefono. Il backup è un file cifrato (.agenda): salvalo su iCloud Drive, Google Drive o
        mandalo a te stessa. Si apre solo con la tua frase segreta o la chiave di recupero.
      </p>
      <p className="small">
        Ultimo backup: <span className="strong">{last ? last.toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' }) : 'mai'}</span>
      </p>
      {exp.error && <p role="alert" className="error-text">{exp.error}</p>}
      <button className="btn btn-primary" disabled={exp.busy} onClick={() => exp.run()}>{exp.busy ? 'Preparo il file…' : 'Fai il backup adesso'}</button>
      <button className="btn" onClick={() => setRestore(true)}>Ripristina da un backup</button>
      <UndoRestore />
      {restore && <RestoreSheet onClose={() => setRestore(false)} />}
    </section>
  )
}

const SNAPSHOT_REASON: Record<SnapshotInfo['reason'], string> = {
  import: 'Prima di ripristinare un backup',
  cloud: 'Prima di riscaricare dal cloud',
  adopt: "Prima di collegare un'altra agenda",
  undo: "Prima dell'ultimo annullamento",
}

/** Copie locali fatte in automatico prima di sostituire i dati (vedi docs/RIPRISTINO-SICURO.md). */
function UndoRestore() {
  const toast = useToast()
  const { data: snaps } = useQuery(() => store.backup.snapshots(), [])
  const undo = useAsyncAction(async (id: string) => {
    if (!confirm(
      'Rimettere i dati com’erano in quel momento? Quelli di adesso restano in una copia, così puoi tornare indietro. ' +
      'Potrebbe servire la frase segreta di quel momento. Se la sincronizzazione aveva già inviato i dati agli altri dispositivi, dovrai scegliere di nuovo quali tenere.',
    )) return
    await store.backup.undoRestore(id)
    toast('Dati di prima rimessi')
  })
  if (!snaps?.length) return null
  return (
    <div className="stack-sm">
      <p className="strong">Annulla un ripristino</p>
      <p className="muted small">Copie cifrate rimaste su questo telefono. Si cancellano da sole.</p>
      {snaps.map((x) => (
        <div key={x.id} className="row-between">
          <span className="small">
            {SNAPSHOT_REASON[x.reason]}: {new Date(x.at).toLocaleString('it-IT', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}{' '}
            <span className="muted">fino al {new Date(x.expiresAt).toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })}</span>
          </span>
          <button className="btn" disabled={undo.busy} aria-label={`Rimetti i dati: ${SNAPSHOT_REASON[x.reason].toLowerCase()}, ${new Date(x.at).toLocaleString('it-IT')}`} onClick={() => undo.run(x.id)}>Rimetti</button>
        </div>
      ))}
      {undo.error && <p className="error-text" role="alert">{undo.error}</p>}
    </div>
  )
}

function RestoreSheet({ onClose }: { onClose: () => void }) {
  const [file, setFile] = useState<File>()
  const [useRecovery, setUseRecovery] = useState(false)
  const [secret, setSecret] = useState('')
  const [newPass, setNewPass] = useState('')
  const [noSpace, setNoSpace] = useState(false)
  const toast = useToast()
  const action = useAsyncAction(async (withoutSnapshot: boolean) => {
    if (!file) throw new Error('Scegli il file .agenda')
    if (!confirm(withoutSnapshot
      ? 'Senza copia di sicurezza i dati attuali di questo telefono andranno persi per sempre. Continuare?'
      : 'Il ripristino SOSTITUISCE tutti i dati di questo telefono con quelli del backup. Continuare?')) return
    try {
      await store.backup.importAll(file, useRecovery ? { recoveryKey: secret, newPassphrase: newPass } : { passphrase: secret }, { withoutSnapshot })
    } catch (e) {
      setNoSpace(e instanceof InsufficientSpaceError)
      throw e
    }
    toast('Backup ripristinato')
    onClose()
    // Se la sincronizzazione era attiva, la sezione "Più telefoni" chiede cosa tenere.
    if ((await syncNow()).state === 'restore-pending') document.getElementById('sincronizzazione')?.scrollIntoView({ behavior: 'smooth' })
  })
  return (
    <Sheet title="Ripristina da un backup" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); action.run(false) }}>
        <input className="input" type="file" accept=".agenda,application/json" aria-label="File di backup" onChange={(e) => {
          // Sempre il file mostrato nel campo: mai uno scelto prima.
          setFile(e.target.files?.[0])
          setNoSpace(false)
          action.setError(undefined)
        }} />
        <label className="checkbox">
          <input type="checkbox" checked={useRecovery} onChange={(e) => { setUseRecovery(e.target.checked); setSecret('') }} />
          Uso la chiave di recupero
        </label>
        {useRecovery ? (
          <>
            <label className="field"><span>Chiave di recupero</span>
              <input className="input" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" required />
            </label>
            <label className="field"><span>Nuova frase segreta (almeno {MIN_PASSPHRASE_LENGTH} caratteri)</span>
              <PasswordInput className="input" value={newPass} onChange={(e) => setNewPass(e.target.value)} autoComplete="new-password" required />
            </label>
          </>
        ) : (
          <label className="field"><span>Frase segreta del backup</span>
            <PasswordInput className="input" value={secret} onChange={(e) => setSecret(e.target.value)} required />
          </label>
        )}
        {action.error && <p className="error-text" role="alert">{action.error}</p>}
        <button className="btn btn-danger" disabled={action.busy}>{action.busy ? 'Ripristino…' : 'Sostituisci i dati'}</button>
        {noSpace && (
          <button type="button" className="btn btn-ghost" disabled={action.busy} onClick={() => action.run(true)}>Ripristina senza copia di sicurezza</button>
        )}
      </form>
    </Sheet>
  )
}

function Storage() {
  const { data } = useQuery(() => storageStatus(), [])
  if (!data) return null
  return (
    <section className="box">
      <p className="eyebrow">Spazio sul telefono</p>
      <p className="small">
        {data.persisted ? 'Archivio permanente: il browser non cancellerà i dati.' : 'Archivio non ancora permanente: il browser potrebbe liberare spazio. Installa l’app sulla schermata Home e fai backup regolari.'}
      </p>
      {data.usage != null && <p className="muted">Usati {(data.usage / 1048576).toFixed(1)} MB{data.quota ? ` su ${(data.quota / 1073741824).toFixed(1)} GB disponibili` : ''}</p>}
    </section>
  )
}

function Demo() {
  const toast = useToast()
  const { data: empty } = useQuery(() => store.backup.isEmpty(), [])
  const load = useAsyncAction(async () => {
    await loadDemoData(store)
    toast('Dati di esempio caricati')
  })
  const wipe = useAsyncAction(async () => {
    if (!confirm('Cancellare TUTTI i dati di questo telefono? Senza un backup non si possono recuperare.')) return
    if (!confirm('Sicura? Questa operazione non si può annullare.')) return
    // Anche l'accesso al cloud e la notifica: chi usa il telefono dopo non eredita niente.
    await leaveAccount().catch(() => undefined)
    await store.backup.wipe()
    location.hash = '#/'
  })
  return (
    <section className="box" id="demo">
      <p className="eyebrow">Dati</p>
      {empty && (
        <>
          <p className="soft small">Vuoi provare l’app? Carica 3 studi e 30 pazienti inventati con 6 mesi di storico.</p>
          <button className="btn" disabled={load.busy} onClick={() => load.run()}>{load.busy ? 'Carico…' : 'Carica dati di esempio'}</button>
        </>
      )}
      <button className="btn btn-danger" disabled={wipe.busy} onClick={() => wipe.run()}><Icon name="trash" size={18} /> Cancella tutti i dati</button>
    </section>
  )
}

/** Modalità di test: collegamento alle prove tecniche con dati sintetici (invio della nota al PC). */
function TestMode() {
  const [on, setOn] = useState(testModeOn)
  return (
    <section className="box" id="test">
      <p className="eyebrow">Prove tecniche</p>
      <label className="row-between" style={{ minHeight: 44 }}>
        <span>Modalità di test</span>
        <input
          type="checkbox"
          checked={on}
          onChange={(e) => {
            setTestMode(e.target.checked)
            setOn(testModeOn())
          }}
        />
      </label>
      <p className="soft small">Per le prove dell’invio al PC. La pagina di prova usa solo una nota inventata. Accesa, mostra anche «Trasferisci al PC» nei documenti della seduta In poltrona, che invia la nota approvata vera del paziente.</p>
      {on && (
        <Link className="row-between" to="/prova/invia-pc" style={{ color: 'var(--color-text)', minHeight: 44 }}>
          <span>Prova invio della nota al PC</span>
          <Icon name="next" size={18} />
        </Link>
      )}
    </section>
  )
}
