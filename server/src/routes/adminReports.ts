/**
 * The moderation queue, mounted at /api/admin/reports. Reports on the same
 * item are one case: open cases group every open report on the item;
 * resolved cases group the reports one decision closed.
 */
import {
    REPORT_REASON_LABELS,
    type ReportCaseDTO,
    type ReportListDTO,
    type ReportReason,
    type ReportResolution,
    can,
    reportListQuerySchema,
    resolveReportSchema,
} from '@reelstack/shared';
import { Router } from 'express';
import { Types } from 'mongoose';

import { deleteComment, removeVideo, resolveReports } from '../lib/moderation.js';
import type { Storage } from '../lib/storage.js';
import { requirePermission } from '../middleware/requirePermission.js';
import { fieldErrors, parseOr422, sendValidationErrors } from '../middleware/validate.js';
import { audit } from '../models/AuditLog.js';
import { Comment } from '../models/Comment.js';
import { Report } from '../models/Report.js';
import { User } from '../models/User.js';
import { Video } from '../models/Video.js';

const LATEST = 3;

interface CaseRow {
    _id: { kind: 'video' | 'comment'; target: Types.ObjectId };
    video: Types.ObjectId;
    owner: Types.ObjectId;
    count: number;
    reasons: ReportReason[];
    first: Date;
    last: Date;
    latest: { reporter: Types.ObjectId; reason: ReportReason; details: string; createdAt: Date }[];
    resolution: ReportResolution | null;
    resolvedBy: Types.ObjectId | null;
    resolvedAt: Date | null;
    note: string | null;
}

/** Reasons with counts, most reported first. */
function tally(reasons: ReportReason[]) {
    const counts = new Map<ReportReason, number>();
    for (const r of reasons) counts.set(r, (counts.get(r) ?? 0) + 1);
    return [...counts].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);
}

