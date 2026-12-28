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
export const actionName = z
  .string()
  .min(1)
  .max(20)
  .regex(/^[가-힣a-zA-Z0-9]+(?: [가-힣a-zA-Z0-9]+)*$/)
export const pairName = actionName.max(17)
export const item = z
  .object({
    source: source.optional(),
    carry: z.boolean().optional(),
    pair: z.boolean().optional(),
    pairName: pairName.optional(),
    hand: z.enum(['left', 'right', 'auto', 'mouth', 'neck']),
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
export function pairTitle(item: Item) {
  if (item.pairName) return item.pairName
  // Earlier pairs used these exact names as publication keys.
  if (item.hand !== 'mouth' && item.hand !== 'neck') return item.carry ? '빈손' : '들고'
  return suggestedPair(item)
}
export function suggestedPair(item: Item) {
  if (item.carry) return item.hand === 'mouth' ? '빈입' : item.hand === 'neck' ? '목에서 풀고' : '빈손'
  const word = item.source?.name.split(' ').at(-1) || '편지'
  const what = word.endsWith('등') ? '등' : word.replace(/[^가-힣a-zA-Z0-9]/g, '').slice(0, 10) || '물건'
  return what + (item.hand === 'mouth' ? ' 물고' : item.hand === 'neck' ? ' 목에 걸고' : ' 들고')
}
export function conflictsWithPair(name: string, prefix?: string) {
  return !!prefix && ['대기', '걷기'].some((kind) => name.toLowerCase() === prefix.toLowerCase() + ' ' + kind)
}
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
  .object({
    start: frame,
    last: frame,
    smile: z.boolean(),
    closed: z.boolean(),
    openMouth: z.boolean().optional(),
    surprise: z.boolean()
  })
  .refine(
    (v) =>
      v.start <= v.last &&
      (v.surprise ? !v.closed && !v.smile && !v.openMouth : v.openMouth ? !v.smile : v.closed || v.smile)
  )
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
export const attackPaces = { fast: '빠르게', normal: '보통', heavy: '묵직하게' } as const
const paceTimes = {
  fast: [20, 20, 25, 20, 20, 20, 20, 35, 25, 25],
  normal: [40, 40, 40, 40, 30, 20, 20, 20, 20, 20, 20, 20, 40, 30, 30, 30],
  heavy: [40, 40, 40, 40, 40, 40, 40, 40, 20, 20, 20, 20, 20, 20, 20, 20, 45, 45, 40, 40, 35, 35, 30, 30]
}

// Keep all 24 editing positions. Zero means the player skips this pose, never a zero-length exported cut.
export function gestureTimes(g: Gesture) {
  if (custom(g) && g.pace && g.strike !== undefined) {
    const ms = paceTimes[g.pace]
    const hit = g.strike
    const keep = new Set([0, 23, Math.max(0, hit - 1), hit, Math.min(23, hit + 1)])
    if (g.item) keep.add(g.item.start).add(g.item.release).add(g.item.release + g.item.tail)
    if (g.expression) keep.add(g.expression.start).add(g.expression.last)
    // Wind-up, swing and follow-through first, then fill in the transitions.
    for (const n of [7, 9, 11, 13, 19, 15, 16, 4, 2, 6, 8, 10, 14, 17, 12, 18, 21, 1, 3, 5, 20, 22]) {
      if (keep.size >= ms.length) break
      keep.add(n)
    }
    let cut = 0
    return Array.from({ length: 24 }, (_, n) => keep.has(n) ? ms[cut++] : 0)
  }
  return phases.flatMap(([key]) =>
    Array.from({ length: 8 }, (_, i) => Math.round((g[key] * (i + 1)) / 8) - Math.round((g[key] * i) / 8))
  )
}

export function gestureCuts(g: Gesture) {
  return gestureTimes(g).flatMap((ms, frame) => ms ? [{ frame, ms }] : [])
}

// Only a guess to offer: nothing for an attack that leaves the hands still, or for one already past its
// farthest cut on the way down to the target.
export function farthestCut(tips: ({ front: number; low: number } | undefined)[], strike: number, height: number) {
  const reaches = tips.flatMap((tip, frame) => (tip ? [{ ...tip, frame }] : []))
  if (!reaches.length) return
  const now = tips[strike]
  const best = reaches.reduce((a, b) => (b.front > a.front ? b : a))
  if (best.front - reaches[0].front < height * 0.1) return
  if (now && best.front - now.front < height * 0.05) return
  if (now && best.frame < strike && best.low - now.low > height * 0.1) return
  return best.frame
}

export const handles = ['Body', 'Head', 'ElbowL', 'ElbowR', 'KneeL', 'KneeR'] as const
export type Handle = (typeof handles)[number]
const offsets = z.partialRecord(z.enum(handles), vector)
export const eases = { smooth: '부드럽게', quick: '빠르게 시작', even: '일정하게', slow: '천천히 시작' }
export const tracks = [...handles, 'Tail'] as const
export type Track = (typeof tracks)[number]
const ease = z.enum(['smooth', 'quick', 'even', 'slow'])
const keyframe = z.object({
  frame,
  tailBehind: z.literal(true).optional(),
  tailLift: z.number().min(-90).max(90).optional(),
  tailTurn: z.number().min(-135).max(135).optional(),
  quarterTurn: z.number().min(-30).max(45).optional(),
  stretch: z.number().min(0.75).max(1.25).optional(),
  move: offsets,
  turn: offsets,
  ease,
  parts: z.partialRecord(z.enum(tracks), ease).optional()
})
export type Keyframe = z.infer<typeof keyframe>
export const extraName = actionName.refine(
  (n) =>
    ![
      '기준그림',
      '대기',
      '걷기',
      '건네기',
      '편지 내밀기',
      '반기기',
      '빈손 대기',
      '빈손 걷기',
      '들고 대기',
      '들고 걷기',
      'constructor',
      'prototype'
    ].includes(n)
)
export const templates = ['휘두르기', '맞기', '쓰러지기', '폴짝', '손 흔들기'] as const
export const hands = ['ElbowL', 'ElbowR'] as const
export type Hand = (typeof hands)[number]
const rotation = z.tuple([z.number(), z.number(), z.number(), z.number()]).refine(q => Math.abs(Math.hypot(...q) - 1) < 1e-6)
const handHold = z.object({
  start: frame, last: frame, offset: vector, direction: rotation, gripDirection: rotation
}).refine(h => h.start <= h.last)
export type HandHold = z.infer<typeof handHold>
export const clip = gesture.extend({
  hemFollow: z.number().positive().max(1).optional(),
  handHolds: z.partialRecord(z.enum(hands), handHold).refine(h => Object.keys(h).length > 0).optional(),
  basis: z.enum([...templates, '옆뷰 점프', '옆뷰 쓰러지기']).optional(),
  name: extraName,
  strike: frame.optional(),
  originalTiming: z.literal(true).optional(),
  pace: z.enum(['fast', 'normal', 'heavy']).optional(),
  origin: extraName.or(z.uuid()).optional(),
  follow: z.int().min(0).max(100).default(0),
  loop: z.literal(true).optional(),
  delays: z.partialRecord(z.enum(tracks), z.int().min(1).max(4)).optional(),
  keys: z
    .array(keyframe)
    .min(2)
    .max(24)
    .refine(
      (keys) =>
        keys[0]?.frame === 0 && keys.at(-1)?.frame === 23 && keys.every((k, i) => {
          if (i && keys[i - 1].frame >= k.frame) return false
          if (!k.parts) return true
          const count = Object.keys(k.parts).length
          return k.frame === 0 || k.frame === 23 ? count === tracks.length : count > 0
        })
    ),
  item: item.nullable(),
  expression: expression.nullable()
})
export type Clip = z.infer<typeof clip>
export const clips = z.array(clip).refine((rows) => new Set(rows.map((c) => c.name.toLowerCase())).size === rows.length)
// Only one set of idle/walk pictures can be the default in the game.
export function pairGesture({ gesture, clips }: { gesture?: Gesture; clips?: Clip[] }) {
  const actions = [gesture, ...(clips ?? [])]
  return actions.find((g) => g?.item?.pair || g?.item?.carry) ?? actions.find((g) => g?.item) ?? gesture
}
export function custom(g?: Gesture): g is Clip {
  return !!g && 'keys' in g
}
export function standingKey(frame: number): Keyframe {
  return { frame, move: {}, turn: {}, ease: 'smooth' }
}
// Keep the first name as the publication key, even across undo and a change of view.
export function renameClip(c: Clip, name: string): Clip {
  return { ...c, origin: c.origin ?? c.name, name }
}
export function newClip(name: string, existing: Clip[] = []): Clip {
  const reused = existing.some((c) => c.origin?.toLowerCase() === name.toLowerCase())
  return {
    ...firstGesture,
    ...(reused && { origin: crypto.randomUUID() }),
    name,
    follow: 65,
    keys: [standingKey(0), standingKey(23)],
    item: null,
    expression: null
  }
}
export function setKey(c: Clip, k: Keyframe, old = k.frame): Clip {
  return { ...c, keys: [...c.keys.filter((v) => v.frame !== old), k].sort((a, b) => a.frame - b.frame) }
}
function span(keys: Keyframe[], frame: number) {
  const right = keys.findIndex((k) => k.frame >= frame)
  const b = keys[right]
  if (!right || b.frame === frame) return { a: b, b, f: 1 }
  const a = keys[right - 1],
    t = (frame - a.frame) / (b.frame - a.frame)
  const f = a.ease === 'smooth' ? t * t * (3 - 2 * t) : a.ease === 'quick' ? t * (2 - t) : a.ease === 'slow' ? t * t : t
  return { a, b, f }
}
// How much of this cut comes from poses that set the part directly.
export function authored(keys: Keyframe[], frame: number, id: Handle) {
  const { a, b, f } = span(keys, frame)
  const set = (k: Keyframe) => (k.move[id] || k.turn[id] ? 1 : 0)
  return set(a) === set(b) ? set(b) : set(a) * (1 - f) + set(b) * f
}
export function between(keys: Keyframe[], frame: number): Keyframe {
  const { a, b, f } = span(keys, frame)
  if (a === b) return b
  const result = standingKey(frame)
  result.ease = a.ease
  if (a.tailBehind || b.tailBehind) result.tailBehind = true
  for (const prop of ['quarterTurn', 'tailTurn', 'tailLift'] as const)
    if (a[prop] !== undefined || b[prop] !== undefined) result[prop] = (a[prop] ?? 0) * (1 - f) + (b[prop] ?? 0) * f
  if (a.stretch !== undefined || b.stretch !== undefined)
    result.stretch = (a.stretch ?? 1) * (1 - f) + (b.stretch ?? 1) * f
  for (const field of ['move', 'turn'] as const)
    for (const id of handles) {
      const from = a[field][id],
        to = b[field][id]
      if (!from && !to) continue
      const at = (i: number) => (from?.[i] ?? 0) * (1 - f) + (to?.[i] ?? 0) * f
      result[field][id] = [at(0), at(1), at(2)]
    }
  return result
}

// Repeat the last two poses at their current spacing without replacing another pose.
export function repeatPair(c: Clip, frame: number) {
  const i = c.keys.findIndex((k) => k.frame === frame)
  if (i < 1 || i >= c.keys.length - 1) return
  const [a, b, next] = c.keys.slice(i - 1, i + 2)
  const step = b.frame - a.frame
  if (frame + 2 * step >= next.frame) return
  return setKey(setKey(c, { ...a, frame: frame + step }), { ...b, frame: frame + step * 2 })
}
