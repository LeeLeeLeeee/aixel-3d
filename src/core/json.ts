/** Small readers for untrusted JSON. Each throws a Korean message naming the field. */

export function asRecord(value: unknown, what: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${what}: 객체가 아닙니다`)
  return value as Record<string, unknown>
}

export function asArray(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${what}: 배열이 아닙니다`)
  return value
}

export function asString(value: unknown, what: string): string {
  if (typeof value !== 'string' || value.length === 0) throw new Error(`${what}: 비어 있지 않은 문자열이 아닙니다`)
  return value
}

export function asInt(value: unknown, what: string, min = Number.MIN_SAFE_INTEGER): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min)
    throw new Error(`${what}: ${min} 이상의 정수가 아닙니다`)
  return value
}
