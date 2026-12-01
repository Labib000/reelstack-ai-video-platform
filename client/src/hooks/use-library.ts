import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

import { apiError } from '@/api/http'
import * as libraryApi from '@/api/library'
import { useAuth } from '@/auth/context'
import { EMPTY_LIBRARY, type LibraryList, createLibraryStore } from '@/data/library'

const ADD = { liked: libraryApi.likeVideo, watchLater: libraryApi.saveForLater, subscriptions: libraryApi.subscribe }
const REMOVE = { liked: libraryApi.unlikeVideo, watchLater: libraryApi.unsaveForLater, subscriptions: libraryApi.unsubscribe }

export const library = createLibraryStore(
  {
    summary: libraryApi.fetchLibrary,
    add: (list, id) => ADD[list](id),
    remove: (list, id) => REMOVE[list](id),
    progress: libraryApi.recordProgress,
    removeHistory: libraryApi.removeFromHistory,
    clearHistory: libraryApi.clearHistory,
    pauseHistory: libraryApi.pauseHistory,
  },
  (error) => toast.error(apiError(error).message),
)

// Coming back to the tab picks up changes made on another device or tab.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void library.refresh())
}

const PROMPTS: Record<LibraryList, string> = {
  watchLater: 'Log in to save videos for later',
  liked: 'Log in to like videos',
  subscriptions: 'Log in to subscribe to channels',
}

/**
 * The signed-in user's library, plus actions. For guests the state is empty
 * and actions show a "Log in" prompt instead (history is simply not kept).
 */
export function useLibrary() {
  const { user } = useAuth()
  const uid = user?.id ?? null
  const navigate = useNavigate()
  const location = useLocation()

  useEffect(() => library.setUser(uid), [uid])
  const state = useSyncExternalStore(library.subscribe, () => (uid ? library.get() : EMPTY_LIBRARY))

  const promptLogin = useCallback(
    (message: string) =>
      toast(message, {
        action: {
          label: 'Log in',
          onClick: () => navigate(`/login?next=${encodeURIComponent(location.pathname + location.search)}`),
        },
      }),
    [navigate, location.pathname, location.search],
  )

  return useMemo(
    () => ({
      signedIn: uid !== null,
      uid,
      /** The "Log in to …" toast, for other signed-in-only actions. */
      promptLogin,
      state,
      has: (list: LibraryList, id: string) => state[list].includes(id),
      toggle(list: LibraryList, id: string): boolean | null {
        if (!uid) {
          promptLogin(PROMPTS[list])
          return null
        }
        return library.toggle(list, id)
      },
      recordProgress: (id: string, seconds: number) => uid && library.recordProgress(id, seconds),
      removeFromHistory: (id: string) => uid && library.removeFromHistory(id),
      clearHistory: () => uid && library.clearHistory(),
      setHistoryPaused: (paused: boolean) => uid && library.setHistoryPaused(paused),
    }),
    [uid, state, promptLogin],
  )
}
