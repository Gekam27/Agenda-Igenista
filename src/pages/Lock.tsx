import { PasswordInput } from '../ui/PasswordInput'
import { useState, type FormEvent } from 'react'
import { MIN_PASSPHRASE_LENGTH, store, vault } from '../data'
import { getPrf, isCancel } from '../platform/passkey'
import { useToast } from '../ui/Feedback'
import { useAsyncAction, useQuery } from '../ui/hooks'
import { Icon } from '../ui/Icon'
import { cloudConfigured } from '../sync/cloud'
import { JoinFromCloud } from './Sync'

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="page" style={{ paddingBottom: 'var(--space-6)' }}>
      <div className="row" style={{ color: 'var(--color-primary)' }}>
        <Icon name="lock" size={28} />
        <p className="eyebrow">Agenda Igienista</p>
      </div>
      {children}
    </main>
  )
}

function PassField({ label, value, onChange, autoFocus, autoComplete }: {
  label: string; value: string; onChange: (v: string) => void; autoFocus?: boolean; autoComplete: string
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <PasswordInput className="input" value={value} onChange={(e) => onChange(e.target.value)} autoFocus={autoFocus} autoComplete={autoComplete} required />
    </label>
  )
}

/** Primo avvio: si sceglie la frase segreta (o si ripristina un backup). */
export function SetupScreen({ onDone }: { onDone: (recoveryKey: string | null) => void }) {
  const [p1, setP1] = useState('')
  const [p2, setP2] = useState('')
  const [restore, setRestore] = useState(false)
  const [join, setJoin] = useState(false)
  const action = useAsyncAction(async () => {
    if (p1.length < MIN_PASSPHRASE_LENGTH) throw new Error(`Usa almeno ${MIN_PASSPHRASE_LENGTH} caratteri.`)
    if (p1 !== p2) throw new Error('Le due frasi non coincidono.')
    const { recoveryKey } = await vault.setUp(p1)
    onDone(recoveryKey)
  })
  if (restore) return <RestoreScreen onCancel={() => setRestore(false)} onDone={() => onDone(null)} />
  if (join) return <Shell><JoinFromCloud onCancel={() => setJoin(false)} onDone={() => onDone(null)} /></Shell>
  return (
    <Shell>
      <h1 className="title">Proteggi i dati dei pazienti</h1>
      <p className="soft">
        Tutto quello che scrivi resta sul telefono, cifrato. Scegli una frase segreta di almeno{' '}
        {MIN_PASSPHRASE_LENGTH} caratteri: serve per i backup, per gli altri dispositivi e per il blocco dell'app,
        se lo vorrai: tra poco puoi scegliere se attivarlo.
      </p>
      <form
        className="stack"
        onSubmit={(e: FormEvent) => {
          e.preventDefault()
          action.run()
        }}
      >
        <PassField label="Frase segreta" value={p1} onChange={setP1} autoFocus autoComplete="new-password" />
        <PassField label="Ripeti la frase segreta" value={p2} onChange={setP2} autoComplete="new-password" />
        {action.error && <p role="alert" className="error-text">{action.error}</p>}
        <button className="btn btn-primary btn-block" disabled={action.busy}>
          {action.busy ? 'Preparo la cassaforte…' : 'Continua'}
        </button>
      </form>
      <button type="button" className="btn btn-ghost" onClick={() => setRestore(true)}>
        Ho già un backup da un altro telefono
      </button>
      {cloudConfigured() && (
        <button type="button" className="btn btn-ghost" onClick={() => setJoin(true)}>
          Uso già l'app su un altro dispositivo (telefono, iPad o computer)
        </button>
      )}
    </Shell>
  )
}

