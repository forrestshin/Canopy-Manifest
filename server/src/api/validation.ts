export const identifier = { type: 'string', minLength: 1, maxLength: 100 }
export const revision = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER }
export const integer = (minimum: number, maximum: number) => ({ type: 'integer', minimum, maximum })
export const text = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength, pattern: '\\S' })
export const objectSchema = (properties: object, required = Object.keys(properties)) => ({
  type: 'object', properties, required, additionalProperties: false,
})
