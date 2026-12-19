import { SYNC_PROTOCOL, type RemoteRecord, type RemoteVault, type SyncRemote } from './engine'

/** Cloud finto in memoria con le stesse regole del server (solo per i test). */
export class FakeCloud {
  vault: RemoteVault | null = null
  records = new Map<string, RemoteRecord>()
  blobs = new Map<string, Uint8Array<ArrayBuffer>>()
  private rev = 0
  /** Se impostato, il cloud rifiuta le altre tabelle come il vincolo records_tbl_check. */
  allowedTables?: string[]
  /** Come sync_config.min_protocol (migrazione 0014); undefined = server senza la 0014. */
  minProtocol?: number

  /** `protocol` = protocollo della versione dell'app che scrive (0 = versione che non lo invia). */
  remote(uid = 'user-1', opts: { protocol?: number } = {}): SyncRemote {
    const protocol = opts.protocol ?? SYNC_PROTOCOL
    const checkProto = () => {
      if (this.minProtocol !== undefined && Math.max(protocol, 1) < this.minProtocol)
        throw new Error("Aggiorna l'app per continuare a sincronizzare: questa versione è troppo vecchia.")
    }
    return {
      userId: () => uid,
      ...(this.minProtocol !== undefined && protocol > 0 ? { minProtocol: async () => this.minProtocol! } : {}),
      getVault: async () => (this.vault ? structuredClone(this.vault) : null),
      putVault: async (v) => {
        checkProto()
        if (!this.vault || Date.parse(v.updatedAt) >= Date.parse(this.vault.updatedAt)) this.vault = structuredClone(v)
      },
      push: async (recs) => {
        checkProto()
        if (this.allowedTables && recs.some((r) => !this.allowedTables!.includes(r.tbl)))
          throw new Error('new row for relation "records" violates check constraint "records_tbl_check"')
        for (const r of recs) {
          const key = `${r.tbl}:${r.id}`
          const old = this.records.get(key)
          if (old && Date.parse(r.updatedAt) < Date.parse(old.updatedAt)) continue
          this.records.set(key, { ...r, rev: ++this.rev })
        }
      },
      pull: async (after, limit) =>
        [...this.records.values()]
          .filter((r) => r.rev > after)
          .sort((a, b) => a.rev - b.rev)
          .slice(0, limit)
          .map((r) => ({ ...r })),
      putBlob: async (p, b) => void this.blobs.set(p, new Uint8Array(b)),
      getBlob: async (p) => this.blobs.get(p),
      removeBlobs: async (ps) => ps.forEach((p) => this.blobs.delete(p)),
    }
  }
}
