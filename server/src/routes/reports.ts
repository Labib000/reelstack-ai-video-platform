/**
 * POST /api/reports: a signed-in user flags a video or a comment they can
 * see. One open report per user per item; reporting again after a moderator
 * decided starts a new one. Nothing is hidden automatically.
 */
import { type ReportResultDTO, createReportSchema } from '@reelstack/shared';
import { Router } from 'express';
import { Types } from 'mongoose';

import type { Config } from '../config.js';
import { visibleComment, watchableVideo } from '../lib/visibility.js';
import { perUserLimiter } from '../middleware/rateLimits.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { parseOr422, sendValidationErrors } from '../middleware/validate.js';
import { Report } from '../models/Report.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

const isDuplicate = (error: unknown) => (error as { code?: number })?.code === 11000;

export function createReportsRouter(config: Config): Router {
    const router = Router();
    const perHour = perUserLimiter('report-hour', 10, HOUR_MS, (s) => `You've sent a lot of reports. Try again in ${Math.ceil(s / 60)} minutes.`);
    const perDay = perUserLimiter('report-day', 50, DAY_MS, () => 'You’ve reached today’s report limit. Try again tomorrow.');

    router.post('/reports', requireAuth(config), perHour, perDay, async (req, res) => {
        const input = parseOr422(createReportSchema, req.body, res);
        if (!input) return;
        const viewer = req.user!;

        let target: { video: Types.ObjectId; owner: Types.ObjectId } | null = null;
        if (input.kind === 'video') {
            const video = await watchableVideo(input.targetId, viewer);
            if (video) target = { video: video._id, owner: video.owner };
        } else {
            const found = await visibleComment(input.targetId, viewer);
            if (found && !found.comment.deletedAt) target = { video: found.video._id, owner: found.comment.author };
        }
        if (!target) {
            res.status(404).json({ message: input.kind === 'video' ? 'Video not found.' : 'Comment not found.' });
            return;
        }
        if (target.owner.toString() === viewer.id) {
            sendValidationErrors(res, { targetId: `You can't report your own ${input.kind}.` });
            return;
        }

        try {
            await Report.create({
                kind: input.kind,
                target: new Types.ObjectId(input.targetId),
                video: target.video,
                targetOwner: target.owner,
                reporter: new Types.ObjectId(viewer.id),
                reason: input.reason,
                details: input.details,
            });
        } catch (error) {
            if (!isDuplicate(error)) throw error;
            const body: ReportResultDTO = { reported: true, alreadyReported: true };
            return void res.json(body);
        }
        const body: ReportResultDTO = { reported: true, alreadyReported: false };
        res.status(201).json(body);
    });

    return router;
}
