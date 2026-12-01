import { z } from 'zod';

import type { ChannelDTO, VideoSummaryDTO } from './video.js';

/**
 * The signed-in user's library (Phase 4b): likes, Watch later, history and
 * subscriptions, all under /api/me.
 */

/** How many ids per list GET /api/me/library returns (the newest). */
export const LIBRARY_IDS_MAX = 1000;

/**
 * GET /api/me/library: what the client needs to draw every Like, Save and
 * Subscribe button without asking per video.
 */
export interface LibrarySummaryDTO {
    liked: string[];
    watchLater: string[];
    /** Channel (user) ids. */
    subscriptions: string[];
    historyPaused: boolean;
    counts: { history: number; liked: number; watchLater: number; subscriptions: number };
}

/** PUT /api/me/history/:videoId */
export const historyProgressSchema = z.object({
    progressSec: z.number().min(0).max(86_400),
});
export type HistoryProgress = z.infer<typeof historyProgressSchema>;

/** PUT /api/me/history/paused */
export const historyPausedSchema = z.object({ paused: z.boolean() });

/** GET /api/me/history */
export interface HistoryItemDTO {
    video: VideoSummaryDTO;
    watchedAt: string;
    /** Where playback was last seen, in seconds. */
    progressSec: number;
}

/** GET /api/me/likes and /api/me/watch-later */
export interface SavedItemDTO {
    video: VideoSummaryDTO;
    savedAt: string;
}

/** GET /api/me/subscriptions */
export interface SubscriptionDTO {
    channel: ChannelDTO;
    subscribedAt: string;
}

/** PUT/DELETE /api/me/likes/:videoId */
export interface LikeResultDTO {
    liked: boolean;
    likes: number;
}

/** PUT/DELETE /api/me/subscriptions/:channelId */
export interface SubscribeResultDTO {
    subscribed: boolean;
    subscriberCount: number;
}
