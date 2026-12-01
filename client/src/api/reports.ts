import type { CreateReportInput, ReportListDTO, ReportListQuery, ReportResultDTO, ResolveReportInput } from '@reelstack/shared'

import { api } from './http'

export const sendReport = (input: CreateReportInput) => api.post<ReportResultDTO>('/reports', input).then((r) => r.data)

export const listReports = (query: ReportListQuery, signal?: AbortSignal) => api.get<ReportListDTO>('/admin/reports', { params: query, signal }).then((r) => r.data)

export const openReportCount = (signal?: AbortSignal) => api.get<{ open: number }>('/admin/reports/count', { signal }).then((r) => r.data.open)

export const resolveReport = (input: ResolveReportInput) => api.post<{ resolved: number }>('/admin/reports/resolve', input).then((r) => r.data)
