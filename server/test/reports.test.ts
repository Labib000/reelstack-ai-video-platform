import { Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { AuditLog } from '../src/models/AuditLog.js';
import { Comment } from '../src/models/Comment.js';
import { Report } from '../src/models/Report.js';
import { Video } from '../src/models/Video.js';
import { CSRF, useTestApp } from './support/app.js';
import { auth, user as makeUser, video } from './support/factories.js';

const { app } = useTestApp();
const user = (role?: Parameters<typeof makeUser>[1]) => makeUser(app, role);

const report = (token: string, body: Record<string, unknown>) => request(app).post('/api/reports').set(auth(token)).send(body);
const queue = (token: string, query = '') => request(app).get(`/api/admin/reports${query}`).set(auth(token));
const resolve = (token: string, body: Record<string, unknown>) => request(app).post('/api/admin/reports/resolve').set(auth(token)).send(body);
const comment = async (token: string, videoId: unknown, body = 'a comment', parentId?: string) =>
    (await request(app).post(`/api/videos/${videoId}/comments`).set(auth(token)).send({ body, parentId })).body.comment.id as string;

describe('reporting', () => {
    it('reports a video once per user while it is open', async () => {
        const [owner, fan] = [await user(), await user()];
        const v = await video(owner.userId);
        const first = await report(fan.accessToken, { kind: 'video', targetId: v._id.toString(), reason: 'spam' });
        expect(first.status).toBe(201);
        expect(first.body).toEqual({ reported: true, alreadyReported: false });

        const again = await report(fan.accessToken, { kind: 'video', targetId: v._id.toString(), reason: 'hate' });
        expect(again.status).toBe(200);
        expect(again.body.alreadyReported).toBe(true);
        expect(await Report.countDocuments()).toBe(1);
    });

    it('can report again after a moderator dismissed it', async () => {
        const [owner, fan, mod] = [await user(), await user(), await user('moderator')];
        const v = await video(owner.userId);
        const body = { kind: 'video', targetId: v._id.toString(), reason: 'spam' };
        await report(fan.accessToken, body);
        await resolve(mod.accessToken, { kind: 'video', targetId: v._id.toString(), action: 'dismiss' });
        expect((await report(fan.accessToken, body)).status).toBe(201);
        expect(await Report.countDocuments({ status: 'open' })).toBe(1);
    });

    it('validates the reason and details', async () => {
        const [owner, fan] = [await user(), await user()];
        const id = (await video(owner.userId))._id.toString();
        expect((await report(fan.accessToken, { kind: 'video', targetId: id, reason: 'nope' })).status).toBe(422);
        const other = await report(fan.accessToken, { kind: 'video', targetId: id, reason: 'other' });
        expect(other.status).toBe(422);
        expect(other.body.errors.details).toBeDefined();
        expect((await report(fan.accessToken, { kind: 'video', targetId: id, reason: 'other', details: 'Uses my artwork' })).status).toBe(201);
        expect((await report(fan.accessToken, { kind: 'video', targetId: 'bad', reason: 'spam' })).status).toBe(422);
    });

    it('refuses your own content, and what you can’t see', async () => {
        const [owner, fan] = [await user(), await user()];
        const v = await video(owner.userId);
        expect((await report(owner.accessToken, { kind: 'video', targetId: v._id.toString(), reason: 'spam' })).status).toBe(422);
        const mine = await comment(fan.accessToken, v._id);
        expect((await report(fan.accessToken, { kind: 'comment', targetId: mine, reason: 'spam' })).status).toBe(422);

        const hidden = await video(owner.userId, { visibility: 'private' });
        expect((await report(fan.accessToken, { kind: 'video', targetId: hidden._id.toString(), reason: 'spam' })).status).toBe(404);
        expect((await report(fan.accessToken, { kind: 'comment', targetId: new Types.ObjectId().toString(), reason: 'spam' })).status).toBe(404);
        expect((await request(app).post('/api/reports').send({ kind: 'video', targetId: v._id.toString(), reason: 'spam' })).status).toBe(401);
    });

    it('rate-limits a burst of reports', async () => {
        const [owner, fan] = [await user(), await user()];
        const statuses: number[] = [];
        for (let i = 0; i < 11; i++) {
            const v = await video(owner.userId);
            statuses.push((await report(fan.accessToken, { kind: 'video', targetId: v._id.toString(), reason: 'spam' })).status);
        }
        expect(statuses.slice(0, 10).every((s) => s === 201)).toBe(true);
        expect(statuses.at(-1)).toBe(429);
    });
});

describe('the queue', () => {
    it('groups reports on one item into a case, most reported first', async () => {
        const [owner, a, b, c, mod] = [await user(), await user(), await user(), await user(), await user('moderator')];
        const [busy, quiet] = [await video(owner.userId), await video(owner.userId)];
        for (const [u, reason] of [[a, 'spam'], [b, 'spam'], [c, 'hate']] as const) {
            await report(u.accessToken, { kind: 'video', targetId: busy._id.toString(), reason, details: `from ${u.username}` });
        }
        const cid = await comment(owner.accessToken, quiet._id, 'rude words');
        await report(a.accessToken, { kind: 'comment', targetId: cid, reason: 'harassment' });

        const res = await queue(mod.accessToken);
        expect(res.status).toBe(200);
        expect(res.body.total).toBe(2);
        const [top, next] = res.body.cases;
        expect(top).toMatchObject({
            kind: 'video',
            targetId: busy._id.toString(),
            status: 'open',
            reportCount: 3,
            reasons: [
                { reason: 'spam', count: 2 },
                { reason: 'hate', count: 1 },
            ],
            author: { id: owner.userId, suspended: false },
            video: { id: busy._id.toString(), removed: false },
            resolution: null,
        });
        expect(top.latest).toHaveLength(3);
        expect(top.latest[0].details).toBe(`from ${c.username}`);
        expect(next).toMatchObject({ kind: 'comment', comment: { body: 'rude words', deleted: false }, video: { id: quiet._id.toString() } });

        expect((await queue(mod.accessToken, '?kind=comment')).body.cases.map((x: { kind: string }) => x.kind)).toEqual(['comment']);
        expect((await queue(mod.accessToken, '?status=resolved')).body.total).toBe(0);
    });

    it('is staff only', async () => {
        const plain = await user();
        expect((await queue(plain.accessToken)).status).toBe(403);
        expect((await resolve(plain.accessToken, { kind: 'video', targetId: new Types.ObjectId().toString(), action: 'dismiss' })).status).toBe(403);
    });

    it('counts reported items, not reports, on the dashboard', async () => {
        const [owner, a, b, admin] = [await user(), await user(), await user(), await user('admin')];
        const v = await video(owner.userId);
        for (const u of [a, b]) await report(u.accessToken, { kind: 'video', targetId: v._id.toString(), reason: 'spam' });
        const stats = await request(app).get('/api/admin/stats').set(auth(admin.accessToken));
        expect(stats.body.reports).toEqual({ open: 1 });
        expect((await request(app).get('/api/admin/reports/count').set(auth(admin.accessToken))).body).toEqual({ open: 1 });
    });
});

describe('resolving', () => {
    it('dismissing closes every report on the item and is audited', async () => {
        const [owner, a, b, mod] = [await user(), await user(), await user(), await user('moderator')];
        const v = await video(owner.userId);
        for (const u of [a, b]) await report(u.accessToken, { kind: 'video', targetId: v._id.toString(), reason: 'copyright' });

        const res = await resolve(mod.accessToken, { kind: 'video', targetId: v._id.toString(), action: 'dismiss' });
        expect(res.body).toEqual({ resolved: 2 });
        expect((await Video.findById(v._id).lean())!.removedAt).toBeNull();
        expect(await AuditLog.findOne({ action: 'report.dismissed' }).lean()).toMatchObject({ meta: { kind: 'video', reports: '2', reason: 'Copyright' } });

        const resolved = await queue(mod.accessToken, '?status=resolved');
        expect(resolved.body.cases[0]).toMatchObject({ status: 'resolved', reportCount: 2, resolution: { action: 'dismissed', by: { id: mod.userId } } });
    });

    it('removing a video takes it down with the top reason, and the second moderator gets a 409', async () => {
        const [owner, a, mod, other] = [await user(), await user(), await user('moderator'), await user('admin')];
        const v = await video(owner.userId);
        await report(a.accessToken, { kind: 'video', targetId: v._id.toString(), reason: 'violence' });

        const body = { kind: 'video', targetId: v._id.toString(), action: 'remove' };
        const [first, second] = await Promise.all([resolve(mod.accessToken, body), resolve(other.accessToken, body)]);
        expect([first.status, second.status].sort()).toEqual([200, 409]);
        const after = (await Video.findById(v._id).lean())!;
        expect(after.removedReason).toBe('Violent or graphic');
        expect(await AuditLog.countDocuments({ action: 'video.removed', 'meta.via': 'report' })).toBe(1);
    });

    it('removing a comment deletes it (as a tombstone when it has replies) and is audited', async () => {
        const [owner, rude, a, mod] = [await user(), await user(), await user(), await user('moderator')];
        const v = await video(owner.userId);
        const root = await comment(rude.accessToken, v._id, 'rude words');
        await comment(owner.accessToken, v._id, 'please be kind', root);
        await report(a.accessToken, { kind: 'comment', targetId: root, reason: 'harassment' });

        expect((await resolve(mod.accessToken, { kind: 'comment', targetId: root, action: 'remove' })).status).toBe(200);
        const tomb = (await Comment.findById(root).lean())!;
        expect(tomb.deletedAt).not.toBeNull();
        expect(tomb.body).toBe('');
        expect((await Video.findById(v._id).lean())!.commentCount).toBe(1);
        expect(await AuditLog.findOne({ action: 'comment.deleted' }).lean()).toMatchObject({ meta: { excerpt: 'rude words', via: 'report' } });
        expect((await Report.findOne().lean())!.resolution).toBe('removed');
    });
});

describe('keeping reports in step', () => {
    it('an author deleting a reported comment closes its reports as gone', async () => {
        const [owner, author, a, mod] = [await user(), await user(), await user(), await user('moderator')];
        const v = await video(owner.userId);
        const cid = await comment(author.accessToken, v._id, 'oops');
        await report(a.accessToken, { kind: 'comment', targetId: cid, reason: 'spam' });
        await request(app).delete(`/api/comments/${cid}`).set(auth(author.accessToken));
        expect((await queue(mod.accessToken)).body.total).toBe(0);
        expect((await Report.findOne().lean())!.resolution).toBe('gone');
    });

    it('removing a video from the Videos page closes its reports', async () => {
        const [owner, a, mod] = [await user(), await user(), await user('moderator')];
        const v = await video(owner.userId);
        await report(a.accessToken, { kind: 'video', targetId: v._id.toString(), reason: 'spam' });
        await request(app).post(`/api/admin/videos/${v._id}/remove`).set(auth(mod.accessToken)).set(CSRF).send({ reason: 'Spam' });
        expect((await queue(mod.accessToken)).body.total).toBe(0);
        expect((await Report.findOne().lean())!.resolution).toBe('removed');
    });

    it('deleting a video deletes its reports', async () => {
        const [owner, a] = [await user(), await user()];
        const v = await video(owner.userId);
        await report(a.accessToken, { kind: 'video', targetId: v._id.toString(), reason: 'spam' });
        const cid = await comment(a.accessToken, v._id);
        await report(owner.accessToken, { kind: 'comment', targetId: cid, reason: 'spam' });
        await request(app).delete(`/api/videos/${v._id}`).set(auth(owner.accessToken));
        expect(await Report.countDocuments()).toBe(0);
    });
});
