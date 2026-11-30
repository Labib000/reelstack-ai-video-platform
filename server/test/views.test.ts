import { Types } from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { signPlaybackToken } from '../src/auth/playbackToken.js';
import { VIEW_WINDOW_SEC } from '../src/lib/views.js';
import { Video } from '../src/models/Video.js';
import { registerUser, useTestApp } from './support/app.js';

const { app, config, views } = useTestApp();

async function ready() {
    return Video.create({
        owner: new Types.ObjectId(), title: 'Clip', status: 'ready', sourceKey: 's', partSize: 1, sizeBytes: 1, contentType: 'video/mp4',
        durationSec: 60, width: 640, height: 360, hlsPrefix: 'hls/x/', renditions: [360],
    });
}
const view = (id: string, token: string) => request(app).post(`/api/videos/${id}/view`).send({ token });
const viewsOf = async (id: Types.ObjectId) => (await Video.findById(id).lean())!.views;

describe('POST /api/videos/:id/view', () => {
    it('needs a playback token for that exact video', async () => {
        const [a, b] = [await ready(), await ready()];
        expect((await view(a._id.toString(), 'garbage')).status).toBe(404);
        expect((await view(a._id.toString(), signPlaybackToken(b._id.toString(), null, 60, config))).status).toBe(404);
        expect((await request(app).post(`/api/videos/${a._id}/view`).send({})).status).toBe(422);
    });

    it('counts once per viewer per 30 minutes, and lands in MongoDB on flush', async () => {
        const v = await ready();
        const id = v._id.toString();
        const alice = await registerUser(app);
        const aliceToken = signPlaybackToken(id, alice.userId, 3600, config);
        const anonToken = signPlaybackToken(id, null, 3600, config);

        expect((await view(id, aliceToken)).body).toEqual({ counted: true });
        expect((await view(id, aliceToken)).body).toEqual({ counted: false });
        expect((await view(id, anonToken)).body).toEqual({ counted: true }); // a different viewer (by IP)
        expect(await viewsOf(v._id)).toBe(0); // waiting for the batch

        expect(await views.flush()).toBe(1);
        expect(await viewsOf(v._id)).toBe(2);
        expect(await views.flush()).toBe(0); // nothing counted twice

        // After the window, the same viewer counts again.
        const start = Date.now();
        views.now = () => start + (VIEW_WINDOW_SEC + 1) * 1000;
        try {
            expect((await view(id, aliceToken)).body).toEqual({ counted: true });
        } finally {
            views.now = () => Date.now();
        }
        await views.flush();
        expect(await viewsOf(v._id)).toBe(3);
    });
});
