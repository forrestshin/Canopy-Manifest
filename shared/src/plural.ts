const rules = new Intl.PluralRules('en-US')

export function plural(count: number, singular: string, multiple = singular + 's') {
  return rules.select(count) === 'one' ? singular : multiple
}
