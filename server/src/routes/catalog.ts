/**
 * Public discovery: the feed, popular, for-you, channels, search, related
 * videos and view counting. Everything here works signed out. Lists only
 * include LISTABLE videos (public, ready, not removed, owner not suspended).
 */
import {
    type ChannelPageDTO,
    type CursorPage,
    type Interest,
    LIBRARY_IDS_MAX,
    SEARCH_PAGE_SIZE,
    type SearchResultsDTO,
    type VideoSummaryDTO,
    can,
    cursorQuerySchema,
    feedQuerySchema,
    recordViewSchema,
    searchQuerySchema,
} from '@reelstack/shared';
import { type Request, type Response, Router } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';
import { Types, isValidObjectId } from 'mongoose';
import type { z } from 'zod';

import { verifyPlaybackToken } from '../auth/playbackToken.js';
import type { Config } from '../config.js';
import { afterCursor, decodeCursor, pageOf } from '../lib/cursor.js';
import type { Storage } from '../lib/storage.js';
import type { ViewCounter } from '../lib/views.js';
import { perIpLimiter } from '../middleware/rateLimits.js';
import { optionalAuth, requireAuth } from '../middleware/requireAuth.js';
import { fieldErrors, parseOr422, sendValidationErrors } from '../middleware/validate.js';
import { Subscription } from '../models/Subscription.js';
import { User } from '../models/User.js';
import { LISTABLE, Video, type VideoFields, toChannelDTO, toSummaryDTOs } from '../models/Video.js';
import { canWatch } from './playback.js';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const POPULAR_SIZE = 10;
const RELATED_SIZE = 8;
const NEWEST = { createdAt: -1, _id: -1 } as const;

function parseQuery<T extends z.ZodType>(schema: T, req: Request, res: Response): z.infer<T> | undefined {
    const result = schema.safeParse(req.query);
    if (!result.success) {
        sendValidationErrors(res, fieldErrors(result.error));
        return undefined;
    }
    return result.data;
}

