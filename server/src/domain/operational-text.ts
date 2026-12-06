import type { DatabaseSync } from 'node:sqlite'
import { ManifestError } from './manifest.js'

export function operationalText(db: DatabaseSync, input: string | undefined, maxLength: number) {
  const value = input?.trim().replace(/\s+/g, ' ') ?? ''
  if (!value) return null
  if (value.length > maxLength) throw new ManifestError(400, 'INVALID_OPERATIONAL_TEXT', `Use at most ${maxLength} characters.`)
  const normalized = value.toLocaleLowerCase('en-US')
  const numbers: string[] = value.match(/\b\d+\b/g) ?? []
  const customers = db.prepare('SELECT name, weight_lb FROM customers').all()
  const hasPrivateData = /(?:\d[ .()+-]*){7}|\b\d+\s*(?:lb\b|lbs\b|pounds?\b|kg\b)/i.test(value)
    || customers.some(person => normalized.includes(String(person.name).toLocaleLowerCase('en-US'))
      || (person.weight_lb !== null && numbers.includes(String(person.weight_lb))))
  if (hasPrivateData || /\b(?:diagnos\w*|injur\w*|medical|medicat\w*|surg\w*|diabet\w*|fractur\w*|concussion\w*|illness\w*|symptom\w*|disabil\w*|asthma|pain|sprain\w*|acl|pregnan\w*|treatments?)\b/i.test(value)) {
    throw new ManifestError(400, 'PRIVATE_OPERATIONAL_TEXT', 'Use operational details only. Leave out customer information and medical details.')
  }
  return value
}
