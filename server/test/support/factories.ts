import type { Role } from '@reelstack/shared';
import { Types } from 'mongoose';
import type request from 'supertest';

import { User } from '../../src/models/User.js';
import { Video } from '../../src/models/Video.js';
import { registerUser } from './app.js';

export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

let n = 0;

/** A finished video straight in the database (the pipeline is tested elsewhere). */
export async function video(ownerId: string, over: Record<string, unknown> = {}) {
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

/** A registered user, promoted when `role` isn't 'user'. */
export async function user(app: Parameters<typeof request>[0], role: Role = 'user') {
    const u = await registerUser(app);
    if (role !== 'user') await User.updateOne({ _id: u.userId }, { $set: { role } });
    return u;
}
