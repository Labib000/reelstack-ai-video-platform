import { Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { AuditLog } from '../src/models/AuditLog.js';
import { Comment } from '../src/models/Comment.js';
import { Video } from '../src/models/Video.js';
import { useTestApp } from './support/app.js';
import { auth, user as makeUser, video } from './support/factories.js';

const { app } = useTestApp();
const user = (role?: Parameters<typeof makeUser>[1]) => makeUser(app, role);
type Body = { id: string; body: string; parentId: string | null; deleted: boolean; replyCount: number; canEdit: boolean; canDelete: boolean };

const post = (token: string, videoId: unknown, body: string, parentId?: string) =>
    request(app).post(`/api/videos/${videoId}/comments`).set(auth(token)).send({ body, parentId });
const list = (videoId: unknown, token?: string, query = '') => {
    const r = request(app).get(`/api/videos/${videoId}/comments${query}`);
    return token ? r.set(auth(token)) : r;
};
const replies = (id: string, query = '') => request(app).get(`/api/comments/${id}/replies${query}`);
const bodies = (res: request.Response) => (res.body.items as Body[]).map((c) => c.body);
const commentCount = async (id: unknown) => (await Video.findById(id).lean())!.commentCount;

describe('posting and reading', () => {
    it('posts, lists newest first and counts', async () => {
        const [owner, fan] = [await user(), await user()];
        const v = await video(owner.userId);
        const created = await post(fan.accessToken, v._id, '  first!  ');
        expect(created.status).toBe(201);
        expect(created.body.comment).toMatchObject({ body: 'first!', parentId: null, canEdit: true, canDelete: true, author: { id: fan.userId } });
        await post(fan.accessToken, v._id, 'second');

        expect(bodies(await list(v._id))).toEqual(['second', 'first!']);
        expect(await commentCount(v._id)).toBe(2);
        // Signed out: readable, but nothing is editable.
        expect((await list(v._id)).body.items[0]).toMatchObject({ canEdit: false, canDelete: false });
    });

    it('pages both ways: top-level newest first, replies oldest first', async () => {
        const [owner, fan] = [await user(), await user()];
        const v = await video(owner.userId);
        for (const b of ['a', 'b', 'c']) await post(fan.accessToken, v._id, b);
        const first = await list(v._id, undefined, '?limit=2');
        expect(bodies(first)).toEqual(['c', 'b']);
        expect(bodies(await list(v._id, undefined, `?limit=2&cursor=${first.body.nextCursor}`))).toEqual(['a']);

        const root = (first.body.items as Body[])[0]!.id;
        for (const b of ['r1', 'r2', 'r3']) await post(owner.accessToken, v._id, b, root);
        const page = await replies(root, '?limit=2');
        expect(bodies(page)).toEqual(['r1', 'r2']);
        expect(bodies(await replies(root, `?limit=2&cursor=${page.body.nextCursor}`))).toEqual(['r3']);
    });

    it('keeps replies one level deep', async () => {
        const [owner, fan] = [await user(), await user()];
        const v = await video(owner.userId);
        const root = (await post(fan.accessToken, v._id, 'root')).body.comment.id;
        const reply = (await post(owner.accessToken, v._id, 'reply', root)).body.comment.id;
        const nested = await post(fan.accessToken, v._id, 'reply to reply', reply);
        expect(nested.body.comment.parentId).toBe(root);
        expect((await Comment.findById(root).lean())!.replyCount).toBe(2);
        expect(bodies(await list(v._id))).toEqual(['root']);
    });

    it('validates bodies and parents', async () => {
        const [owner, fan] = [await user(), await user()];
        const [v, other] = [await video(owner.userId), await video(owner.userId)];
        expect((await post(fan.accessToken, v._id, '   ')).status).toBe(422);
        expect((await post(fan.accessToken, v._id, 'x'.repeat(2001))).status).toBe(422);
        expect((await post(fan.accessToken, v._id, 'a\u0000b\n\n\n\nc')).body.comment.body).toBe('ab\n\nc');
        // A parent on another video doesn't count.
        const elsewhere = (await post(fan.accessToken, other._id, 'elsewhere')).body.comment.id;
        expect((await post(fan.accessToken, v._id, 'reply', elsewhere)).status).toBe(404);
    });

    it('hides comments on videos the viewer can’t watch', async () => {
        const [owner, fan] = [await user(), await user()];
        const v = await video(owner.userId, { visibility: 'private' });
        expect((await post(fan.accessToken, v._id, 'hi')).status).toBe(404);
        expect((await list(v._id, fan.accessToken)).status).toBe(404);
        expect((await post(owner.accessToken, v._id, 'note to self')).status).toBe(201);
        expect((await list(new Types.ObjectId())).status).toBe(404);
        expect((await list('nope')).status).toBe(404);
    });

    it('needs signing in to write', async () => {
        const owner = await user();
        const v = await video(owner.userId);
        expect((await request(app).post(`/api/videos/${v._id}/comments`).send({ body: 'hi' })).status).toBe(401);
    });

    it('rate-limits bursts', async () => {
        const [owner, fan] = [await user(), await user()];
        const v = await video(owner.userId);
        const statuses = [];
        for (let i = 0; i < 11; i++) statuses.push((await post(fan.accessToken, v._id, `c${i}`)).status);
        expect(statuses.at(-1)).toBe(429);
        expect(statuses.slice(0, 10).every((s) => s === 201)).toBe(true);
    });
});

describe('editing and deleting', () => {
    it('only the author edits', async () => {
        const [owner, fan] = [await user(), await user()];
        const v = await video(owner.userId);
        const id = (await post(fan.accessToken, v._id, 'typo')).body.comment.id;
        expect((await request(app).patch(`/api/comments/${id}`).set(auth(owner.accessToken)).send({ body: 'hijack' })).status).toBe(403);
        const edited = await request(app).patch(`/api/comments/${id}`).set(auth(fan.accessToken)).send({ body: 'fixed' });
        expect(edited.body.comment.body).toBe('fixed');
        expect(edited.body.comment.editedAt).not.toBeNull();
    });

    it('the author and the video owner can delete; strangers can’t', async () => {
        const [owner, fan, stranger] = [await user(), await user(), await user()];
        const v = await video(owner.userId);
        const a = (await post(fan.accessToken, v._id, 'a')).body.comment.id;
        const b = (await post(fan.accessToken, v._id, 'b')).body.comment.id;

        expect((await request(app).delete(`/api/comments/${a}`).set(auth(stranger.accessToken))).status).toBe(403);
        expect((await request(app).delete(`/api/comments/${a}`).set(auth(fan.accessToken))).status).toBe(204);
        expect((await request(app).delete(`/api/comments/${b}`).set(auth(owner.accessToken))).status).toBe(204);
        expect(await Comment.countDocuments()).toBe(0);
        expect(await commentCount(v._id)).toBe(0);
        expect(await AuditLog.countDocuments()).toBe(0);
    });

    it('a deleted comment with replies stays as a tombstone until its last reply goes', async () => {
        const [owner, fan] = [await user(), await user()];
        const v = await video(owner.userId);
        const root = (await post(fan.accessToken, v._id, 'root')).body.comment.id;
        const reply = (await post(owner.accessToken, v._id, 'reply', root)).body.comment.id;

        await request(app).delete(`/api/comments/${root}`).set(auth(fan.accessToken));
        const shown = (await list(v._id)).body.items[0];
        expect(shown).toMatchObject({ id: root, deleted: true, body: '', author: null, replyCount: 1, canDelete: false });
        expect((await post(fan.accessToken, v._id, 'late reply', root)).status).toBe(422);
        expect(await commentCount(v._id)).toBe(1);

        await request(app).delete(`/api/comments/${reply}`).set(auth(owner.accessToken));
        expect(await Comment.countDocuments()).toBe(0);
        expect(await commentCount(v._id)).toBe(0);
    });

    it('two deletes at once only count once', async () => {
        const [owner, fan] = [await user(), await user()];
        const v = await video(owner.userId);
        await post(fan.accessToken, v._id, 'keep');
        const id = (await post(fan.accessToken, v._id, 'gone')).body.comment.id;
        const del = () => request(app).delete(`/api/comments/${id}`).set(auth(fan.accessToken));
        await Promise.all([del(), del()]);
        expect(await commentCount(v._id)).toBe(1);
    });

    it('moderators can delete anyone’s comment, and it’s audited', async () => {
        const [owner, fan, mod] = [await user(), await user(), await user('moderator')];
        const v = await video(owner.userId);
        const id = (await post(fan.accessToken, v._id, 'rude words')).body.comment.id;
        expect((await list(v._id, mod.accessToken)).body.items[0].canDelete).toBe(true);
        expect((await request(app).delete(`/api/comments/${id}`).set(auth(mod.accessToken))).status).toBe(204);
        const entry = await AuditLog.findOne({ action: 'comment.deleted' }).lean();
        expect(entry).toMatchObject({ meta: { excerpt: 'rude words' } });
        expect(entry!.target!.toString()).toBe(fan.userId);
    });
});

describe('bans and cleanup', () => {
    it('hides a banned author’s comments and brings them back on unban', async () => {
        const [owner, fan, admin] = [await user(), await user(), await user('admin')];
        const v = await video(owner.userId);
        await post(fan.accessToken, v._id, 'from fan');
        await post(owner.accessToken, v._id, 'from owner');

        const ban = await request(app).post(`/api/admin/users/${fan.userId}/ban`).set(auth(admin.accessToken)).set('X-Requested-With', 'XMLHttpRequest').send({ reason: 'spam' });
        expect(ban.status).toBe(200);
        expect(bodies(await list(v._id))).toEqual(['from owner']);

        await request(app).post(`/api/admin/users/${fan.userId}/unban`).set(auth(admin.accessToken)).set('X-Requested-With', 'XMLHttpRequest');
        expect(bodies(await list(v._id))).toEqual(['from owner', 'from fan']);
    });

    it('deleting the video deletes its comments', async () => {
        const [owner, fan] = [await user(), await user()];
        const v = await video(owner.userId);
        await post(fan.accessToken, v._id, 'bye');
        await request(app).delete(`/api/videos/${v._id}`).set(auth(owner.accessToken));
        expect(await Comment.countDocuments()).toBe(0);
    });

    it('the watch page carries the comment count', async () => {
        const [owner, fan] = [await user(), await user()];
        const v = await video(owner.userId);
        await post(fan.accessToken, v._id, 'one');
        expect((await request(app).get(`/api/videos/${v._id}/watch`)).body.video.commentCount).toBe(1);
    });
});
