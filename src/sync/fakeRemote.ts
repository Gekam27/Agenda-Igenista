import type { RemoteRecord, RemoteVault, SyncRemote } from './engine'

/** Cloud finto in memoria con le stesse regole del server (solo per i test). */
export class FakeCloud {
  vault: RemoteVault | null = null
  records = new Map<string, RemoteRecord>()
  blobs = new Map<string, Uint8Array<ArrayBuffer>>()
  private rev = 0
  /** Se impostato, il cloud rifiuta le altre tabelle come il vincolo records_tbl_check. */
  allowedTables?: string[]

  remote(uid = 'user-1'): SyncRemote {
    return {
      userId: () => uid,
      getVault: async () => (this.vault ? structuredClone(this.vault) : null),
      putVault: async (v) => {
        if (!this.vault || Date.parse(v.updatedAt) >= Date.parse(this.vault.updatedAt)) this.vault = structuredClone(v)
      },
      push: async (recs) => {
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
