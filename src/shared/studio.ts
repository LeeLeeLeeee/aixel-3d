import { bodyKind } from './modelRequest'
import { clips, type Clip, face, type Face, source, gesture, type Gesture, type Source } from './gesture'
import { floor } from './floor'
import { pictures, propPicture, type Game } from './pictures'
import { walk, type Walk } from './walk'
import { type Shape } from './shapes'
import { z } from 'zod'

import { change, edits, type Edits } from './edits'
export { change, edits, type Change, type Edits } from './edits'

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
  thumbnailKey: string
  versions: number
}
export interface Draft {
  walk?: Walk
  face?: Face
  faceLost?: boolean
  gesture?: Gesture
  clips?: Clip[]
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
  legacyLetter?: boolean
  creation?: { request: string; explanation?: string; original: boolean }
  proposal?: { model: Model; target: number; untouched: number }
  draft: Draft
}
export interface LibraryView {
  path: string
  assets: Asset[]
}

export const command = z.union([
  z.object({ op: z.literal('item'), id: z.int().positive(), saved: source.optional() }),
  z.object({ op: z.literal('progress') }),
  z.object({ op: z.literal('games'), id: z.int().nonnegative(), character: z.boolean().optional() }),
  z.object({ op: z.literal('floor'), floor }),
  z.object({ op: z.literal('paint'), floor }),
  z.object({ op: z.literal('prop'), id: z.int().positive(), picture: propPicture }),
  z.object({ op: z.literal('send'), id: z.int().positive(), pictures }),
  z.object({ op: z.literal('make'), body: bodyKind.optional(), smooth: z.boolean(), request: z.string().trim().min(1).max(500) }),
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
  z.object({ op: z.literal('thumbnail'), id: z.int().positive() }),
  z.object({ op: z.literal('load'), id: z.int().positive() }),
  z.object({ op: z.literal('save'), id: z.int().positive() }),
  z.object({ op: z.enum(['undo', 'redo', 'version']), id: z.int().positive() }),
  z.object({
    op: z.literal('restore'),
    id: z.int().positive(),
    version: z.int().nonnegative(),
    locked: z.array(z.string()).optional()
  }),
  z.object({ op: z.literal('direct'), id: z.int().positive(), request: z.string().trim().min(1).max(500) }),
  z.object({ op: z.literal('face'), id: z.int().positive(), face }),
  z.object({ op: z.literal('clips'), id: z.int().positive(), clips }),
  z.object({ op: z.literal('gesture'), id: z.int().positive(), gesture: gesture.nullable() }),
  z.object({ op: z.literal('walk'), id: z.int().positive(), walk: walk.nullable() }),
  z.object({ op: z.literal('shade'), id: z.int().positive(), smooth: z.boolean() }),
  z.object({ op: z.literal('editMany'), id: z.int().positive(), values: edits }),
  z.object({ op: z.literal('edit'), id: z.int().positive(), key: z.string(), value: change })
])

export type Command = z.infer<typeof command>
export interface Progress {
  stage: string
  lastResponse?: number
}
export interface Reply {
  progress?: Progress
  item?: { source: Source; bytes: Uint8Array; handle?: string }
  library?: LibraryView
  model?: Model
  draft?: Draft
  games?: Game[]
  sent?: number
  saved?: string
  error?: string
}
export type Run = (cmd: Command) => Promise<Reply>
