import { describe, expect, it } from 'vitest'

import { reportFormErrors } from './report-form'

const id = '0123456789abcdef01234567'

describe('reportFormErrors', () => {
  it('needs a reason', () => {
    expect(reportFormErrors({ kind: 'video', targetId: id, reason: '' as never })).toHaveProperty('reason')
  })

  it('accepts a reason without details', () => {
    expect(reportFormErrors({ kind: 'comment', targetId: id, reason: 'spam' })).toEqual({})
  })

  it('asks for details when the reason is "something else"', () => {
    expect(reportFormErrors({ kind: 'video', targetId: id, reason: 'other', details: '  ' })).toHaveProperty('details')
    expect(reportFormErrors({ kind: 'video', targetId: id, reason: 'other', details: 'Uses my music' })).toEqual({})
  })

  it('limits details to 500 characters', () => {
    expect(reportFormErrors({ kind: 'video', targetId: id, reason: 'spam', details: 'x'.repeat(501) })).toHaveProperty('details')
  })
})
