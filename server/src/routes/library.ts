/**
 * The signed-in user's library under /api/me: likes, Watch later, history and
 * subscriptions. Adds and removes are idempotent, and the denormalised counts
 * (Video.likes, User.subscriberCount) only move when a row really appeared or
 * disappeared, so double clicks and races can't skew them.
 */
import {
    type CursorPage,
    type HistoryItemDTO,
    LIBRARY_IDS_MAX,
    type LibrarySummaryDTO,
    type LikeResultDTO,
    type Role,
    type SavedItemDTO,
    type SubscribeResultDTO,
    type SubscriptionDTO,
    type VideoSummaryDTO,
    cursorQuerySchema,
    historyPausedSchema,
    historyProgressSchema,
} from '@reelstack/shared';
import { type Request, type Response, Router } from 'express';
import { Types, isValidObjectId } from 'mongoose';

import type { Config } from '../config.js';
import { afterCursor, decodeCursor, pageOf } from '../lib/cursor.js';
import type { Storage } from '../lib/storage.js';
import { perUserLimiter } from '../middleware/rateLimits.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { fieldErrors, parseOr422, sendValidationErrors } from '../middleware/validate.js';
import { Like } from '../models/Like.js';
import { Subscription } from '../models/Subscription.js';
import { User } from '../models/User.js';
import { Video, toChannelDTO, toSummaryDTOs } from '../models/Video.js';
import { WatchHistory } from '../models/WatchHistory.js';
import { WatchLater } from '../models/WatchLater.js';
import { canWatch } from './playback.js';

const MINUTE_MS = 60_000;
const NEWEST = { createdAt: -1, _id: -1 } as const;

type Viewer = { id: string; role: Role };
type VideoRow = { _id: Types.ObjectId; video: Types.ObjectId };

/** A duplicate-key error: a parallel request inserted the same row first. */
const isDuplicate = (error: unknown) => (error as { code?: number })?.code === 11000;

/**
 * Inserts the row unless it exists. True only for the request that created
 * it, which is the one that moves the counter.
 */
async function insertOnce(
    model: { updateOne: (filter: object, update: object, options: { upsert: true }) => PromiseLike<{ upsertedCount: number }> },
    key: Record<string, Types.ObjectId>,
): Promise<boolean> {
    try {
        const result = await model.updateOne(key, { $setOnInsert: key }, { upsert: true });
        return result.upsertedCount === 1;
    } catch (error) {
        if (isDuplicate(error)) return false;
        throw error;
    }
}

