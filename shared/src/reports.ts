import { z } from 'zod';

/**
 * Reporting: signed-in users flag a video or a comment; moderators see one
 * case per reported item and dismiss it or remove the content. Nothing is
 * hidden automatically.
 */

export const REPORT_KINDS = ['video', 'comment'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const REPORT_REASONS = ['spam', 'harassment', 'hate', 'violence', 'sexual', 'misinformation', 'copyright', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
    spam: 'Spam or misleading',
    harassment: 'Harassment or bullying',
    hate: 'Hate speech',
    violence: 'Violent or graphic',
    sexual: 'Sexual content',
    misinformation: 'Misinformation',
    copyright: 'Copyright',
    other: 'Something else',
};

export const REPORT_DETAILS_MAX = 500;
export const OTHER_DETAILS_MIN = 5;

const objectId = z.string().regex(/^[0-9a-f]{24}$/i, 'Unknown item');

/** POST /api/reports */
export const createReportSchema = z
    .object({
        kind: z.enum(REPORT_KINDS),
        targetId: objectId,
        reason: z.enum(REPORT_REASONS, { error: 'Pick a reason' }),
        details: z.string().trim().max(REPORT_DETAILS_MAX, `Keep it under ${REPORT_DETAILS_MAX} characters`).default(''),
    })
    .refine((r) => r.reason !== 'other' || r.details.length >= OTHER_DETAILS_MIN, {
        path: ['details'],
        message: 'Tell us a little about what’s wrong',
    });
export type CreateReportInput = z.input<typeof createReportSchema>;

/** POST /api/reports response. */
export interface ReportResultDTO {
    reported: true;
    /** This user already has an open report on it; nothing new was added. */
    alreadyReported: boolean;
}

export const REPORT_STATUSES = ['open', 'resolved'] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const REPORT_RESOLUTIONS = ['dismissed', 'removed', 'gone'] as const;
export type ReportResolution = (typeof REPORT_RESOLUTIONS)[number];

/** GET /api/admin/reports */
export const reportListQuerySchema = z.object({
    status: z.enum(REPORT_STATUSES).default('open'),
    kind: z.enum(REPORT_KINDS).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
export type ReportListQuery = z.input<typeof reportListQuerySchema>;

/** POST /api/admin/reports/resolve */
export const resolveReportSchema = z.object({
    kind: z.enum(REPORT_KINDS),
    targetId: objectId,
    action: z.enum(['dismiss', 'remove']),
    /** For a removed video, the reason its owner sees; defaults to the top report reason. */
    note: z.string().trim().max(200).optional(),
});
export type ResolveReportInput = z.infer<typeof resolveReportSchema>;

interface ReportPerson {
    id: string;
    name: string;
    username: string | null;
}

/** One reported item with every report on it. */
export interface ReportCaseDTO {
    kind: ReportKind;
    targetId: string;
    status: ReportStatus;
    /** The video, or the video the comment is on. Null once deleted. */
    video: { id: string; title: string; thumbnailUrl: string | null; removed: boolean } | null;
    /** Comment reports only. Null once the comment is gone. */
    comment: { body: string; deleted: boolean } | null;
    /** Who posted the reported item. */
    author: (ReportPerson & { suspended: boolean }) | null;
    reportCount: number;
    /** Most reported first. */
    reasons: { reason: ReportReason; count: number }[];
    /** The newest few. */
    latest: { reporter: ReportPerson | null; reason: ReportReason; details: string; createdAt: string }[];
    firstReportedAt: string;
    lastReportedAt: string;
    /** Resolved cases only. */
    resolution: { action: ReportResolution; by: ReportPerson | null; at: string; note: string | null } | null;
}

export interface ReportListDTO {
    cases: ReportCaseDTO[];
    total: number;
    page: number;
    pageSize: number;
}
