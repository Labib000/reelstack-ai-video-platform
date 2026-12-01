/**
 * Fills a dev database with real, playable videos so Home, Explore and the
 * channels have something to show. Each clip goes through the real pipeline:
 * the file is stored like an upload, then the worker probes and transcodes it.
 *
 *   npm run seed:demo      (first: the demo accounts that will own the videos)
 *   npm run seed:videos    (generates clips with FFmpeg)
 *   npm run seed:videos -- --dir ~/Videos/samples   (uses your own files instead)
 *
 * Keep `npm run dev` (or `npm run worker`) running so the clips get processed.
 * Safe to re-run: it first deletes the videos it made last time.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join, resolve } from 'node:path';

import type { Category } from '@reelstack/shared';
import { Types } from 'mongoose';

import { loadConfig } from '../config.js';
import { connectMongo, disconnectMongo } from '../db.js';
import { deleteVideoSocial } from '../lib/cascade.js';
import { createLogger } from '../lib/logger.js';
import { BullJobs } from '../lib/queue.js';
import { S3Storage } from '../lib/storage.js';
import { User } from '../models/User.js';
import { Video } from '../models/Video.js';
import { partSizeFor } from '../routes/videos.js';

const DEMO_DOMAIN = /@demo\.reelstack\.test$/;
const SEED_NAME = /^seed-/;
const DAY_MS = 86_400_000;

interface Clip {
    title: string;
    category: Category;
    description: string;
    /** FFmpeg lavfi source. */
    source: string;
    seconds: number;
    portrait?: boolean;
}

const CLIPS: Clip[] = [
    { title: 'Refresh-token rotation in ten minutes', category: 'Programming', source: 'testsrc2', seconds: 40, description: 'Short-lived access tokens, an httpOnly refresh cookie, and what reuse detection actually catches.' },
    { title: 'Cursor pagination without the gaps', category: 'Programming', source: 'cellauto=rule=110', seconds: 30, description: 'Why offset paging repeats rows, and how a (createdAt, _id) cursor fixes it.' },
    { title: 'What a Mandelbrot zoom teaches about floats', category: 'Science', source: 'mandelbrot', seconds: 35, description: 'Zoom far enough and double precision runs out. A visual tour of rounding error.' },
    { title: 'Conway’s Game of Life, explained by running it', category: 'Science', source: 'life=ratio=0.2:mold=10', seconds: 30, description: 'Four rules, endless patterns: gliders, oscillators and still lifes.' },
    { title: 'Gradients that don’t band', category: 'Design', source: 'gradients=n=4:speed=0.02', seconds: 25, description: 'Dithering, colour spaces and why your smooth gradient has stripes.' },
    { title: 'Designing a calm dashboard', category: 'Design', source: 'gradients=n=2:type=radial:speed=0.01', seconds: 30, description: 'Fewer colours, clearer hierarchy, and charts people can read at a glance.' },
    { title: 'Colour bars and why editors still use them', category: 'Film & editing', source: 'smptehdbars', seconds: 20, description: 'Calibrating a monitor with SMPTE bars before you grade anything.' },
    { title: 'Cutting on motion: a quick exercise', category: 'Film & editing', source: 'testsrc2=alpha=0', seconds: 30, portrait: true, description: 'A vertical exercise in matching action across a cut.' },
    { title: 'The science of a perfect sear', category: 'Food', source: 'gradients=n=3:c0=0x8a2b0e:c1=0xe0a050:c2=0x3a1205:speed=0.03', seconds: 30, description: 'Maillard reactions, pan temperature and why you shouldn’t move the steak.' },
    { title: 'Sourdough starter, day by day', category: 'Food', source: 'gradients=n=2:c0=0xf3e3c3:c1=0xb08850:speed=0.01', seconds: 25, description: 'Feeding schedules, smells to expect, and how to tell it’s ready.' },
    { title: 'Unit economics on one whiteboard', category: 'Business', source: 'cellauto=rule=30', seconds: 30, description: 'CAC, LTV and payback period with one worked example.' },
    { title: 'Pricing pages that convert', category: 'Business', source: 'gradients=n=2:c0=0x1d3557:c1=0x457b9d:speed=0.015', seconds: 25, description: 'Anchoring, three tiers and the button copy that matters.' },
    { title: 'Reading a histogram before you shoot', category: 'Photography', source: 'gradients=n=5:speed=0.025', seconds: 30, description: 'Clipping, exposure to the right, and when to trust the screen.' },
    { title: 'Golden hour, minute by minute', category: 'Photography', source: 'gradients=n=3:c0=0xff9e40:c1=0xffd27f:c2=0x6a3d9a:speed=0.008', seconds: 35, description: 'How the light changes in the last hour before sunset.' },
    { title: 'A 440 Hz tone and the history of tuning', category: 'Music', source: 'rgbtestsrc', seconds: 25, description: 'Why concert A settled on 440, and what came before it.' },
    { title: 'Polyrhythms you can see', category: 'Music', source: 'life=ratio=0.5:death_color=0x202040:life_color=0x60c0ff', seconds: 30, description: 'Three against two, drawn as patterns so you can feel it.' },
];

