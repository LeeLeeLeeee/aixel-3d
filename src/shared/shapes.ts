import { z } from 'zod'

const triple = (n: z.ZodNumber) => z.tuple([n, n, n])
export const pose = z.strictObject({
  at: triple(z.number().min(-20).max(20)),
  size: triple(z.number().min(0.001).max(20)),
  turn: triple(z.number().min(-360).max(360)).default([0, 0, 0])
})
export type Pose = z.infer<typeof pose>
const name = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[가-힣0-9 ·-]+$/)
  .regex(/[가-힣]/)
const shape = pose.extend({
  id: z.int().min(1).max(9999),
  parent: z.int().min(0).max(9999),
  name,
  shape: z.enum(['ball', 'box', 'roundBox', 'cone', 'cylinder', 'ring', 'gable', 'lathe']),
  profile: z
    .array(z.tuple([z.number().min(0).max(1), z.number().min(0.01).max(1)]))
    .min(2)
    .max(16)
    .optional(),
  color: z.string().regex(/^#[a-fA-F0-9]{6}$/),
  roughness: z.number().min(0).max(1).default(0.55),
  group: name.optional(),
  smooth: z.boolean().optional(),
  eye: z.boolean().optional()
})
export const design = z.strictObject({
  name,
  explanation: z.string().trim().max(280).optional(),
  parts: z.array(shape).min(1).max(96)
})
export type Design = z.infer<typeof design>
export type Shape = Design['parts'][number]

export function family(parts: Shape[], root: number) {
  const ids = new Set([root])
  for (const id of ids) for (const p of parts) if (p.parent === id) ids.add(p.id)
  return ids
}