export function createLibraryRouter(config: Config, storage: Storage): Router {
    const router = Router();
    router.use(requireAuth(config));

    const toggles = perUserLimiter('library-toggle', 120, MINUTE_MS);
    const progress = perUserLimiter('history-progress', 120, MINUTE_MS);
    const notFound = (res: Response, what = 'Video') => void res.status(404).json({ message: `${what} not found.` });
    const me = (req: Request) => new Types.ObjectId(req.user!.id);

    function idParam(req: Request, res: Response, name: string, what: string): Types.ObjectId | null {
        const id = (req.params as Record<string, string>)[name]!;
        if (!isValidObjectId(id)) {
            notFound(res, what);
            return null;
        }
        return new Types.ObjectId(id);
    }

    /** A video the user may add to their library: ready and watchable by them. */
    async function watchableVideo(req: Request, res: Response) {
        const id = idParam(req, res, 'videoId', 'Video');
        if (!id) return null;
        const video = await Video.findById(id).lean();
        if (!video || video.status !== 'ready' || !canWatch(video, req.user!)) {
            notFound(res);
            return null;
        }
        return video;
    }

    function cursorQuery(req: Request, res: Response) {
        const result = cursorQuerySchema.safeParse(req.query);
        if (!result.success) {
            sendValidationErrors(res, fieldErrors(result.error));
            return undefined;
        }
        return result.data;
    }

    /**
     * One page of rows that point at videos, as cards. Videos the user can no
     * longer watch (removed, made private, suspended owner) are left out; their
     * rows stay, so they come back if the video does.
     */
    async function videoPage<R extends VideoRow, T>(
        rows: R[],
        limit: number,
        dateOf: (row: R) => Date,
        viewer: Viewer,
        build: (row: R, video: VideoSummaryDTO) => T,
    ): Promise<CursorPage<T>> {
        const { items, nextCursor } = pageOf(rows, limit, dateOf);
        const videos = items.length ? await Video.find({ _id: { $in: items.map((r) => r.video) }, status: 'ready' }).lean() : [];
        const summaries = await toSummaryDTOs(
            videos.filter((v) => canWatch(v, viewer)),
            storage,
        );
        const byId = new Map(summaries.map((s) => [s.id, s]));
        return {
            items: items.flatMap((row) => {
                const video = byId.get(row.video.toString());
                return video ? [build(row, video)] : [];
            }),
            nextCursor,
        };
    }

    // ── Summary ──────────────────────────────────────────────────────────

    router.get('/library', async (req, res) => {
        const user = me(req);
        const [liked, later, subs, account, history, likedCount, laterCount, subsCount] = await Promise.all([
            Like.find({ user }).sort(NEWEST).limit(LIBRARY_IDS_MAX).select('video').lean(),
            WatchLater.find({ user }).sort(NEWEST).limit(LIBRARY_IDS_MAX).select('video').lean(),
            Subscription.find({ subscriber: user }).sort(NEWEST).limit(LIBRARY_IDS_MAX).select('channel').lean(),
            User.findById(user).select('historyPaused').lean(),
            WatchHistory.countDocuments({ user }),
            Like.countDocuments({ user }),
            WatchLater.countDocuments({ user }),
            Subscription.countDocuments({ subscriber: user }),
        ]);
        const body: LibrarySummaryDTO = {
            liked: liked.map((r) => r.video.toString()),
            watchLater: later.map((r) => r.video.toString()),
            subscriptions: subs.map((r) => r.channel.toString()),
            historyPaused: account?.historyPaused ?? false,
            counts: { history, liked: likedCount, watchLater: laterCount, subscriptions: subsCount },
        };
        res.set('Cache-Control', 'no-store').json(body);
    });

    // ── Likes ────────────────────────────────────────────────────────────

    router.put('/likes/:videoId', toggles, async (req, res) => {
        const video = await watchableVideo(req, res);
        if (!video) return;
        const created = await insertOnce(Like, { user: me(req), video: video._id });
        const updated = created ? await Video.findByIdAndUpdate(video._id, { $inc: { likes: 1 } }, { returnDocument: 'after' }).select('likes').lean() : video;
        const body: LikeResultDTO = { liked: true, likes: updated?.likes ?? 0 };
        res.json(body);
    });

    router.delete('/likes/:videoId', toggles, async (req, res) => {
        const id = idParam(req, res, 'videoId', 'Video');
        if (!id) return;
        const { deletedCount } = await Like.deleteOne({ user: me(req), video: id });
        const video = deletedCount
            ? await Video.findOneAndUpdate({ _id: id, likes: { $gt: 0 } }, { $inc: { likes: -1 } }, { returnDocument: 'after' }).select('likes').lean()
            : await Video.findById(id).select('likes').lean();
        const body: LikeResultDTO = { liked: false, likes: video?.likes ?? 0 };
        res.json(body);
    });

    router.get('/likes', async (req, res) => {
        const q = cursorQuery(req, res);
        if (!q) return;
        const rows = await Like.find({ user: me(req), ...afterCursor(decodeCursor(q.cursor)) })
            .sort(NEWEST)
            .limit(q.limit + 1)
            .lean();
        const body: CursorPage<SavedItemDTO> = await videoPage(rows, q.limit, (r) => r.createdAt, req.user!, (r, video) => ({
            video,
            savedAt: r.createdAt.toISOString(),
        }));
        res.json(body);
    });

    // ── Watch later ──────────────────────────────────────────────────────

    router.put('/watch-later/:videoId', toggles, async (req, res) => {
        const video = await watchableVideo(req, res);
        if (!video) return;
        await insertOnce(WatchLater, { user: me(req), video: video._id });
        res.json({ saved: true });
    });

    router.delete('/watch-later/:videoId', toggles, async (req, res) => {
        const id = idParam(req, res, 'videoId', 'Video');
        if (!id) return;
        await WatchLater.deleteOne({ user: me(req), video: id });
        res.json({ saved: false });
    });

    router.get('/watch-later', async (req, res) => {
        const q = cursorQuery(req, res);
        if (!q) return;
        const rows = await WatchLater.find({ user: me(req), ...afterCursor(decodeCursor(q.cursor)) })
            .sort(NEWEST)
            .limit(q.limit + 1)
            .lean();
        const body: CursorPage<SavedItemDTO> = await videoPage(rows, q.limit, (r) => r.createdAt, req.user!, (r, video) => ({
            video,
            savedAt: r.createdAt.toISOString(),
        }));
        res.json(body);
    });

    // ── History ──────────────────────────────────────────────────────────

    // Before /history/:videoId, which would otherwise match "paused".
    router.put('/history/paused', toggles, async (req, res) => {
        const input = parseOr422(historyPausedSchema, req.body, res);
        if (!input) return;
        await User.updateOne({ _id: me(req) }, { $set: { historyPaused: input.paused } });
        res.json({ paused: input.paused });
    });

    /** The player reports where it is every few seconds; paused history ignores it. */
    router.put('/history/:videoId', progress, async (req, res) => {
        const input = parseOr422(historyProgressSchema, req.body, res);
        if (!input) return;
        const video = await watchableVideo(req, res);
        if (!video) return;
        const account = await User.findById(me(req)).select('historyPaused').lean();
        if (!account?.historyPaused) {
            const progressSec = Math.min(input.progressSec, video.durationSec ?? input.progressSec);
            await WatchHistory.updateOne({ user: me(req), video: video._id }, { $set: { watchedAt: new Date(), progressSec } }, { upsert: true });
        }
        res.status(204).end();
    });

    router.delete('/history/:videoId', async (req, res) => {
        const id = idParam(req, res, 'videoId', 'Video');
        if (!id) return;
        await WatchHistory.deleteOne({ user: me(req), video: id });
        res.status(204).end();
    });

    router.delete('/history', async (req, res) => {
        await WatchHistory.deleteMany({ user: me(req) });
        res.status(204).end();
    });

    router.get('/history', async (req, res) => {
        const q = cursorQuery(req, res);
        if (!q) return;
        const rows = await WatchHistory.find({ user: me(req), ...afterCursor(decodeCursor(q.cursor), 'watchedAt') })
            .sort({ watchedAt: -1, _id: -1 })
            .limit(q.limit + 1)
            .lean();
        const body: CursorPage<HistoryItemDTO> = await videoPage(rows, q.limit, (r) => r.watchedAt, req.user!, (r, video) => ({
            video,
            watchedAt: r.watchedAt.toISOString(),
            progressSec: r.progressSec ?? 0,
        }));
        res.json(body);
    });

    // ── Subscriptions ────────────────────────────────────────────────────

    router.put('/subscriptions/:channelId', toggles, async (req, res) => {
        const channel = idParam(req, res, 'channelId', 'Channel');
        if (!channel) return;
        if (channel.equals(me(req))) {
            sendValidationErrors(res, { channel: "You can't subscribe to your own channel." });
            return;
        }
        const owner = await User.findById(channel).select('bannedAt subscriberCount').lean();
        if (!owner || owner.bannedAt) return notFound(res, 'Channel');
        const created = await insertOnce(Subscription, { subscriber: me(req), channel });
        const updated = created
            ? await User.findByIdAndUpdate(channel, { $inc: { subscriberCount: 1 } }, { returnDocument: 'after' }).select('subscriberCount').lean()
            : owner;
        const body: SubscribeResultDTO = { subscribed: true, subscriberCount: updated?.subscriberCount ?? 0 };
        res.json(body);
    });

    router.delete('/subscriptions/:channelId', toggles, async (req, res) => {
        const channel = idParam(req, res, 'channelId', 'Channel');
        if (!channel) return;
        const { deletedCount } = await Subscription.deleteOne({ subscriber: me(req), channel });
        const owner = deletedCount
            ? await User.findOneAndUpdate({ _id: channel, subscriberCount: { $gt: 0 } }, { $inc: { subscriberCount: -1 } }, { returnDocument: 'after' })
                  .select('subscriberCount')
                  .lean()
            : await User.findById(channel).select('subscriberCount').lean();
        const body: SubscribeResultDTO = { subscribed: false, subscriberCount: owner?.subscriberCount ?? 0 };
        res.json(body);
    });

    /** Channels the user follows, newest first. Suspended channels are left out. */
    router.get('/subscriptions', async (req, res) => {
        const q = cursorQuery(req, res);
        if (!q) return;
        const rows = await Subscription.find({ subscriber: me(req), ...afterCursor(decodeCursor(q.cursor)) })
            .sort(NEWEST)
            .limit(q.limit + 1)
            .lean();
        const { items, nextCursor } = pageOf(rows, q.limit, (r) => r.createdAt);
        const owners = items.length
            ? await User.find({ _id: { $in: items.map((r) => r.channel) }, bannedAt: null }).select('name username avatarUrl').lean()
            : [];
        const byId = new Map(owners.map((o) => [o._id.toString(), toChannelDTO(o)]));
        const body: CursorPage<SubscriptionDTO> = {
            items: items.flatMap((r) => {
                const channel = byId.get(r.channel.toString());
                return channel ? [{ channel, subscribedAt: r.createdAt.toISOString() }] : [];
            }),
            nextCursor,
        };
        res.json(body);
    });

    return router;
}
