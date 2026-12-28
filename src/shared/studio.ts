import { gesture, type Gesture } from './gesture'
import { floor } from './floor'
import { pictures, propPicture, type Game } from './pictures'
import { walk, type Walk } from './walk'
import { pose, type Shape } from './shapes'
import { z } from 'zod'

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

export interface Part {
  key: string
  name: string
  color: string
  roughness: number
  unlit: boolean
  shape?: Shape
}
export interface Asset {
  id: number
  name: string
  versions: number
}
export interface Draft {
  walk?: Walk
  gesture?: Gesture
  build: number
  smooth: boolean | null
  edits: Edits
  undo: boolean
  redo: boolean
  versions: number
  current: number | null
}
export interface Model {
  id: number
  name: string
  bytes: Uint8Array
  parts: Part[]
  triangles: number
  clips: string[]
  prop?: boolean
  creation?: { request: string; explanation?: string; original: boolean }
  proposal?: { model: Model; target: number; untouched: number }
  draft: Draft
}
export interface LibraryView {
  path: string
  assets: Asset[]
}

export const command = z.union([
  z.object({ op: z.literal('games'), id: z.int().nonnegative() }),
  z.object({ op: z.literal('floor'), floor }),
  z.object({ op: z.literal('paint'), floor }),
  z.object({ op: z.literal('prop'), id: z.int().positive(), picture: propPicture }),
  z.object({ op: z.literal('send'), id: z.int().positive(), pictures }),
  z.object({ op: z.literal('make'), smooth: z.boolean(), request: z.string().trim().min(1).max(500) }),
  z.object({
    op: z.literal('revise'),
    id: z.int().positive(),
    key: z.string(),
    request: z.string().trim().min(1).max(500)
  }),
  z.object({ op: z.literal('apply'), id: z.int().positive() }),
  z.object({ op: z.literal('discard'), id: z.int().positive() }),
  z.object({ op: z.literal('stop') }),
  z.object({ op: z.enum(['create', 'open', 'import', 'list']) }),
  z.object({ op: z.literal('load'), id: z.int().positive() }),
  z.object({ op: z.literal('save'), id: z.int().positive() }),
  z.object({ op: z.enum(['undo', 'redo', 'version']), id: z.int().positive() }),
  z.object({ op: z.literal('restore'), id: z.int().positive(), version: z.int().nonnegative() }),
  z.object({ op: z.literal('direct'), id: z.int().positive(), request: z.string().trim().min(1).max(500) }),
  z.object({ op: z.literal('gesture'), id: z.int().positive(), gesture: gesture.nullable() }),
  z.object({ op: z.literal('walk'), id: z.int().positive(), walk: walk.nullable() }),
  z.object({ op: z.literal('shade'), id: z.int().positive(), smooth: z.boolean() }),
  z.object({ op: z.literal('edit'), id: z.int().positive(), key: z.string(), value: change })
])

export type Command = z.infer<typeof command>
export interface Reply {
  library?: LibraryView
  model?: Model
  draft?: Draft
  games?: Game[]
  sent?: number
  saved?: string
  error?: string
}
export type Run = (cmd: Command) => Promise<Reply>
