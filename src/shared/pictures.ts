import { actionName, extraName } from './gesture'
import { z } from 'zod'
import { stepSize, type Walk } from './walk'

export const views = {
  quarter: { name: '쿼터뷰', elevation: 30, directions: ['se', 'sw', 'ne', 'nw'] },
  'top-down': { name: '탑다운', elevation: 45, directions: ['s', 'e', 'n', 'w'] },
  side: { name: '옆모습', elevation: 0, directions: ['e'] }
} as const
export type View = keyof typeof views
export type Direction = (typeof views)[View]['directions'][number]
export const labels = {
  se: '오른쪽 아래',
  sw: '왼쪽 아래',
  ne: '오른쪽 위',
  nw: '왼쪽 위',
  s: '아래',
  e: '오른쪽',
  n: '위',
  w: '왼쪽'
}
export const counts = [6, 8, 12, 24] as const
export type Count = (typeof counts)[number]
const target = {
  gameId: z.string(),
  version: z.int().positive().optional(),
  scale: z.number().positive(),
  previousScale: z.number().positive().optional()
}
export const isWalk = (name: string) => ['걷기', '빈손 걷기', '들고 걷기'].includes(name)
export const isIdle = (name: string) => ['대기', '빈손 대기', '들고 대기'].includes(name)
const motion = z
  .object({
    name: z
      .enum([
        '기준그림',
        '대기',
        '걷기',
        '반기기',
        '건네기',
        '편지 내밀기',
        '빈손 걷기',
        '빈손 대기',
        '들고 걷기',
        '들고 대기'
      ])
      .or(extraName),
    origin: actionName.or(z.uuid()).optional(),
    cycle: z.enum(['대기', '걷기']).optional(),
    count: z.literal([1, ...counts, 10, 16]),
    sourceFrames: z.array(z.int().min(0).max(23)).optional(),
    grounded: z.array(z.boolean()).optional(),
    loop: z.literal(true).optional(),
    strike: z.int().min(0).max(23).optional(),
    durations: z.array(z.int().min(20).max(60000)),
    directions: z.array(z.object({ png: z.instanceof(Uint8Array), strides: z.array(z.number().min(1)).optional() }))
  })
  .refine(
    (m) =>
      (m.name === '기준그림' ? m.count === 1 : !isWalk(m.cycle ?? m.name) || m.count > 1) &&
      (!m.sourceFrames || (m.sourceFrames.length === m.count && m.sourceFrames.every((n, i, a) => !i || n > a[i - 1]))) &&
      (m.strike === undefined || m.strike < m.count) &&
      (!m.grounded || m.grounded.length === m.count) &&
      m.durations.length === m.count &&
      m.directions.every((d) => !d.strides || d.strides.length === m.count)
  )
export type MotionPictures = z.infer<typeof motion>
export const pictures = z
  .object({
    view: z.enum(['quarter', 'top-down', 'side']),
    ...target,
    percent: z.number().positive().optional(),
    width: z.int().positive().max(2048),
    height: z.int().positive().max(1024),
    ground: z.int().nonnegative(),
    motions: z.array(motion).min(3)
  })
  .refine(
    (p) =>
      p.ground < p.height &&
      ['기준그림', '대기', '걷기'].every((name) => p.motions.some((m) => m.name === name)) &&
      new Set(p.motions.map((m) => m.name.toLowerCase())).size === p.motions.length &&
      new Set(p.motions.map((m) => (m.origin ?? m.name).toLowerCase())).size === p.motions.length &&
      p.motions.every((m) => p.width * m.count <= 16384 && m.directions.length === views[p.view].directions.length)
  )
export type Pictures = z.infer<typeof pictures>

// The room measures travel in screen pixels. Project the planted shoe along the same line as the keys.
export function angle(view: View, dir: Direction) {
  const elevation = (views[view].elevation * Math.PI) / 180
  const diagonal = Math.atan(Math.sin(elevation))
  const yaw = {
    se: diagonal,
    sw: -diagonal,
    ne: Math.PI - diagonal,
    nw: diagonal - Math.PI,
    e: Math.PI / 2,
    w: -Math.PI / 2,
    s: 0,
    n: Math.PI
  }[dir]
  return { yaw, elevation }
}
export function timing(w: Walk, p: Pick<Pictures, 'view' | 'scale'> & { count: number }, dir: Direction) {
  const { yaw, elevation } = angle(p.view, dir)
  const step = stepSize(w) * p.scale * Math.hypot(Math.sin(yaw), Math.cos(yaw) * Math.sin(elevation))
  const distance = (step * 2) / p.count
  const at = (i: number) => Math.round((i * 2000) / (p.count * w.rate))
  const durations = Array.from({ length: p.count }, (_, i) => at(i + 1) - at(i))
  return {
    step,
    speed: (2000 * step) / at(p.count),
    durations,
    strides: distance >= 1 ? durations.map(() => distance) : undefined
  }
}

const coord = z.int().nonnegative()
const span = z.int().min(1).max(2048)
const cells = z.int().min(1).max(32)
export const propPicture = z
  .object({
    ...target,
    view: z.enum(['quarter', 'top-down', 'side']).optional(),
    percent: z.int().min(5).max(500),
    width: span,
    height: span,
    tileSize: z.int().min(8).max(64),
    footprint: z.tuple([cells, cells]),
    start: z.tuple([z.int(), z.int()]).optional(),
    measured: z.tuple([cells, cells]).optional(),
    anchor: z.tuple([coord, coord]),
    collision: z.object({ x: coord, y: coord, width: span, height: span }),
    bakedShadow: z.literal(true),
    image: z.instanceof(Uint8Array)
  })
  .refine(
    ({ anchor, collision: b, width, height }) =>
      anchor[0] <= width && anchor[1] <= height && b.x + b.width <= width && b.y + b.height <= height
  )
export type PropPicture = z.infer<typeof propPicture>

// start counts from the back corner of the measured footprint, so both change with the size of the prop.
export type Area = { start: [number, number]; cells: PropPicture['footprint']; measured?: PropPicture['footprint'] }
export function fitArea({ start, cells, measured }: Area, now: PropPicture['footprint']): Area {
  const next: Area = { start: [...start], cells: [...cells], measured: now }
  for (const i of [0, 1]) {
    const ratio = measured ? now[i] / measured[i] : 1
    next.start[i] = Math.round(start[i] * ratio)
    next.cells[i] = Math.min(32, Math.max(1, Math.round((start[i] + cells[i]) * ratio) - next.start[i]))
  }
  return next
}
// A placed prop keeps its back cell. This is how far the middle of its picture moves from there.
export function pictureShift(from: Area, to: Area) {
  return [0, 1].map((i) => (to.measured![i] - from.measured![i]) / 2 - to.start[i] + from.start[i])
}
export interface Game {
  gameId: string
  name: string
  referenceHeight?: number
  screenHeight?: number
  view: View
  tileSize: number
  version?: number
  scale?: number
  guide?: { name: string; ground: number; url: string }
  floor?: import('./floor').Floor
  percent?: number
  sent?: [width: number, height: number]
  area?: Area
  count?: Count
  idle?: Count
}