function run(cmd: string, args: string[]): Promise<void> {
    return new Promise((ok, fail) => {
        const child = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let err = '';
        child.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-2000)));
        child.on('error', fail);
        child.on('close', (code) => (code === 0 ? ok() : fail(new Error(`${cmd} exited ${code}: ${err}`))));
    });
}

/** Title drawn on screen when this FFmpeg has drawtext; plain video otherwise. */
async function makeClip(clip: Clip, out: string, index: number) {
    const [w, h] = clip.portrait ? [720, 1280] : [1280, 720];
    const src = clip.source.includes('=') ? `${clip.source}:size=${w}x${h}:rate=30` : `${clip.source}=size=${w}x${h}:rate=30`;
    const text = clip.title.replace(/[\\':%]/g, '');
    const scale = `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},format=yuv420p`;
    const draw = `,drawtext=font=Sans:text='${text}':fontcolor=white:fontsize=${Math.round(h / 18)}:box=1:boxcolor=black@0.55:boxborderw=18:x=(w-text_w)/2:y=h-text_h-${Math.round(h / 10)}`;
    const base = ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', src, '-f', 'lavfi', '-i', `sine=frequency=${220 + index * 40}:sample_rate=48000`, '-t', String(clip.seconds)];
    const tail = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac', '-b:a', '96k', '-shortest', '-movflags', '+faststart', out];
    try {
        await run('ffmpeg', [...base, '-vf', scale + draw, ...tail]);
    } catch {
        await run('ffmpeg', [...base, '-vf', scale, ...tail]);
    }
}

function argDir(): string | null {
    const i = process.argv.indexOf('--dir');
    const dir = i >= 0 ? process.argv[i + 1] : undefined;
    return dir ? resolve(dir.replace(/^~/, process.env.HOME ?? '~')) : null;
}

const config = loadConfig();
if (config.NODE_ENV === 'production') {
    console.error('seed:videos refuses to run with NODE_ENV=production.');
    process.exit(1);
}
if (!config.REDIS_URL) {
    console.error('seed:videos needs REDIS_URL so the worker can process the clips.');
    process.exit(1);
}

const logger = createLogger(config);
await connectMongo(config.MONGO_URI, logger);
const storage = new S3Storage(config);
const jobs = new BullJobs(config.REDIS_URL);
const work = await mkdtemp(join(tmpdir(), 'reelstack-seed-'));

try {
    const owners = await User.find({ email: DEMO_DOMAIN, role: 'user', bannedAt: null }).sort({ createdAt: 1 }).limit(8).lean();
    if (owners.length === 0) throw new Error('No demo accounts found. Run `npm run seed:demo` first.');

    const old = await Video.find({ owner: { $in: (await User.find({ email: DEMO_DOMAIN }, '_id').lean()).map((u) => u._id) }, originalName: SEED_NAME }).lean();
    for (const v of old) {
        await Promise.all([storage.deletePrefix(`uploads/${v._id}/`), storage.deletePrefix(`hls/${v._id}/`), deleteVideoSocial(v._id)]);
    }
    await Video.deleteMany({ _id: { $in: old.map((v) => v._id) } });
    if (old.length) console.log(`Removed ${old.length} videos from the last seed.`);

    const dir = argDir();
    const files = dir
        ? (await readdir(dir)).filter((f) => /\.(mp4|mov|mkv|webm|m4v)$/i.test(f)).map((f) => join(dir, f))
        : [];
    if (dir && files.length === 0) throw new Error(`No video files in ${dir}`);
    const count = dir ? files.length : CLIPS.length;

    for (let i = 0; i < count; i++) {
        const clip = CLIPS[i % CLIPS.length]!;
        const path = dir ? files[i]! : join(work, `seed-${i}.mp4`);
        if (!dir) await makeClip(clip, path, i);
        const sizeBytes = (await stat(path)).size;
        const ext = extname(path).slice(1).toLowerCase() || 'mp4';
        const _id = new Types.ObjectId();
        const sourceKey = `uploads/${_id}/source.${ext}`;
        const contentType = ext === 'webm' ? 'video/webm' : ext === 'mov' ? 'video/quicktime' : ext === 'mkv' ? 'video/x-matroska' : 'video/mp4';
        await storage.putFile(sourceKey, path, contentType);

        const createdAt = new Date(Date.now() - (i * 2.5 + Math.random()) * DAY_MS);
        await Video.create({
            _id,
            owner: owners[i % owners.length]!._id,
            title: dir ? basename(path, extname(path)).replace(/[-_]+/g, ' ').slice(0, 120) : clip.title,
            description: clip.description,
            category: clip.category,
            visibility: 'public',
            status: 'processing',
            sourceKey,
            partSize: partSizeFor(sizeBytes),
            sizeBytes,
            contentType,
            originalName: `seed-${i}.${ext}`,
            views: Math.round(40 + Math.random() * 4000 * (1 / (1 + i / 4))),
            createdAt,
            updatedAt: createdAt,
        });
        await jobs.enqueueProbe(_id.toString());
        console.log(`Queued ${i + 1}/${count}: ${clip.title} (${clip.category})`);
    }
    console.log(`\nDone. ${count} videos queued; the worker is probing and transcoding them now. Watch progress in Your videos or the admin Videos page.`);
} finally {
    await rm(work, { recursive: true, force: true });
    await Promise.allSettled([jobs.close(), disconnectMongo()]);
}
