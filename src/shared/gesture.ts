import { z } from 'zod'

import { edits } from './edits'

// Build IDs are immutable. Keep the appearance chosen at the time of attachment.
export const source = z.object({
  model: z.int().positive(),
  build: z.int().nonnegative(),
  smooth: z.boolean().nullable(),
  edits,
  name: z.string()
})
export type Source = z.infer<typeof source>
const vector = z.tuple([z.number(), z.number(), z.number()])
const frame = z.int().min(0).max(23)
export const item = z
  .object({
    source: source.optional(),
    carry: z.boolean().optional(),
    hand: z.enum(['left', 'right', 'auto']),
    grip: vector,
    turn: vector,
    size: z.number().positive().max(3),
    start: frame,
    release: frame,
    tail: frame,
    distance: z.number().min(0).max(4)
  })
  .refine((v) => v.start <= v.release && v.release + v.tail <= 23)
export type Item = z.infer<typeof item>
export const letter: Item = {
  hand: 'auto',
  grip: [0.49, -0.34, 0],
  turn: [-0.17, 0.84, -0.07],
  size: 0.78,
  start: 1,
  release: 15,
  tail: 3,
  distance: 0.78 * 0.74
}
export function attached(g: Gesture | undefined, four?: boolean) {
  if (!g) return
  // Gestures saved before format 6 used the camera-facing hand.
  return g.item === undefined && !four ? letter : (g.item ?? undefined)
}

export const face = z
  .object({ left: z.string(), right: z.string(), mouth: z.array(z.string()).min(1) })
  .refine((v) => new Set([v.left, v.right, ...v.mouth]).size === v.mouth.length + 2)
export type Face = z.infer<typeof face>
export const expression = z
  .object({ start: frame, last: frame, smile: z.boolean(), closed: z.boolean(), surprise: z.boolean() })
  .refine((v) => v.start <= v.last && (v.surprise ? !v.closed && !v.smile : v.closed || v.smile))
export type Expression = z.infer<typeof expression>
export function expressionOf(g?: Gesture, four?: boolean): Expression | undefined {
  if (!g) return
  if (g.expression !== undefined) return g.expression ?? undefined
  return { start: four ? 1 : 3, last: 23, smile: true, closed: false, surprise: false }
}
const duration = z.int().min(160).max(1600)
export const timing = z.object({
  prepare: duration,
  peak: duration,
  recover: duration,
  reach: z.number().min(0).max(1.2),
  tilt: z.number().min(-15).max(15)
})
export const gesture = timing.extend({ expression: expression.nullable().optional(), item: item.nullable().optional() })
export type Gesture = z.infer<typeof gesture>
export const firstGesture: Gesture = {
  prepare: 400,
  peak: 480,
  recover: 400,
  reach: 1,
  tilt: 6,
  item: null,
  expression: null
}
export const phases = [
  ['prepare', '준비'],
  ['peak', '정점'],
  ['recover', '돌아오기']
] as const
export const gestureName = (four?: boolean, legacyLetter?: boolean) =>
  four ? '반기기' : legacyLetter ? '편지 내밀기' : '건네기'
export function gestureTimes(g: Gesture) {
  return phases.flatMap(([key]) =>
    Array.from({ length: 8 }, (_, i) => Math.round((g[key] * (i + 1)) / 8) - Math.round((g[key] * i) / 8))
  )
}
