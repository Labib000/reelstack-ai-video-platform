import type { Role } from '@reelstack/shared';
import { Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { User } from '../src/models/User.js';
import { Video } from '../src/models/Video.js';
import { CSRF, registerUser, useTestApp } from './support/app.js';

const { app } = useTestApp();

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
let n = 0;

/** A finished video straight in the database (the pipeline is tested elsewhere). */
async function video(ownerId: string, over: Record<string, unknown> = {}) {
    n += 1;
    return Video.create({
        owner: new Types.ObjectId(ownerId),
        title: `Video ${n}`,
        description: '',
        category: 'Programming',
        status: 'ready',
        visibility: 'public',
        sourceKey: 's',
        partSize: 1,
        sizeBytes: 1,
        contentType: 'video/mp4',
        durationSec: 60,
        width: 640,
        height: 360,
        hlsPrefix: 'hls/x/',
        renditions: [360],
        ...over,
    });
}

async function user(role: Role = 'user') {
    const u = await registerUser(app);
    if (role !== 'user') await User.updateOne({ _id: u.userId }, { $set: { role } });
    return u;
}

const ids = (res: request.Response) => (res.body.items as { id: string }[]).map((v) => v.id);

/** Every public list a stranger could find a video in. */
async function everyList(videoId: string, ownerId: string, token?: string) {
    const get = (url: string) => (token ? request(app).get(url).set(auth(token)) : request(app).get(url));
    const [feed, popular, channel, search] = await Promise.all([
        get('/api/feed'),
        get('/api/feed/popular'),
        get(`/api/channels/${ownerId}/videos`),
        get('/api/search?q=secret'),
    ]);
    const other = await video(new Types.ObjectId().toString(), { title: 'unrelated' });
    const related = await get(`/api/videos/${other._id}/related`);
    return [feed, popular, channel, search, related].map((r) => ids(r).includes(videoId));
}

describe('what public lists show', () => {
    it('only lists ready, public, not removed videos from active accounts', async () => {
        const owner = await user();
        const other = await user();
        const cases: [string, Record<string, unknown>][] = [
            ['private', { visibility: 'private' }],
            ['unlisted', { visibility: 'unlisted' }],
            ['removed', { removedAt: new Date() }],
            ['processing', { status: 'processing' }],
            ['failed', { status: 'failed' }],
            ['suspended owner', { ownerSuspended: true }],
        ];
        for (const [label, over] of cases) {
            const v = await video(owner.userId, { title: `secret ${label}`, ...over });
            expect(await everyList(v._id.toString(), owner.userId, other.accessToken), label).toEqual([false, false, false, false, false]);
        }
        const visible = await video(owner.userId, { title: 'secret public' });
        expect(await everyList(visible._id.toString(), owner.userId)).toEqual([true, true, true, true, true]);
    });

    it('banning hides the channel and its videos, and unbanning brings them back', async () => {
        const admin = await user('admin');
        const owner = await user();
        const v = await video(owner.userId);
        const ban = await request(app).post(`/api/admin/users/${owner.userId}/ban`).set(auth(admin.accessToken)).send({ reason: 'Spam links everywhere' });
        expect(ban.status).toBe(200);
        expect(ids(await request(app).get('/api/feed'))).not.toContain(v._id.toString());
        expect((await request(app).get(`/api/channels/${owner.userId}`)).status).toBe(404);
        expect((await request(app).get(`/api/videos/${v._id}/watch`)).status).toBe(404);

        await request(app).post(`/api/admin/users/${owner.userId}/unban`).set(auth(admin.accessToken));
        expect(ids(await request(app).get('/api/feed'))).toContain(v._id.toString());
        expect((await request(app).get(`/api/videos/${v._id}/watch`)).status).toBe(200);
    });
});

describe('GET /api/feed', () => {
    it('pages through everything newest first, with no gaps or repeats on equal timestamps', async () => {
        const owner = await user();
        const same = new Date('2026-11-01T10:00:00Z');
        const made = [];
        for (let i = 0; i < 7; i++) made.push(await video(owner.userId, { createdAt: i < 5 ? same : new Date(same.getTime() + i * 1000) }));

        const seen: string[] = [];
        let cursor: string | null = null;
        do {
            const res: request.Response = await request(app).get(`/api/feed?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
            expect(res.status).toBe(200);
            seen.push(...ids(res));
            cursor = res.body.nextCursor;
        } while (cursor);

        expect(seen).toHaveLength(7);
        expect(new Set(seen).size).toBe(7);
        expect(seen.slice(0, 2)).toEqual([made[6]!._id.toString(), made[5]!._id.toString()]);
    });

    it('filters by category and rejects unknown ones', async () => {
        const owner = await user();
        const music = await video(owner.userId, { category: 'Music' });
        await video(owner.userId, { category: 'Food' });
        expect(ids(await request(app).get('/api/feed?category=Music'))).toEqual([music._id.toString()]);
        expect((await request(app).get('/api/feed?category=Gaming')).status).toBe(422);
    });

    it('returns cards with the channel filled in', async () => {
        const owner = await user();
        await video(owner.userId);
        const [card] = (await request(app).get('/api/feed')).body.items;
        expect(card.channel).toEqual({ id: owner.userId, name: 'Test User', handle: `@${owner.username}`, avatarUrl: null });
        expect(card).toMatchObject({ category: 'Programming', status: 'ready', visibility: 'public', durationSec: 60 });
    });
});

describe('GET /api/feed/popular and /for-you', () => {
    it('ranks by views and tops up from older videos', async () => {
        const owner = await user();
        const old = await video(owner.userId, { views: 1000, createdAt: new Date(Date.now() - 90 * 86_400_000) });
        const hot = await video(owner.userId, { views: 50 });
        const cold = await video(owner.userId, { views: 5 });
        expect(ids(await request(app).get('/api/feed/popular'))).toEqual([hot, cold, old].map((v) => v._id.toString()));
    });

    it('matches the signed-in user’s interests and leaves out their own videos', async () => {
        const me = await user(); // interests: ['Programming']
        const other = await user();
        const match = await video(other.userId, { category: 'Programming' });
        await video(other.userId, { category: 'Food' });
        await video(me.userId, { category: 'Programming' });
        expect((await request(app).get('/api/feed/for-you')).status).toBe(401);
        expect(ids(await request(app).get('/api/feed/for-you').set(auth(me.accessToken)))).toEqual([match._id.toString()]);
    });
});

describe('channels', () => {
    it('shows the channel and counts only what visitors can see', async () => {
        const owner = await user();
        await video(owner.userId);
        await video(owner.userId, { visibility: 'unlisted' });
        await video(owner.userId, { visibility: 'private' });

        const visitor = await request(app).get(`/api/channels/${owner.userId}`);
        expect(visitor.body).toMatchObject({ videoCount: 1, subscriberCount: 0, isOwner: false });
        expect(visitor.body.channel.handle).toBe(`@${owner.username}`);

        // The owner also sees unlisted ones on their own channel (never private ones).
        const self = await request(app).get(`/api/channels/${owner.userId}`).set(auth(owner.accessToken));
        expect(self.body).toMatchObject({ videoCount: 2, isOwner: true });
        expect(ids(await request(app).get(`/api/channels/${owner.userId}/videos`).set(auth(owner.accessToken)))).toHaveLength(2);
    });

    it('404s for unknown ids', async () => {
        expect((await request(app).get(`/api/channels/${new Types.ObjectId()}`)).status).toBe(404);
        expect((await request(app).get('/api/channels/nope')).status).toBe(404);
    });
});

describe('GET /api/search', () => {
    it('ranks title matches above description matches', async () => {
        const owner = await user();
        const inDescription = await video(owner.userId, { title: 'A talk', description: 'all about kubernetes operators' });
        const inTitle = await video(owner.userId, { title: 'Kubernetes operators in practice' });
        await video(owner.userId, { title: 'Sourdough at home' });
        const res = await request(app).get('/api/search?q=kubernetes');
        expect(res.status).toBe(200);
        expect(ids(res)).toEqual([inTitle._id.toString(), inDescription._id.toString()]);
        expect(res.body).toMatchObject({ page: 1, hasMore: false });
    });

    it('needs a real query', async () => {
        expect((await request(app).get('/api/search?q=a')).status).toBe(422);
        expect((await request(app).get('/api/search?q=hello&page=99')).status).toBe(422);
    });
});

describe('GET /api/videos/:id/related', () => {
    it('puts the same category first and never includes the video itself', async () => {
        const owner = await user();
        const current = await video(owner.userId, { category: 'Music' });
        const sameOld = await video(owner.userId, { category: 'Music', createdAt: new Date(Date.now() - 86_400_000) });
        const otherNew = await video(owner.userId, { category: 'Food' });
        expect(ids(await request(app).get(`/api/videos/${current._id}/related`))).toEqual([sameOld._id.toString(), otherNew._id.toString()]);
    });

    it('does not reveal anything about a private video', async () => {
        const owner = await user();
        const hidden = await video(owner.userId, { visibility: 'private' });
        expect((await request(app).get(`/api/videos/${hidden._id}/related`)).status).toBe(404);
        expect((await request(app).get(`/api/videos/${hidden._id}/related`).set(auth(owner.accessToken))).status).toBe(200);
    });
});

describe('uploads and edits', () => {
    it('lets the owner change the category', async () => {
        const owner = await user();
        const v = await video(owner.userId);
        const res = await request(app).patch(`/api/videos/${v._id}`).set(auth(owner.accessToken)).set(CSRF).send({ category: 'Science' });
        expect(res.status).toBe(200);
        expect(res.body.video.category).toBe('Science');
        expect((await request(app).patch(`/api/videos/${v._id}`).set(auth(owner.accessToken)).send({ category: 'Gaming' })).status).toBe(422);
    });
});

describe('GET /api/lookup', () => {
    it('keeps the order asked for and skips what the viewer can’t watch', async () => {
        const owner = await user();
        const [a, b] = [await video(owner.userId), await video(owner.userId)];
        const hidden = await video(owner.userId, { visibility: 'private' });
        const list = `${b._id},${hidden._id},nope,${a._id}`;
        expect(ids(await request(app).get(`/api/lookup?ids=${list}`))).toEqual([b._id.toString(), a._id.toString()]);
        expect(ids(await request(app).get(`/api/lookup?ids=${list}`).set(auth(owner.accessToken)))).toHaveLength(3);
    });
});