export function createAdminReportsRouter(storage: Storage): Router {
    const router = Router();

    async function toCaseDTOs(rows: CaseRow[]): Promise<ReportCaseDTO[]> {
        const ids = (list: (Types.ObjectId | null)[]) => [...new Set(list.filter((x): x is Types.ObjectId => !!x).map(String))];
        const userIds = ids(rows.flatMap((r) => [r.owner, r.resolvedBy, ...r.latest.map((l) => l.reporter)]));
        const commentIds = ids(rows.filter((r) => r._id.kind === 'comment').map((r) => r._id.target));
        const [users, videos, comments] = await Promise.all([
            userIds.length ? User.find({ _id: { $in: userIds } }).select('name username bannedAt').lean() : [],
            Video.find({ _id: { $in: ids(rows.map((r) => r.video)) } }).select('title thumbnailKey removedAt').lean(),
            commentIds.length ? Comment.find({ _id: { $in: commentIds } }).select('body deletedAt').lean() : [],
        ]);
        const userById = new Map(users.map((u) => [u._id.toString(), u]));
        const videoById = new Map(videos.map((v) => [v._id.toString(), v]));
        const commentById = new Map(comments.map((c) => [c._id.toString(), c]));
        const person = (id: Types.ObjectId | null) => {
            const u = id ? userById.get(id.toString()) : undefined;
            return u ? { id: u._id.toString(), name: u.name, username: u.username ?? null } : null;
        };

        return Promise.all(
            rows.map(async (r) => {
                const video = videoById.get(r.video.toString());
                const comment = r._id.kind === 'comment' ? commentById.get(r._id.target.toString()) : undefined;
                const owner = userById.get(r.owner.toString());
                return {
                    kind: r._id.kind,
                    targetId: r._id.target.toString(),
                    status: r.resolvedAt ? 'resolved' : 'open',
                    video: video
                        ? {
                              id: video._id.toString(),
                              title: video.title,
                              thumbnailUrl: video.thumbnailKey ? await storage.signStable(video.thumbnailKey) : null,
                              removed: !!video.removedAt,
                          }
                        : null,
                    comment: comment ? { body: comment.body, deleted: !!comment.deletedAt } : null,
                    author: owner ? { ...person(owner._id)!, suspended: !!owner.bannedAt } : null,
                    reportCount: r.count,
                    reasons: tally(r.reasons),
                    latest: r.latest.map((l) => ({ reporter: person(l.reporter), reason: l.reason, details: l.details, createdAt: l.createdAt.toISOString() })),
                    firstReportedAt: r.first.toISOString(),
                    lastReportedAt: r.last.toISOString(),
                    resolution:
                        r.resolvedAt && r.resolution
                            ? { action: r.resolution, by: person(r.resolvedBy), at: r.resolvedAt.toISOString(), note: r.note ?? null }
                            : null,
                } satisfies ReportCaseDTO;
            }),
        );
    }

    router.get('/', requirePermission('moderation:view'), async (req, res) => {
        const parsed = reportListQuerySchema.safeParse(req.query);
        if (!parsed.success) return sendValidationErrors(res, fieldErrors(parsed.error));
        const q = parsed.data;
        const open = q.status === 'open';

        const [result] = await Report.aggregate<{ items: CaseRow[]; total: { n: number }[] }>([
            { $match: { status: q.status, ...(q.kind && { kind: q.kind }) } },
            { $sort: { createdAt: -1, _id: -1 } },
            {
                $group: {
                    // One decision closes all of an item's open reports at the same instant.
                    _id: open ? { kind: '$kind', target: '$target' } : { kind: '$kind', target: '$target', at: '$resolvedAt' },
                    video: { $first: '$video' },
                    owner: { $first: '$targetOwner' },
                    count: { $sum: 1 },
                    reasons: { $push: '$reason' },
                    first: { $min: '$createdAt' },
                    last: { $max: '$createdAt' },
                    latest: { $firstN: { n: LATEST, input: { reporter: '$reporter', reason: '$reason', details: '$details', createdAt: '$createdAt' } } },
                    resolution: { $first: '$resolution' },
                    resolvedBy: { $first: '$resolvedBy' },
                    resolvedAt: { $first: '$resolvedAt' },
                    note: { $first: '$note' },
                },
            },
            { $sort: open ? { count: -1, last: -1, '_id.target': -1 } : { resolvedAt: -1, '_id.target': -1 } },
            { $facet: { items: [{ $skip: (q.page - 1) * q.pageSize }, { $limit: q.pageSize }], total: [{ $count: 'n' }] } },
        ]);

        const body: ReportListDTO = { cases: await toCaseDTOs(result?.items ?? []), total: result?.total[0]?.n ?? 0, page: q.page, pageSize: q.pageSize };
        res.json(body);
    });

    /** Reported items waiting for a decision (the nav badge). */
    router.get('/count', requirePermission('moderation:view'), async (_req, res) => {
        const [row] = await Report.aggregate<{ n: number }>([{ $match: { status: 'open' } }, { $group: { _id: { k: '$kind', t: '$target' } } }, { $count: 'n' }]);
        res.set('Cache-Control', 'no-store').json({ open: row?.n ?? 0 });
    });

    /**
     * Dismiss, or remove the content. The open reports are closed first, so
     * when two moderators act on the same case the second gets a 409.
     */
    router.post('/resolve', requirePermission('moderation:view'), async (req, res) => {
        const input = parseOr422(resolveReportSchema, req.body, res);
        if (!input) return;
        const actor = req.user!;
        if (!can(actor.role, input.kind === 'video' ? 'video:moderate' : 'comment:moderate')) {
            res.status(403).json({ message: 'You don’t have permission to handle this report.' });
            return;
        }

        const open = await Report.find({ kind: input.kind, target: input.targetId, status: 'open' }).select('reason targetOwner video').lean();
        if (open.length === 0) {
            res.status(409).json({ message: 'This report was already handled.' });
            return;
        }
        const topReason = tally(open.map((r) => r.reason as ReportReason))[0]!.reason;
        const label = REPORT_REASON_LABELS[topReason];
        const target = new Types.ObjectId(input.targetId);

        const closed = await resolveReports(input.kind, target, input.action === 'dismiss' ? 'dismissed' : 'removed', actor.id, input.note || null);
        if (closed === 0) {
            res.status(409).json({ message: 'This report was already handled.' });
            return;
        }

        if (input.action === 'dismiss') {
            await audit(actor.id, 'report.dismissed', open[0]!.targetOwner.toString(), { kind: input.kind, reports: String(closed), reason: label }, open[0]!.video.toString());
        } else if (input.kind === 'video') {
            const video = await Video.findById(target).select('owner').lean();
            if (video) await removeVideo(video, actor.id, input.note || label, { via: 'report' });
        } else {
            const comment = await Comment.findById(target).lean();
            if (comment && !comment.deletedAt) await deleteComment(comment, actor.id, { audit: true, meta: { via: 'report' } });
        }
        res.json({ resolved: closed });
    });

    return router;
}
