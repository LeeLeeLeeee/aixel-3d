import { z } from 'zod'

const duration = z.int().min(160).max(1600)
export const gesture = z.object({
  prepare: duration,
  peak: duration,
  recover: duration,
  reach: z.number().min(0).max(1.2),
  tilt: z.number().min(-15).max(15)
})
export type Gesture = z.infer<typeof gesture>
export const firstGesture: Gesture = { prepare: 400, peak: 480, recover: 400, reach: 1, tilt: 6 }
export const phases = [
  ['prepare', '준비'],
  ['peak', '정점'],
  ['recover', '돌아오기']
] as const
export const gestureName = (four?: boolean) => (four ? '반기기' : '편지 내밀기')
export function gestureTimes(g: Gesture) {
  return phases.flatMap(([key]) =>
    Array.from({ length: 8 }, (_, i) => Math.round((g[key] * (i + 1)) / 8) - Math.round((g[key] * i) / 8))
  )
}
