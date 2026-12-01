import { Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { Like } from '../src/models/Like.js';
import { User } from '../src/models/User.js';
import { Video } from '../src/models/Video.js';
import { WatchHistory } from '../src/models/WatchHistory.js';
import { WatchLater } from '../src/models/WatchLater.js';
import { resumeAt } from '../src/routes/playback.js';
import { useTestApp } from './support/app.js';
import { auth, user as makeUser, video } from './support/factories.js';

const { app } = useTestApp();
const user = () => makeUser(app);
const ids = (res: request.Response) => (res.body.items as { video: { id: string } }[]).map((i) => i.video.id);

describe('likes', () => {
    it('counts each user once, however many times or how fast they click', async () => {
        const [owner, fan] = [await user(), await user()];
        const v = await video(owner.userId);
        const like = () => request(app).put(`/api/me/likes/${v._id}`).set(auth(fan.accessToken));

        const results = await Promise.all([like(), like(), like()]);
        expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
        expect((await like()).body).toEqual({ liked: true, likes: 1 });
        expect((await Video.findById(v._id).lean())!.likes).toBe(1);

        const unlike = () => request(app).delete(`/api/me/likes/${v._id}`).set(auth(fan.accessToken));
        expect((await unlike()).body).toEqual({ liked: false, likes: 0 });
        expect((await unlike()).body).toEqual({ liked: false, likes: 0 });
        expect((await Video.findById(v._id).lean())!.likes).toBe(0);
    });

    it("can't like what the user can't watch", async () => {
        const [owner, fan] = [await user(), await user()];
        for (const over of [{ visibility: 'private' }, { removedAt: new Date() }, { status: 'processing' }, { ownerSuspended: true }]) {
            const v = await video(owner.userId, over);
            expect((await request(app).put(`/api/me/likes/${v._id}`).set(auth(fan.accessToken))).status, JSON.stringify(over)).toBe(404);
        }
        expect((await request(app).put('/api/me/likes/nope').set(auth(fan.accessToken))).status).toBe(404);
        expect((await request(app).put(`/api/me/likes/${new Types.ObjectId()}`).set(auth(fan.accessToken))).status).toBe(404);
    });

    it('lists likes newest first, hiding videos that were taken down', async () => {
        const [owner, fan] = [await user(), await user()];
        const [a, b, c] = [await video(owner.userId), await video(owner.userId), await video(owner.userId)];
        for (const v of [a, b, c]) await request(app).put(`/api/me/likes/${v._id}`).set(auth(fan.accessToken));
        await Video.updateOne({ _id: b._id }, { removedAt: new Date() });

        const first = await request(app).get('/api/me/likes?limit=1').set(auth(fan.accessToken));
        expect(ids(first)).toEqual([c._id.toString()]);
        const rest = await request(app).get(`/api/me/likes?cursor=${first.body.nextCursor}`).set(auth(fan.accessToken));
        expect(ids(rest)).toEqual([a._id.toString()]);
        expect(rest.body.nextCursor).toBeNull();
    });
});

describe('watch later', () => {
    it('saves once and removes', async () => {
        const [owner, fan] = [await user(), await user()];
        const v = await video(owner.userId);
        await request(app).put(`/api/me/watch-later/${v._id}`).set(auth(fan.accessToken));
        await request(app).put(`/api/me/watch-later/${v._id}`).set(auth(fan.accessToken));
        expect(ids(await request(app).get('/api/me/watch-later').set(auth(fan.accessToken)))).toEqual([v._id.toString()]);

        expect((await request(app).delete(`/api/me/watch-later/${v._id}`).set(auth(fan.accessToken))).body).toEqual({ saved: false });
        expect(ids(await request(app).get('/api/me/watch-later').set(auth(fan.accessToken)))).toEqual([]);
    });

    it('keeps an unlisted video the user opened by link', async () => {
        const [owner, fan] = [await user(), await user()];
        const v = await video(owner.userId, { visibility: 'unlisted' });
        expect((await request(app).put(`/api/me/watch-later/${v._id}`).set(auth(fan.accessToken))).status).toBe(200);
        expect(ids(await request(app).get('/api/me/watch-later').set(auth(fan.accessToken)))).toEqual([v._id.toString()]);
    });
});

describe('history', () => {
    it('moves a rewatched video to the top and keeps where they stopped', async () => {
        const [owner, fan] = [await user(), await user()];
        const [a, b] = [await video(owner.userId), await video(owner.userId)];
        const watch = (id: unknown, progressSec: number) => request(app).put(`/api/me/history/${id}`).set(auth(fan.accessToken)).send({ progressSec });

        expect((await watch(a._id, 5)).status).toBe(204);
        await watch(b._id, 10);
        await watch(a._id, 30);
        const list = await request(app).get('/api/me/history').set(auth(fan.accessToken));
        expect(ids(list)).toEqual([a._id.toString(), b._id.toString()]);
        expect(list.body.items[0].progressSec).toBe(30);

        // Clamped to the video's length.
        await watch(b._id, 5000);
        expect((await WatchHistory.findOne({ video: b._id }).lean())!.progressSec).toBe(60);
    });

    it('stores nothing while paused, and remove and clear work', async () => {
        const [owner, fan] = [await user(), await user()];
        const [a, b] = [await video(owner.userId), await video(owner.userId)];
        const watch = (id: unknown) => request(app).put(`/api/me/history/${id}`).set(auth(fan.accessToken)).send({ progressSec: 12 });

        await watch(a._id);
        await watch(b._id);
        await request(app).delete(`/api/me/history/${a._id}`).set(auth(fan.accessToken));
        expect(ids(await request(app).get('/api/me/history').set(auth(fan.accessToken)))).toEqual([b._id.toString()]);
        await request(app).delete('/api/me/history').set(auth(fan.accessToken));
        expect(await WatchHistory.countDocuments()).toBe(0);

        expect((await request(app).put('/api/me/history/paused').set(auth(fan.accessToken)).send({ paused: true })).body).toEqual({ paused: true });
        await watch(a._id);
        expect(await WatchHistory.countDocuments()).toBe(0);
        expect((await request(app).get('/api/me/library').set(auth(fan.accessToken))).body.historyPaused).toBe(true);
    });

    it('rejects bad progress', async () => {
        const [owner, fan] = [await user(), await user()];
        const v = await video(owner.userId);
        expect((await request(app).put(`/api/me/history/${v._id}`).set(auth(fan.accessToken)).send({ progressSec: -1 })).status).toBe(422);
    });

    it('resumes only from the middle of a video', () => {
        expect(resumeAt(5, 600)).toBeNull();
        expect(resumeAt(120.7, 600)).toBe(120);
        expect(resumeAt(590, 600)).toBeNull();
        expect(resumeAt(0, 600)).toBeNull();
    });

    it('the watch page says where to resume, for that user only', async () => {
        const [owner, fan] = [await user(), await user()];
        const v = await video(owner.userId, { durationSec: 600 });
        await request(app).put(`/api/me/history/${v._id}`).set(auth(fan.accessToken)).send({ progressSec: 200 });
        expect((await request(app).get(`/api/videos/${v._id}/watch`).set(auth(fan.accessToken))).body.video.resumeAtSec).toBe(200);
        expect((await request(app).get(`/api/videos/${v._id}/watch`)).body.video.resumeAtSec).toBeNull();
    });
});

describe('subscriptions', () => {
    it('counts each subscriber once and shows the state on the channel page', async () => {
        const [creator, fan] = [await user(), await user()];
        const sub = () => request(app).put(`/api/me/subscriptions/${creator.userId}`).set(auth(fan.accessToken));
        await Promise.all([sub(), sub(), sub()]);
        expect((await sub()).body).toEqual({ subscribed: true, subscriberCount: 1 });

        const page = await request(app).get(`/api/channels/${creator.userId}`).set(auth(fan.accessToken));
        expect(page.body).toMatchObject({ subscribed: true, subscriberCount: 1 });
        expect((await request(app).get(`/api/channels/${creator.userId}`)).body.subscribed).toBe(false);

        const list = await request(app).get('/api/me/subscriptions').set(auth(fan.accessToken));
        expect(list.body.items.map((i: { channel: { id: string } }) => i.channel.id)).toEqual([creator.userId]);

        const unsub = () => request(app).delete(`/api/me/subscriptions/${creator.userId}`).set(auth(fan.accessToken));
        expect((await unsub()).body).toEqual({ subscribed: false, subscriberCount: 0 });
        expect((await unsub()).body).toEqual({ subscribed: false, subscriberCount: 0 });
    });

    it('refuses your own channel, unknown and suspended channels', async () => {
        const [me, banned] = [await user(), await user()];
        await User.updateOne({ _id: banned.userId }, { bannedAt: new Date() });
        expect((await request(app).put(`/api/me/subscriptions/${me.userId}`).set(auth(me.accessToken))).status).toBe(422);
        expect((await request(app).put(`/api/me/subscriptions/${new Types.ObjectId()}`).set(auth(me.accessToken))).status).toBe(404);
        expect((await request(app).put(`/api/me/subscriptions/${banned.userId}`).set(auth(me.accessToken))).status).toBe(404);
    });

    it('the subscriptions feed shows only listable videos from followed channels', async () => {
        const [followed, other, fan] = [await user(), await user(), await user()];
        await request(app).put(`/api/me/subscriptions/${followed.userId}`).set(auth(fan.accessToken));
        const shown = await video(followed.userId);
        await video(followed.userId, { visibility: 'unlisted' });
        await video(followed.userId, { visibility: 'private' });
        await video(other.userId);

        const feed = await request(app).get('/api/feed/subscriptions').set(auth(fan.accessToken));
        expect((feed.body.items as { id: string }[]).map((v) => v.id)).toEqual([shown._id.toString()]);
    });
});

describe('the library summary and cleanup', () => {
    it('returns the ids and counts the buttons need', async () => {
        const [owner, fan] = [await user(), await user()];
        const v = await video(owner.userId);
        await request(app).put(`/api/me/likes/${v._id}`).set(auth(fan.accessToken));
        await request(app).put(`/api/me/watch-later/${v._id}`).set(auth(fan.accessToken));
        await request(app).put(`/api/me/subscriptions/${owner.userId}`).set(auth(fan.accessToken));
        await request(app).put(`/api/me/history/${v._id}`).set(auth(fan.accessToken)).send({ progressSec: 3 });

        const res = await request(app).get('/api/me/library').set(auth(fan.accessToken));
        expect(res.body).toEqual({
            liked: [v._id.toString()],
            watchLater: [v._id.toString()],
            subscriptions: [owner.userId],
            historyPaused: false,
            counts: { history: 1, liked: 1, watchLater: 1, subscriptions: 1 },
        });
    });

    it('deleting a video removes it from everyone’s library', async () => {
        const [owner, fan] = [await user(), await user()];
        const v = await video(owner.userId);
        await request(app).put(`/api/me/likes/${v._id}`).set(auth(fan.accessToken));
        await request(app).put(`/api/me/watch-later/${v._id}`).set(auth(fan.accessToken));
        await request(app).put(`/api/me/history/${v._id}`).set(auth(fan.accessToken)).send({ progressSec: 3 });

        expect((await request(app).delete(`/api/videos/${v._id}`).set(auth(owner.accessToken))).status).toBe(204);
        expect([await Like.countDocuments(), await WatchLater.countDocuments(), await WatchHistory.countDocuments()]).toEqual([0, 0, 0]);
    });

    it('everything needs signing in', async () => {
        const id = new Types.ObjectId();
        const calls = [
            request(app).get('/api/me/library'),
            request(app).put(`/api/me/likes/${id}`),
            request(app).get('/api/me/likes'),
            request(app).put(`/api/me/watch-later/${id}`),
            request(app).put(`/api/me/history/${id}`).send({ progressSec: 1 }),
            request(app).delete('/api/me/history'),
            request(app).put(`/api/me/subscriptions/${id}`),
            request(app).get('/api/feed/subscriptions'),
        ];
        expect((await Promise.all(calls)).map((r) => r.status)).toEqual(calls.map(() => 401));
    });
});