export function createCatalogRouter(config: Config, storage: Storage, views: ViewCounter): Router {
    const router = Router();
    const viewer = optionalAuth(config);
    const notFound = (res: Response, what = 'Video') => void res.status(404).json({ message: `${what} not found.` });

    async function sendPage(res: Response, rows: VideoFields[], limit: number) {
        const { items, nextCursor } = pageOf(rows, limit, (v) => v.createdAt);
        const body: CursorPage<VideoSummaryDTO> = { items: await toSummaryDTOs(items, storage), nextCursor };
        res.json(body);
    }

    /** Newest first, optionally one category. */
    router.get('/feed', viewer, async (req, res) => {
        const q = parseQuery(feedQuerySchema, req, res);
        if (!q) return;
        const filter = { ...LISTABLE, ...(q.category && { category: q.category }), ...afterCursor(decodeCursor(q.cursor)) };
        await sendPage(res, await Video.find(filter).sort(NEWEST).limit(q.limit + 1).lean(), q.limit);
    });

    /** Most viewed in the last 30 days, topped up from all time on a quiet month. */
    router.get('/feed/popular', viewer, async (req, res) => {
        const q = parseQuery(feedQuerySchema.pick({ category: true }), req, res);
        if (!q) return;
        const base = { ...LISTABLE, ...(q.category && { category: q.category }) };
        const recent = await Video.find({ ...base, createdAt: { $gte: new Date(Date.now() - 30 * DAY_MS) } })
            .sort({ views: -1, ...NEWEST })
            .limit(POPULAR_SIZE)
            .lean();
        const more =
            recent.length < POPULAR_SIZE
                ? await Video.find({ ...base, _id: { $nin: recent.map((v) => v._id) } })
                      .sort({ views: -1, ...NEWEST })
                      .limit(POPULAR_SIZE - recent.length)
                      .lean()
                : [];
        res.json({ items: await toSummaryDTOs([...recent, ...more], storage) });
    });

    /** Newest in the topics the user picked at signup (or everything, if none). */
    router.get('/feed/for-you', requireAuth(config), async (req, res) => {
        const q = parseQuery(cursorQuerySchema, req, res);
        if (!q) return;
        const user = await User.findById(req.user!.id).select('interests').lean();
        const interests = (user?.interests ?? []) as Interest[];
        const filter = {
            ...LISTABLE,
            owner: { $ne: new Types.ObjectId(req.user!.id) },
            ...(interests.length && { category: { $in: interests } }),
            ...afterCursor(decodeCursor(q.cursor)),
        };
        await sendPage(res, await Video.find(filter).sort(NEWEST).limit(q.limit + 1).lean(), q.limit);
    });

    /** Newest from the channels the user subscribes to. */
    router.get('/feed/subscriptions', requireAuth(config), async (req, res) => {
        const q = parseQuery(cursorQuerySchema, req, res);
        if (!q) return;
        const subs = await Subscription.find({ subscriber: new Types.ObjectId(req.user!.id) })
            .sort({ createdAt: -1 })
            .limit(LIBRARY_IDS_MAX)
            .select('channel')
            .lean();
        if (subs.length === 0) {
            const empty: CursorPage<VideoSummaryDTO> = { items: [], nextCursor: null };
            return void res.json(empty);
        }
        const filter = { ...LISTABLE, owner: { $in: subs.map((s) => s.channel) }, ...afterCursor(decodeCursor(q.cursor)) };
        await sendPage(res, await Video.find(filter).sort(NEWEST).limit(q.limit + 1).lean(), q.limit);
    });

    /** A suspended channel is hidden from everyone but its owner and staff. */
    async function channelFor(req: Request, res: Response) {
        const { id } = req.params as { id: string };
        const user = isValidObjectId(id) ? await User.findById(id).select('name username avatarUrl bannedAt subscriberCount createdAt').lean() : null;
        const isOwner = req.user?.id === id;
        if (!user || (user.bannedAt && !isOwner && !can(req.user?.role, 'video:moderate'))) {
            notFound(res, 'Channel');
            return null;
        }
        // The owner also sees their unlisted videos on their own channel.
        const filter: Record<string, unknown> = isOwner
            ? { owner: user._id, status: 'ready', visibility: { $in: ['public', 'unlisted'] }, removedAt: null }
            : { ...LISTABLE, owner: user._id };
        return { user, isOwner, filter };
    }

    router.get('/channels/:id', viewer, async (req, res) => {
        const found = await channelFor(req, res);
        if (!found) return;
        const { user, isOwner, filter } = found;
        const body: ChannelPageDTO = {
            channel: toChannelDTO(user),
            videoCount: await Video.countDocuments(filter),
            subscriberCount: user.subscriberCount ?? 0,
            joinedAt: user.createdAt.toISOString(),
            isOwner,
            subscribed: !!req.user && !isOwner && (await Subscription.exists({ subscriber: req.user.id, channel: user._id })) !== null,
        };
        res.json(body);
    });

    router.get('/channels/:id/videos', viewer, async (req, res) => {
        const q = parseQuery(cursorQuerySchema, req, res);
        if (!q) return;
        const found = await channelFor(req, res);
        if (!found) return;
        const rows = await Video.find({ ...found.filter, ...afterCursor(decodeCursor(q.cursor)) })
            .sort(NEWEST)
            .limit(q.limit + 1)
            .lean();
        await sendPage(res, rows, q.limit);
    });

    /** Title and description words; title matches rank higher (index weights). */
    router.get('/search', perIpLimiter('search', 120, MINUTE_MS), viewer, async (req, res) => {
        const q = parseQuery(searchQuerySchema, req, res);
        if (!q) return;
        const rows = await Video.find({ ...LISTABLE, $text: { $search: q.q } }, { score: { $meta: 'textScore' } })
            .sort({ score: { $meta: 'textScore' }, ...NEWEST })
            .skip((q.page - 1) * SEARCH_PAGE_SIZE)
            .limit(SEARCH_PAGE_SIZE + 1)
            .lean();
        const body: SearchResultsDTO = {
            items: await toSummaryDTOs(rows.slice(0, SEARCH_PAGE_SIZE), storage),
            page: q.page,
            hasMore: rows.length > SEARCH_PAGE_SIZE,
        };
        res.json(body);
    });

    /** "Up next": same category first, then the newest of everything else. */
    router.get('/videos/:id/related', viewer, async (req, res) => {
        const { id } = req.params as { id: string };
        const video = isValidObjectId(id) ? await Video.findById(id).lean() : null;
        if (!video || video.status !== 'ready' || !canWatch(video, req.user ?? null)) return notFound(res);
        const same = video.category
            ? await Video.find({ ...LISTABLE, category: video.category, _id: { $ne: video._id } }).sort(NEWEST).limit(RELATED_SIZE).lean()
            : [];
        const rest =
            same.length < RELATED_SIZE
                ? await Video.find({ ...LISTABLE, _id: { $nin: [video._id, ...same.map((v) => v._id)] } })
                      .sort(NEWEST)
                      .limit(RELATED_SIZE - same.length)
                      .lean()
                : [];
        res.json({ items: await toSummaryDTOs([...same, ...rest], storage) });
    });

    /**
     * Counts a view. The playback token from the watch page proves the player
     * was opened for this video; the client sends this after ~10 s of play.
     */
    router.post('/videos/:id/view', perIpLimiter('view', 120, MINUTE_MS), async (req, res) => {
        const input = parseOr422(recordViewSchema, req.body, res);
        if (!input) return;
        const { id } = req.params as { id: string };
        let uid: string | null;
        try {
            uid = verifyPlaybackToken(input.token, id, config);
        } catch {
            return notFound(res);
        }
        const counted = await views.record(id, uid ? `u:${uid}` : `ip:${ipKeyGenerator(req.ip ?? 'unknown')}`);
        res.json({ counted });
    });

    return router;
}