/** Mostra la chiave di recupero una sola volta, subito dopo la creazione. */
export function RecoveryKeyScreen({ recoveryKey, onDone }: { recoveryKey: string; onDone: () => void }) {
  const [ok, setOk] = useState(false)
  return (
    <Shell>
      <h1 className="title">La tua chiave di recupero</h1>
      <p className="soft">
        Se dimentichi la frase segreta, questa chiave è l'unico modo per riaprire i dati. Scrivila su carta e
        conservala in un posto sicuro, lontano dal telefono. Non la mostreremo più.
      </p>
      <div className="box" style={{ alignItems: 'center' }}>
        <p
          style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 20, fontWeight: 600, letterSpacing: '0.04em', textAlign: 'center', wordBreak: 'break-word' }}
          aria-label="Chiave di recupero"
          data-hold-update
        >
          {recoveryKey}
        </p>
      </div>
      <label className="checkbox">
        <input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />
        L'ho scritta e messa al sicuro
      </label>
      <button className="btn btn-primary btn-block" disabled={!ok} onClick={onDone}>
        Continua
      </button>
    </Shell>
  )
}

/**
 * Primo avvio, con l'app già aperta: suggerisce il blocco all'apertura. È solo un suggerimento:
 * resta spento finché non lo si attiva, qui o da Impostazioni › Sicurezza.
 */
export function LockOfferScreen({ onDone }: { onDone: () => void }) {
  const toast = useToast()
  const activate = useAsyncAction(async () => {
    await vault.setLockOnOpen(true)
    toast("Blocco all'apertura attivo")
    onDone()
  })
  return (
    <Shell>
      <h1 className="title" data-hold-update>Vuoi bloccare l'app?</h1>
      <p className="soft">
        Te lo consigliamo: senza blocco, chi ha in mano il dispositivo sbloccato può aprire l'app e vedere i pazienti.
      </p>
      <p className="soft">
        Con il blocco serve la frase segreta quando apri l'app e dopo qualche minuto senza usarla. Se il
        dispositivo lo permette, puoi usare Face ID o l'impronta al suo posto: si attivano in Impostazioni › Sicurezza.
      </p>
      {activate.error && <p role="alert" className="error-text">{activate.error}</p>}
      <button type="button" className="btn btn-primary btn-block" disabled={activate.busy} onClick={() => activate.run()}>
        {activate.busy ? 'Attivo…' : 'Attiva il blocco'}
      </button>
      <button type="button" className="btn btn-ghost" disabled={activate.busy} onClick={onDone}>
        Non ora
      </button>
      <p className="muted small">Puoi cambiare idea quando vuoi in Impostazioni › Sicurezza.</p>
    </Shell>
  )
}

export function UnlockScreen() {
  const [p, setP] = useState('')
  const [forgot, setForgot] = useState(false)
  const { data: passkeys } = useQuery(() => vault.passkeys(), [])
  const action = useAsyncAction(async () => {
    await vault.unlock(p)
  })
  const face = useAsyncAction(async () => {
    try {
      // Nessun await prima di getPrf: Safari vuole Face ID dentro il tocco.
      const res = await getPrf(passkeys ?? [])
      try {
        await vault.unlockWithPasskey(res)
      } finally {
        res.prfOutput.fill(0)
      }
    } catch (e) {
      if (isCancel(e)) return
      throw e
    }
  })
  if (forgot) return <ForgotScreen onCancel={() => setForgot(false)} />
  if (passkeys === undefined) return <Shell>{null}</Shell>
  const hasFace = passkeys.length > 0
  return (
    <Shell>
      <h1 className="title">Bentornata</h1>
      {hasFace && (
        <div className="stack">
          <button type="button" className="btn btn-primary btn-block" disabled={face.busy} onClick={() => face.run()}>
            {face.busy ? 'Apro…' : 'Apri con Face ID o impronta'}
          </button>
          {face.error && <p role="alert" className="error-text">{face.error}</p>}
          <p className="muted" style={{ textAlign: 'center' }}>oppure con la frase segreta</p>
        </div>
      )}
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          action.run()
        }}
      >
        <PassField label="Frase segreta" value={p} onChange={setP} autoFocus={!hasFace} autoComplete="current-password" />
        {action.error && <p role="alert" className="error-text">{action.error}</p>}
        <button className={hasFace ? 'btn btn-block' : 'btn btn-primary btn-block'} disabled={action.busy || !p}>
          {action.busy ? 'Apro…' : 'Apri'}
        </button>
      </form>
      <button type="button" className="btn btn-ghost" onClick={() => setForgot(true)}>
        Ho dimenticato la frase segreta
      </button>
    </Shell>
  )
}

