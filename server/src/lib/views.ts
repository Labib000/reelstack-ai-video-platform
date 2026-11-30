/**
 * View counting. A view counts once per viewer (user id, or IP when signed
 * out) per video per 30 minutes. Counted views wait in a Redis hash and the
 * worker adds them to MongoDB in one batch every 30 s, so a popular video
 * doesn't turn every play into a write on the same document.
 *
 * Without Redis (or while it's down) views go straight to MongoDB with no
 * de-duplication: counts may run a little high, but nothing breaks.
 */
import type { Redis } from 'ioredis';
import { Types } from 'mongoose';

import { Video } from '../models/Video.js';
import { redisFallback, withRedis } from './redis.js';

export const VIEW_WINDOW_SEC = 30 * 60;
const PENDING = 'views:pending';

export interface ViewCounter {
    /** True when this counted as a new view. */
    record(videoId: string, viewerKey: string): Promise<boolean>;
    /** Moves waiting views into MongoDB; returns how many videos changed. */
    flush(): Promise<number>;
}

async function addToVideos(counts: Map<string, number>): Promise<number> {
    const ops = [...counts]
        .filter(([id, n]) => Types.ObjectId.isValid(id) && n > 0)
        .map(([id, n]) => ({ updateOne: { filter: { _id: new Types.ObjectId(id) }, update: { $inc: { views: n } } } }));
    if (ops.length) await Video.bulkWrite(ops, { ordered: false });
    return ops.length;
}

export class RedisViewCounter implements ViewCounter {
    async record(videoId: string, viewerKey: string): Promise<boolean> {
        try {
            return await withRedis('views.record', async (redis) => {
                const fresh = await redis.set(`view:${videoId}:${viewerKey}`, '1', 'EX', VIEW_WINDOW_SEC, 'NX');
                if (fresh !== 'OK') return false;
                await redis.hincrby(PENDING, videoId, 1);
                return true;
            });
        } catch (error) {
            redisFallback('views', error);
            await Video.updateOne({ _id: videoId }, { $inc: { views: 1 } });
            return true;
        }
    }

    async flush(): Promise<number> {
        return withRedis('views.flush', async (redis: Redis) => {
            // Rename first: views arriving during the flush land in a fresh hash.
            const batch = `views:flushing:${Date.now()}:${Math.random().toString(36).slice(2)}`;
            try {
                await redis.rename(PENDING, batch);
            } catch (error) {
                if (String((error as Error).message).includes('no such key')) return 0;
                throw error;
            }
            const raw = await redis.hgetall(batch);
            const changed = await addToVideos(new Map(Object.entries(raw).map(([id, n]) => [id, Number(n)])));
            await redis.del(batch);
            return changed;
        });
    }
}

/** Tests: the same rules, kept in memory. `now` can be moved to test the window. */
export class MemoryViewCounter implements ViewCounter {
    readonly seen = new Map<string, number>();
    readonly pending = new Map<string, number>();
    now = () => Date.now();

    async record(videoId: string, viewerKey: string): Promise<boolean> {
        const key = `${videoId}:${viewerKey}`;
        if ((this.seen.get(key) ?? 0) > this.now()) return false;
        this.seen.set(key, this.now() + VIEW_WINDOW_SEC * 1000);
        this.pending.set(videoId, (this.pending.get(videoId) ?? 0) + 1);
        return true;
    }

    async flush(): Promise<number> {
        const batch = new Map(this.pending);
        this.pending.clear();
        return addToVideos(batch);
    }
}
