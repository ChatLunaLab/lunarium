/**
 * Reading an undocumented JSON API safely: every field is unknown until it is checked, so all
 * access goes through these guards.
 */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}

export function objectAt(source: unknown, key: string): Record<string, unknown> | undefined {
  if (!isRecord(source)) return undefined
  const value: unknown = Reflect.get(source, key)
  return isRecord(value) ? value : undefined
}

export function readString(source: unknown, key: string): string | undefined {
  if (!isRecord(source)) return undefined
  const value: unknown = Reflect.get(source, key)
  return typeof value === 'string' && value !== '' ? value : undefined
}

export function readNumber(source: unknown, key: string): number | undefined {
  if (!isRecord(source)) return undefined
  const value: unknown = Reflect.get(source, key)
  return typeof value === 'number' ? value : undefined
}
