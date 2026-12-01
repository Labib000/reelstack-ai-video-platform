import { type CreateReportInput, createReportSchema } from '@reelstack/shared'

/** The report dialog's errors by field, from the same schema the API uses. Empty when it can be sent. */
export function reportFormErrors(input: CreateReportInput): Record<string, string> {
  const result = createReportSchema.safeParse(input)
  if (result.success) return {}
  const errors: Record<string, string> = {}
  for (const issue of result.error.issues) errors[String(issue.path[0] ?? 'form')] ??= issue.message
  return errors
}
