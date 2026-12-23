import { describe } from 'vitest'
import { InMemoryChairDraftRepository } from './drafts'
import { draftRepositoryContract } from './testing/draftContract'

describe('InMemoryChairDraftRepository', () => {
  draftRepositoryContract(async () => new InMemoryChairDraftRepository<{ text: string }>())
})
