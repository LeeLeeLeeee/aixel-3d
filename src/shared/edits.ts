import { z } from 'zod'
import { pose } from './shapes'

export const change = z.object({
  pose: pose.optional(),
  label: z.string().trim().min(1).max(80).optional(),
  color: z
    .string()
    .regex(/^#[a-f0-9]{6}$/i)
    .optional(),
  roughness: z.number().min(0).max(1).optional()
})
export const edits = z.record(z.string().regex(/^(?:\d+:\d+|Part_\d+)$/), change)
export type Change = z.infer<typeof change>
export type Edits = z.infer<typeof edits>
