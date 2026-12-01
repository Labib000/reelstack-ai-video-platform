import type { LibrarySummaryDTO } from '@reelstack/shared'
import { describe, expect, it, vi } from 'vitest'

import { type LibraryApi, createLibraryStore } from './library'

const summary = (over: Partial<LibrarySummaryDTO> = {}): LibrarySummaryDTO => ({
  liked: [],
  watchLater: ['v1'],
  subscriptions: [],
  historyPaused: false,
  counts: { history: 2, liked: 0, watchLater: 1, subscriptions: 0 },
  ...over,
})

/** Lets the test decide when (and how) each request finishes. */
function deferred() {
  let resolve!: () => void
  let reject!: (e: unknown) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function setup(over: Partial<LibraryApi> = {}) {
  const api: LibraryApi = {
    summary: vi.fn(async () => summary()),
    add: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    progress: vi.fn(async () => {}),
    removeHistory: vi.fn(async () => {}),
    clearHistory: vi.fn(async () => {}),
    pauseHistory: vi.fn(async () => {}),
    ...over,
  }
  const onError = vi.fn()
  const store = createLibraryStore(api, onError)
  return { api, onError, store }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('library store', () => {
  it('loads the summary for the signed-in user and resets on sign-out', async () => {
    const { store } = setup()
    store.setUser('u1')
    expect(store.get().loaded).toBe(false)
    await flush()
    expect(store.get()).toMatchObject({ loaded: true, watchLater: ['v1'] })
    store.setUser(null)
    expect(store.get()).toMatchObject({ loaded: false, watchLater: [] })
  })

  it('toggles optimistically and keeps counts in step', async () => {
    const { store, api } = setup()
    store.setUser('u1')
    await flush()
    expect(store.toggle('liked', 'v2')).toBe(true)
    expect(store.get()).toMatchObject({ liked: ['v2'], counts: { liked: 1 } })
    expect(store.toggle('watchLater', 'v1')).toBe(false)
    expect(store.get()).toMatchObject({ watchLater: [], counts: { watchLater: 0 } })
    await flush()
    expect(api.add).toHaveBeenCalledWith('liked', 'v2')
    expect(api.remove).toHaveBeenCalledWith('watchLater', 'v1')
  })

  it('rolls back and reports when the server refuses', async () => {
    const failure = new Error('nope')
    const { store, onError } = setup({ add: vi.fn(async () => Promise.reject(failure)) })
    store.setUser('u1')
    await flush()
    store.toggle('subscriptions', 'c1')
    expect(store.get().subscriptions).toEqual(['c1'])
    await flush()
    expect(store.get()).toMatchObject({ subscriptions: [], counts: { subscriptions: 0 } })
    expect(onError).toHaveBeenCalledWith(failure)
  })

  it('sends rapid clicks on one button in order', async () => {
    const first = deferred()
    const calls: string[] = []
    const { store } = setup({
      add: vi.fn(async (_l, id) => {
        calls.push(`add ${id}`)
        return first.promise
      }),
      remove: vi.fn(async (_l, id) => {
        calls.push(`remove ${id}`)
      }),
    })
    store.setUser('u1')
    await flush()
    store.toggle('liked', 'v2')
    store.toggle('liked', 'v2')
    await flush()
    expect(calls).toEqual(['add v2'])
    first.resolve()
    await flush()
    expect(calls).toEqual(['add v2', 'remove v2'])
    expect(store.get().liked).toEqual([])
  })

  it('ignores answers that arrive after the user changed', async () => {
    const late = deferred()
    const { store, onError } = setup({ add: vi.fn(() => late.promise) })
    store.setUser('u1')
    await flush()
    store.toggle('liked', 'v2')
    store.setUser('u2')
    late.reject(new Error('late'))
    await flush()
    expect(onError).not.toHaveBeenCalled()
    expect(store.get().liked).toEqual([])
  })

  it('history: no progress while paused; clear bumps the version', async () => {
    const { store, api } = setup()
    store.setUser('u1')
    await flush()
    store.recordProgress('v1', 12)
    await flush()
    expect(api.progress).toHaveBeenCalledTimes(1)

    store.setHistoryPaused(true)
    store.recordProgress('v1', 20)
    await flush()
    expect(api.progress).toHaveBeenCalledTimes(1)
    expect(api.pauseHistory).toHaveBeenCalledWith(true)

    const version = store.get().historyVersion
    store.clearHistory()
    expect(store.get()).toMatchObject({ historyVersion: version + 1, counts: { history: 0 } })
  })
})
