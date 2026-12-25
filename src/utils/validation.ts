import type { MidiVariant } from '@/types'

/**
 * Sanity-check a mapping variant. Returns a list of human-readable problems
 * (empty when valid). Used by unit tests and by mapping import validation.
 */
export function validateMidiVariant(v: MidiVariant): string[] {
  const errors: string[] = []
  if (!Array.isArray(v.channels) || v.channels.length === 0) errors.push('channels must not be empty')
  for (const ch of v.channels ?? []) {
    if (!Number.isInteger(ch) || ch < 0 || ch > 15) errors.push(`invalid channel ${ch}`)
  }
  if (v.type !== 'note' && v.type !== 'cc') errors.push(`invalid type ${String(v.type)}`)
  if (!Number.isInteger(v.number) || v.number < 0 || v.number > 127) errors.push(`invalid number ${v.number}`)
  if (v.type === 'cc' && v.lsbNumber !== undefined) {
    if (!Number.isInteger(v.lsbNumber) || v.lsbNumber < 0 || v.lsbNumber > 127) errors.push(`invalid lsbNumber ${v.lsbNumber}`)
    if (v.lsbNumber === v.number) errors.push('lsbNumber equals MSB number')
  }
  if (!v.action || typeof v.action !== 'string') errors.push('missing action')
  if (!v.transform) errors.push('missing transform')
  if (!v.interaction) errors.push('missing interaction')
  if (typeof v.shift !== 'boolean') errors.push('shift must be boolean')
  return errors
}
