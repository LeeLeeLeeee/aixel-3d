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
export const pictures = z
  .object({
    view: z.enum(['quarter', 'top-down', 'side']),
    count: z.literal(counts),
    width: z.int().positive().max(2048),
    height: z.int().positive().max(1024),
    ground: z.int().nonnegative(),
    scale: z.number().positive(),
    sheets: z.array(z.object({ idle: z.instanceof(Uint8Array), walk: z.instanceof(Uint8Array) })).max(4)
  })
  .refine(
    (p) => p.width * p.count <= 16384 && p.ground < p.height && p.sheets.length === views[p.view].directions.length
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
export function timing(w: Walk, p: Pick<Pictures, 'view' | 'scale' | 'count'>, dir: Direction) {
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
