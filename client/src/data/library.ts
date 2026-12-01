/**
 * The signed-in user's library: which videos they liked or saved, which
 * channels they follow, and whether history is paused. The lists themselves
 * live on the server (/api/me); this keeps the ids so every Like, Save and
 * Subscribe button can draw itself without a request, and applies changes
 * optimistically, rolling back if the server says no.
 */
import type { LibrarySummaryDTO } from '@reelstack/shared'

export type LibraryList = 'watchLater' | 'liked' | 'subscriptions'
type Counts = LibrarySummaryDTO['counts']

export interface LibraryState {
  /** False until the first summary arrives for this user. */
  loaded: boolean
  liked: string[]
  watchLater: string[]
  subscriptions: string[]
  historyPaused: boolean
  counts: Counts
  /** Goes up when history is cleared, so pages showing it reload. */
  historyVersion: number
}

export const EMPTY_LIBRARY: LibraryState = Object.freeze({
  loaded: false,
  liked: [],
  watchLater: [],
  subscriptions: [],
  historyPaused: false,
  counts: { history: 0, liked: 0, watchLater: 0, subscriptions: 0 },
  historyVersion: 0,
}) as LibraryState

export interface LibraryApi {
  summary(): Promise<LibrarySummaryDTO>
  add(list: LibraryList, id: string): Promise<unknown>
  remove(list: LibraryList, id: string): Promise<unknown>
  progress(id: string, seconds: number): Promise<unknown>
  removeHistory(id: string): Promise<unknown>
  clearHistory(): Promise<unknown>
  pauseHistory(paused: boolean): Promise<unknown>
}

export function createLibraryStore(api: LibraryApi, onError: (error: unknown) => void) {
  let uid: string | null = null
  let state: LibraryState = EMPTY_LIBRARY
  /** Changes on every user switch; late answers for an earlier user are ignored. */
  let generation = 0
  const listeners = new Set<() => void>()
  /** One request at a time per button, so on → off → on reaches the server in order. */
  const queues = new Map<string, Promise<unknown>>()

  function set(next: LibraryState) {
    state = next
    listeners.forEach((l) => l())
  }

  function enqueue(key: string, send: () => Promise<unknown>): Promise<unknown> {
    const run = (queues.get(key) ?? Promise.resolve()).catch(() => {}).then(send)
    queues.set(key, run)
    void run.finally(() => queues.get(key) === run && queues.delete(key)).catch(() => {})
    return run
  }

  /** Sends a change already shown; undoes it (and reports why) if it fails. */
  function sync(key: string, send: () => Promise<unknown>, undo: () => void) {
    const gen = generation
    enqueue(key, send).catch((error: unknown) => {
      if (gen !== generation) return
      undo()
      onError(error)
    })
  }

  function withMember(s: LibraryState, list: LibraryList, id: string, on: boolean): LibraryState {
    const was = s[list].includes(id)
    if (was === on) return s
    const ids = on ? [id, ...s[list]] : s[list].filter((x) => x !== id)
    return { ...s, [list]: ids, counts: { ...s.counts, [list]: Math.max(0, s.counts[list] + (on ? 1 : -1)) } }
  }

  async function refresh() {
    if (!uid) return
    const gen = generation
    try {
      const summary = await api.summary()
      if (gen === generation) set({ ...state, ...summary, loaded: true })
    } catch {
      // Keep what's shown; the next focus or navigation tries again.
    }
  }

  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    /** Switch to this user (null when signed out) and load their library. */
    setUser(next: string | null) {
      if (next === uid) return
      uid = next
      generation += 1
      queues.clear()
      set(EMPTY_LIBRARY)
      void refresh()
    },
    refresh,
    /** Adds or removes; returns the new membership straight away. */
    toggle(list: LibraryList, id: string): boolean {
      const on = !state[list].includes(id)
      set(withMember(state, list, id, on))
      sync(
        `${list}:${id}`,
        () => (on ? api.add(list, id) : api.remove(list, id)),
        () => set(withMember(state, list, id, !on)),
      )
      return on
    },
    /** Where the player is; quietly dropped while history is paused or on failure. */
    recordProgress(id: string, seconds: number) {
      if (!uid || state.historyPaused) return
      void enqueue(`history:${id}`, () => api.progress(id, seconds)).catch(() => {})
    },
    removeFromHistory(id: string) {
      const before = state.counts.history
      set({ ...state, counts: { ...state.counts, history: Math.max(0, before - 1) } })
      sync(`history:${id}`, () => api.removeHistory(id), () => set({ ...state, counts: { ...state.counts, history: before } }))
    },
    clearHistory() {
      const before = state.counts.history
      set({ ...state, counts: { ...state.counts, history: 0 }, historyVersion: state.historyVersion + 1 })
      sync('history', () => api.clearHistory(), () => set({ ...state, counts: { ...state.counts, history: before }, historyVersion: state.historyVersion + 1 }))
    },
    setHistoryPaused(paused: boolean) {
      set({ ...state, historyPaused: paused })
      sync('history-paused', () => api.pauseHistory(paused), () => set({ ...state, historyPaused: !paused }))
    },
  }
}

export type LibraryStore = ReturnType<typeof createLibraryStore>