function ForgotScreen({ onCancel }: { onCancel: () => void }) {
  const [key, setKey] = useState('')
  const [p1, setP1] = useState('')
  const [p2, setP2] = useState('')
  const action = useAsyncAction(async () => {
    if (p1 !== p2) throw new Error('Le due frasi non coincidono.')
    await vault.recover(key, p1)
  })
  return (
    <Shell>
      <h1 className="title">Recupera l'accesso</h1>
      <p className="soft">Inserisci la chiave di recupero che hai scritto su carta e scegli una nuova frase segreta.</p>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          action.run()
        }}
      >
        <label className="field">
          <span>Chiave di recupero</span>
          <input className="input" value={key} onChange={(e) => setKey(e.target.value)} autoCapitalize="characters" autoComplete="off" spellCheck={false} placeholder="XXXX-XXXX-…" required />
        </label>
        <PassField label="Nuova frase segreta" value={p1} onChange={setP1} autoComplete="new-password" />
        <PassField label="Ripeti la nuova frase" value={p2} onChange={setP2} autoComplete="new-password" />
        {action.error && <p role="alert" className="error-text">{action.error}</p>}
        <div className="form-actions">
          <button type="button" className="btn" onClick={onCancel}>Indietro</button>
          <button className="btn btn-primary" disabled={action.busy}>{action.busy ? 'Verifico…' : 'Recupera'}</button>
        </div>
      </form>
    </Shell>
  )
}

/** Ripristino da un file .agenda (telefono nuovo). */
export function RestoreScreen({ onCancel, onDone }: { onCancel: () => void; onDone: () => void }) {
  const [file, setFile] = useState<File>()
  const [useRecovery, setUseRecovery] = useState(false)
  const [secret, setSecret] = useState('')
  const [newPass, setNewPass] = useState('')
  const action = useAsyncAction(async () => {
    if (!file) throw new Error('Scegli il file di backup.')
    await store.backup.importAll(file, useRecovery ? { recoveryKey: secret, newPassphrase: newPass } : { passphrase: secret })
    onDone()
  })
  return (
    <Shell>
      <h1 className="title">Ripristina un backup</h1>
      <p className="soft">Scegli il file .agenda e inserisci la frase segreta che usavi quando l'hai creato.</p>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); action.run() }}>
        <label className="field">
          <span>File di backup</span>
          <input
            className="input"
            type="file"
            accept=".agenda,application/json"
            onChange={(e) => {
              // Sempre il file mostrato nel campo: mai uno scelto prima.
              setFile(e.target.files?.[0])
              action.setError(undefined)
            }}
          />
        </label>
        <label className="checkbox">
          <input type="checkbox" checked={useRecovery} onChange={(e) => setUseRecovery(e.target.checked)} />
          Uso la chiave di recupero
        </label>
        {useRecovery ? (
          <>
            <label className="field">
              <span>Chiave di recupero</span>
              <input className="input" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" required />
            </label>
            <PassField label="Nuova frase segreta" value={newPass} onChange={setNewPass} autoComplete="new-password" />
          </>
        ) : (
          <PassField label="Frase segreta del backup" value={secret} onChange={setSecret} autoComplete="current-password" />
        )}
        {action.error && <p role="alert" className="error-text">{action.error}</p>}
        <div className="form-actions">
          <button type="button" className="btn" onClick={onCancel}>Indietro</button>
          <button className="btn btn-primary" disabled={action.busy}>{action.busy ? 'Ripristino…' : 'Ripristina'}</button>
        </div>
      </form>
    </Shell>
  )
}
