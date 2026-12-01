import type { CursorPage, HistoryItemDTO, LibrarySummaryDTO, LikeResultDTO, SavedItemDTO, SubscribeResultDTO, SubscriptionDTO, VideoSummaryDTO } from '@reelstack/shared'

import { api } from './http'

type Page = { cursor?: string | null; limit?: number }
const params = ({ cursor, limit }: Page = {}) => ({ ...(cursor && { cursor }), ...(limit && { limit }) })

export const fetchLibrary = () => api.get<LibrarySummaryDTO>('/me/library').then((r) => r.data)

export const likeVideo = (id: string) => api.put<LikeResultDTO>(`/me/likes/${id}`).then((r) => r.data)
export const unlikeVideo = (id: string) => api.delete<LikeResultDTO>(`/me/likes/${id}`).then((r) => r.data)
export const fetchLiked = (page: Page, signal?: AbortSignal) => api.get<CursorPage<SavedItemDTO>>('/me/likes', { params: params(page), signal }).then((r) => r.data)

export const saveForLater = (id: string) => api.put(`/me/watch-later/${id}`)
export const unsaveForLater = (id: string) => api.delete(`/me/watch-later/${id}`)
export const fetchWatchLater = (page: Page, signal?: AbortSignal) => api.get<CursorPage<SavedItemDTO>>('/me/watch-later', { params: params(page), signal }).then((r) => r.data)

export const recordProgress = (id: string, progressSec: number) => api.put(`/me/history/${id}`, { progressSec })
export const removeFromHistory = (id: string) => api.delete(`/me/history/${id}`)
export const clearHistory = () => api.delete('/me/history')
export const pauseHistory = (paused: boolean) => api.put('/me/history/paused', { paused })
export const fetchHistory = (page: Page, signal?: AbortSignal) => api.get<CursorPage<HistoryItemDTO>>('/me/history', { params: params(page), signal }).then((r) => r.data)

export const subscribe = (channelId: string) => api.put<SubscribeResultDTO>(`/me/subscriptions/${channelId}`).then((r) => r.data)
export const unsubscribe = (channelId: string) => api.delete<SubscribeResultDTO>(`/me/subscriptions/${channelId}`).then((r) => r.data)
export const fetchSubscriptions = (page: Page, signal?: AbortSignal) => api.get<CursorPage<SubscriptionDTO>>('/me/subscriptions', { params: params(page), signal }).then((r) => r.data)
export const fetchSubscriptionFeed = (page: Page, signal?: AbortSignal) =>
  api.get<CursorPage<VideoSummaryDTO>>('/feed/subscriptions', { params: params(page), signal }).then((r) => r.data)
