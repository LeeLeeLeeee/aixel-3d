import { games } from './targets'
import { floor, type Floor } from '../shared/floor'
import { createManifest, publish, publishProp, publishFloor } from './publish'
import type { Pictures, PropPicture } from '../shared/pictures'
import { animate } from './animate'
import { keepAtMouth } from './mouth'
import { clips, type Clip, face, gesture, type Gesture, type Source } from '../shared/gesture'
import { allowsProp, bind, renewTips, reposition, walk, type Walk } from '../shared/walk'
import { shade } from './shading'
import { DatabaseSync } from 'node:sqlite'
import { closeSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { edits, type Command, type Draft, type LibraryView, type Model } from '../shared/studio'
import { checkEditable, describe, exportModel } from './materials'
import { compare, replaceParts } from './compare'
import type { Target } from './design'
import { design, family, type Design } from '../shared/shapes'
import { inspectGlb, MAX_GLB_BYTES } from './glb'

const rig = walk.pick({ rest: true, links: true, handTips: true })
const gait = walk.omit({ rest: true, links: true, handTips: true })
function split({ rest, links, handTips, ...settings }: Walk, action?: Gesture, actions?: Clip[]) {
  // An undefined key would differ from the same step read back from JSON.
  return {
    rig: { rest, links, ...(handTips && { handTips }) },
    motions: { walk: settings, ...(action && { gesture: action }), ...(actions && { clips: actions }) }
  }
}
const snapshot = z
  .object({
    face: face.optional(),
    faceLost: z.literal(true).optional(),
    build: z.int().nonnegative(),
    smooth: z.boolean().nullable(),
    rig: rig.optional(),
    motions: z.strictObject({ walk: gait.optional(), gesture: gesture.optional(), clips: clips.optional() }).optional(),
    edits,
    // A few format-2 test libraries already contain a combined walk.
    walk: walk.optional()
  })
  .transform(({ walk, ...step }) => (walk ? { ...step, ...split(walk) } : step))
function walking(step: z.infer<typeof snapshot>) {
  return step.rig && step.motions?.walk ? { ...step.rig, ...step.motions.walk } : undefined
}
const history = z.object({
  original: z.int().nonnegative(),
  steps: z.array(snapshot).min(1),
  cursor: z.int().nonnegative(),
  versions: z.array(snapshot)
})
function initial(build: number): History {
  return { original: build, steps: [{ build, smooth: null, edits: {} }], cursor: 0, versions: [] }
}
type History = z.infer<typeof history>
type Mutation = Exclude<
  Extract<Command, { id: number }>,
  {
    op:
      | 'item'
      | 'load'
      | 'thumbnail'
      | 'games'
      | 'floor'
      | 'paint'
      | 'prop'
      | 'send'
      | 'save'
      | 'revise'
      | 'direct'
      | 'apply'
      | 'discard'
  }
>

function draft({ steps, cursor, versions }: History): Draft {
  const step = steps[cursor]
  const current = versions.findLastIndex((v) => isDeepStrictEqual(v, step))
  return {
    build: step.build,
    edits: step.edits,
    smooth: step.smooth,
    walk: walking(step),
    face: step.face,
    faceLost: step.faceLost,
    gesture: step.motions?.gesture,
    clips: step.motions?.clips,
    undo: cursor > 0,
    redo: cursor < steps.length - 1,
    versions: versions.length,
    current: current < 0 ? null : current + 1
  }
}

function append(h: History, next: z.infer<typeof snapshot>) {
  if (isDeepStrictEqual(h.steps[h.cursor], next)) return
  h.steps = [...h.steps.slice(0, h.cursor + 1), next].slice(-101)
  h.cursor = h.steps.length - 1
}

const NEW_LIBRARY_FORMAT = 16
const COAT_FORMAT = 17

type Build = { design: Design; glb: Buffer; request: string }
export class Library {
  private db: DatabaseSync
  private file: string
  private inode: number
  private active?: { model: Model; source: Buffer; history: History }

  constructor(
    readonly path: string,
    create: boolean
  ) {
    const file = join(path, 'aixel-3d.sqlite')
    if (create && statSync(join(path, 'library.json'), { throwIfNoEntry: false }))
      throw new Error('이미 보관함이 있습니다. 새 폴더를 골라 주세요.')
    // An interrupted create leaves an empty file. Reuse it.
    if (create && statSync(file, { throwIfNoEntry: false })?.size !== 0) closeSync(openSync(file, 'wx'))
    const stat = statSync(file, { throwIfNoEntry: false })
    if (!stat?.isFile()) throw new Error('3D 보관함을 찾을 수 없습니다.')
    this.file = file
    this.inode = stat.ino
    this.db = new DatabaseSync(file)
    try {
      // SQLite keeps the OS lock between commits, and releases it on process death.
      this.db.exec('PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT')
      if (create)
        this.db.exec(
          `BEGIN; CREATE TABLE models(id INTEGER PRIMARY KEY, name TEXT, source TEXT, glb BLOB, history TEXT); PRAGMA user_version=${NEW_LIBRARY_FORMAT}; COMMIT`
        )
      const format = this.db.prepare('PRAGMA user_version').get()?.user_version
      if (typeof format !== 'number' || format < 2 || format > COAT_FORMAT)
        throw new Error('열 수 없는 보관함 형식입니다.')
      this.list()
      this.db.exec(
        'CREATE TABLE IF NOT EXISTS builds(id INTEGER PRIMARY KEY, model INTEGER, request TEXT, design TEXT, glb BLOB, pending INTEGER DEFAULT 0)'
      )
      if (create) createManifest(path)
    } catch (error) {
      this.close()
      if (error instanceof Error && error.message.includes('locked'))
        throw new Error('다른 창에서 쓰는 보관함입니다. 그 창을 먼저 닫아 주세요.')
      throw error
    }
  }

  close() {
    this.db.close()
  }

  // SQLite keeps writing to a deleted file without an error.
  private checkFile() {
    if (statSync(this.file, { throwIfNoEntry: false })?.ino !== this.inode)
      throw new Error('보관함이 옮겨지거나 지워져 저장하지 못했습니다. 앱을 다시 켜고 보관함을 열어 주세요.')
  }

  // Older apps discard item, expression and hop settings. Keep browsing existing libraries read-only.
  private get format() {
    return Number(this.db.prepare('PRAGMA user_version').get()?.user_version)
  }

  needsHandFormat(w?: Walk | null) {
    return !!w?.handTips && this.format < 15
  }

  needsCoatFormat(w?: Walk | null, actions: Clip[] = []) {
    return this.format < COAT_FORMAT && !!(w?.hemFollow || actions.some(c => c.hemFollow))
  }

  needsTrackFormat(actions: Clip[]) {
    if (this.needsCoatFormat(null, actions)) return true
    if (actions.some(c => c.handHolds)) return this.format < 16
    if (actions.some(c => c.pace)) return this.format < 14
    return this.format < 13 && actions.some(c => c.loop || c.delays || c.keys.some(k => k.parts))
  }

  private prepareWrite() {
    this.checkFile()
    if (this.format < 12) this.db.exec('PRAGMA user_version=12')
  }

  list(): LibraryView {
    const rows = this.db
      .prepare(
        `SELECT id,name,
           CASE WHEN json_valid(history) THEN json_array_length(history,'$.versions') END AS versions,
           CASE WHEN json_valid(history) THEN
             json_extract(history,'$.steps[' || max(0, CAST(json_extract(history,'$.cursor') AS INTEGER)) || ']')
           END AS step
         FROM models ORDER BY id DESC`
      )
      .all()
    return {
      path: this.path,
      assets: rows.map((r) => ({
        id: Number(r.id),
        name: String(r.name),
        versions: Number(r.versions),
        thumbnailKey: createHash('sha256').update(this.inode + ':' + String(r.step)).digest('hex')
      }))
    }
  }

  import(file: string) {
    if (statSync(file).size > MAX_GLB_BYTES) throw new Error('GLB 크기는 64 MiB까지입니다.')
    const source = readFileSync(file)
    checkEditable(source)
    const info = describe(source)
    const name = basename(file, extname(file))
    const h = initial(0)
    this.prepareWrite()
    const result = this.db
      .prepare('INSERT INTO models(name,source,glb,history) VALUES(?,?,?,?)')
      .run(name, realpathSync(file), source, JSON.stringify(h))
    return this.activate(Number(result.lastInsertRowid), name, source, h, info)
  }

  create({ design, glb, request }: Build) {
    this.prepareWrite()
    this.db.exec('BEGIN')
    try {
      const id = Number(this.db.prepare('INSERT INTO models(name) VALUES(?)').run(design.name).lastInsertRowid)
      const build = this.db
        .prepare('INSERT INTO builds(model,request,design,glb) VALUES(?,?,?,?)')
        .run(id, request, JSON.stringify(design), glb)
      this.writeHistory(id, initial(Number(build.lastInsertRowid)))
      this.db.exec('COMMIT')
      return this.load(id)
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw error
    }
  }

  private writeHistory(id: number, h: History) {
    this.prepareWrite()
    const actions = h.steps[h.cursor].motions?.clips ?? []
    const w = walking(h.steps[h.cursor])
    const hand = this.needsHandFormat(w)
    const coat = this.needsCoatFormat(w, actions)
    const upgrade = coat || hand || this.needsTrackFormat(actions)
    if (upgrade) this.db.exec('SAVEPOINT tracks')
    try {
      if (upgrade) this.db.exec(`PRAGMA user_version=${coat ? COAT_FORMAT : actions.some(c => c.handHolds) ? 16 : hand ? 15 : actions.some(c => c.pace) ? 14 : 13}`)
      this.db.prepare('UPDATE models SET history=? WHERE id=?').run(JSON.stringify(h), id)
      if (upgrade) this.db.exec('RELEASE tracks')
    } catch (error) {
      if (upgrade) this.db.exec('ROLLBACK TO tracks; RELEASE tracks')
      throw error
    }
  }

  private built(id: number, name: string, h: History): Model {
    const state = draft(h)
    const build = this.db.prepare('SELECT * FROM builds WHERE model=? AND id=?').get(id, state.build)
    if (!build || !(build.glb instanceof Uint8Array)) throw new Error('만든 모델을 찾을 수 없습니다.')
    const plan = design.parse(JSON.parse(String(build.design)))
    const bytes = shade(Buffer.from(build.glb), plan, state.smooth)
    const info = describe(bytes)
    for (const part of info.parts) {
      const shape = plan.parts.find((p) => part.name === 'Part_' + p.id)
      if (!shape) throw new Error('부위 목록이 맞지 않습니다.')
      part.key = part.name
      part.name = shape.name
      part.shape = shape
    }
    return {
      id,
      name,
      bytes,
      ...info,
      draft: state,
      ...this.published(id),
      creation: { request: String(build.request), explanation: plan.explanation, original: h.original === state.build }
    }
  }

  item(id: number, saved?: Source) {
    if (id === this.active?.model.id || (saved && id !== saved.model)) throw new Error('다른 모델을 골라 주세요.')
    const row = this.db.prepare('SELECT name,history,glb FROM models WHERE id=?').get(id)
    if (!row) throw new Error('물건을 찾을 수 없습니다.')
    const state = saved ?? draft(history.parse(JSON.parse(String(row.history))))
    const { build, smooth, edits } = state
    const source = { model: id, name: String(row.name), build, smooth, edits }
    if (!build && row.glb instanceof Uint8Array) return { source, bytes: row.glb }
    const h = initial(build)
    h.steps[0].smooth = smooth
    const model = this.built(id, source.name, h)
    // Clamps and rings are named after the handle too. The handle itself is the largest of them.
    const volume = (p: Model['parts'][number]) => (edits[p.key]?.pose ?? p.shape!).size.reduce((a, b) => a * b)
    const handle = model.parts
      .filter((p) => /손잡이|자루|그립|handle/i.test(edits[p.key]?.label ?? p.name))
      .sort((a, b) => volume(b) - volume(a))[0]?.key
    return { source, bytes: model.bytes, handle }
  }

  // Only props are remembered without a walk count. A bundle cannot change its kind later.
  private published(id: number) {
    if (!this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='send_settings'").get()) return
    const row = this.db.prepare('SELECT walk FROM send_settings WHERE model=? LIMIT 1').get(id)
    if (!row) return
    // Published action names also key the per-direction IDs used in dialogue.
    const legacyLetter = !!this.db
      .prepare("SELECT 1 FROM publication_motions WHERE model=? AND name='편지 내밀기'")
      .get(id)
    return { prop: row.walk === null, legacyLetter }
  }

  load(id: number): Model {
    try {
      return this.read(id)
    } catch (error) {
      // A proposal that can no longer be shown must not lock the model. Keep its row, but stop offering it.
      this.db.exec('BEGIN')
      try {
        const { changes } = this.db.prepare('UPDATE builds SET pending=0 WHERE model=? AND pending>0').run(id)
        if (!changes) throw error
        const model = this.read(id)
        this.db.exec('COMMIT')
        return model
      } catch {
        this.db.exec('ROLLBACK')
        throw error
      }
    }
  }

  // Browsing the library must not activate another model or inspect pending proposals.
  thumbnail(id: number): Model {
    return this.read(id, true)
  }

  private read(id: number, thumbnail = false): Model {
    const row = this.db.prepare('SELECT name,glb,history FROM models WHERE id=?').get(id)
    if (!row) throw new Error('모델을 찾을 수 없습니다.')
    const h = history.parse(JSON.parse(String(row.history)))
    if (!h.steps[h.cursor]) throw new Error('변경 기록의 순서가 맞지 않습니다.')
    if (row.glb instanceof Uint8Array) {
      const source = Buffer.from(row.glb)
      const info = describe(source)
      if (thumbnail) return { id, name: String(row.name), bytes: source, ...info, draft: draft(h) }
      return this.activate(id, String(row.name), source, h, info)
    }
    const model = this.built(id, String(row.name), h)
    if (thumbnail) return model
    const pending = this.db.prepare('SELECT id,pending FROM builds WHERE model=? AND pending>0').get(id)
    if (pending) {
      const target = Number(pending.pending)
      const state = initial(Number(pending.id))
      state.steps[0].smooth = model.draft.smooth
      const next = this.built(id, model.name, state)
      const changed = family(
        next.parts.map((p) => p.shape!),
        target
      )
      for (const p of next.parts) {
        const edit = model.draft.edits[p.key]
        if (!edit) continue
        const copy = { ...edit }
        // The request included these values, so the answer already keeps or replaces them.
        if (changed.has(p.shape!.id)) {
          delete copy.pose
          delete copy.color
          delete copy.roughness
        }
        if (Object.keys(copy).length) next.draft.edits[p.key] = copy
      }
      if (model.draft.walk) {
        const w = renewTips(bind(model.draft.walk, next.parts), next.parts, next.draft.edits)
        next.draft.walk = { ...w, rest: reposition(w, model, next.parts, next.draft.edits) }
      }
      const face = model.draft.face
      const keys = new Set(next.parts.map((p) => p.key))
      if (model.draft.faceLost || (face && ![face.left, face.right, ...face.mouth].every((k) => keys.has(k))))
        next.draft.faceLost = true
      model.proposal = { target, model: next, untouched: compare(model, next, target) }
    }
    this.active = { model, history: h, source: Buffer.from(model.bytes) }
    return model
  }

  private activate(id: number, name: string, source: Buffer, history: History, info: ReturnType<typeof describe>) {
    const model: Model = { id, name, bytes: source, ...info, draft: draft(history) }
    this.active = { model, history, source }
    return model
  }

  get model() {
    return this.active?.model
  }

  // Finish synchronously, without replacing the model opened during the AI request.
  finishRequest<T>(id: number | undefined, apply: () => T): T {
    const current = this.active
    if (id && current?.model.id === id) return apply()
    try {
      if (id) this.load(id)
      return apply()
    } finally {
      this.active = current
    }
  }

  target(id: number, key: string): Target {
    const model = this.model
    const root = model?.parts.find((p) => p.key === key)?.shape
    if (!model || model.id !== id || model.proposal || !root) throw new Error('고칠 부위를 다시 골라 주세요.')
    const current = { name: model.name, parts: model.parts.map((p) => p.shape!) }
    const context = model.parts.map((p) => {
      const edit = model.draft.edits[p.key]
      const shape = p.shape!
      return {
        ...shape,
        ...edit?.pose,
        color: edit?.color ?? shape.color,
        roughness: edit?.roughness ?? shape.roughness
      }
    })
    return { id: root.id, current, context }
  }

  propose(id: number, target: number, { design, glb, request }: Build) {
    const { current } = this.target(id, 'Part_' + target)
    const original = this.db.prepare('SELECT glb FROM builds WHERE id=?').get(this.model!.draft.build)!
      .glb as Uint8Array
    glb = replaceParts(Buffer.from(original), glb, family(current.parts, target))
    this.prepareWrite()
    const previous = this.active
    this.db.exec('BEGIN')
    try {
      this.db
        .prepare('INSERT INTO builds(model,request,design,glb,pending) VALUES(?,?,?,?,?)')
        .run(id, request, JSON.stringify(design), glb, target)
      const model = this.read(id)
      this.db.exec('COMMIT')
      return model
    } catch (error) {
      this.active = previous
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw error
    }
  }

  resolve(id: number, apply: boolean) {
    const proposal = this.model?.proposal
    if (!this.active || this.active.model.id !== id || !proposal) throw new Error('고친 모습이 없습니다.')
    this.prepareWrite()
    const { build, smooth, edits } = proposal.model.draft
    this.db.exec('BEGIN')
    try {
      if (apply) {
        const h = structuredClone(this.active.history)
        const { face, motions } = h.steps[h.cursor]
        const { faceLost } = proposal.model.draft
        const held = keepAtMouth(
          { model: this.active.model, face },
          { model: proposal.model, face: faceLost ? undefined : face },
          motions?.gesture,
          motions?.clips
        )
        append(h, {
          ...(faceLost ? { faceLost: true } : face ? { face } : {}),
          build,
          smooth,
          edits,
          ...(proposal.model.draft.walk
            ? split(proposal.model.draft.walk, held.gesture, held.clips)
            : {})
        })
        this.writeHistory(id, h)
        this.db.prepare('UPDATE builds SET pending=0 WHERE id=?').run(build)
      } else this.db.prepare('DELETE FROM builds WHERE id=?').run(build)
      this.db.exec('COMMIT')
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw error
    }
    return this.load(id)
  }

  private checkLocked(keys: string[], h: History) {
    const { model } = this.active!
    const { build, edits } = h.steps[h.cursor]
    const parts = build === model.draft.build ? model.parts : this.built(model.id, model.name, h).parts
    const shape = (list: Model['parts'], key: string) => list.find((p) => p.key === key)?.shape
    const changed = keys.some(
      (key) =>
        !isDeepStrictEqual(edits[key], model.draft.edits[key]) ||
        !isDeepStrictEqual(shape(parts, key), shape(model.parts, key))
    )
    if (changed) throw new Error('이 판을 불러오면 잠근 부위가 바뀝니다. 잠금을 풀고 다시 해 주세요.')
  }

  change(cmd: Mutation) {
    if (this.model?.proposal) throw new Error('먼저 고친 모습을 적용하거나 버려 주세요.')
    if (!this.active || this.active.model.id !== cmd.id) throw new Error('모델을 다시 열어 주세요.')
    const h = structuredClone(this.active.history)
    if (cmd.op === 'undo' && h.cursor > 0) h.cursor--
    if (cmd.op === 'redo' && h.cursor + 1 < h.steps.length) h.cursor++
    if (cmd.op === 'version') h.versions.push(h.steps[h.cursor])
    if (cmd.op === 'restore') {
      const next = cmd.version === 0 ? { build: h.original, smooth: null, edits: {} } : h.versions[cmd.version - 1]
      if (!next) throw new Error('해당 판을 찾을 수 없습니다.')
      append(h, next)
    }
    if ('locked' in cmd && cmd.locked) this.checkLocked(cmd.locked, h)
    if (cmd.op === 'walk') {
      if (!this.active.model.creation) throw new Error('앱에서 만든 캐릭터를 고르세요.')
      const { rig, motions, ...step } = h.steps[h.cursor]
      append(
        h,
        cmd.walk
          ? { ...step, ...split(bind(cmd.walk, this.active.model.parts), motions?.gesture, motions?.clips) }
          : step
      )
    }
    if (cmd.op === 'face') {
      const { left, right, mouth } = cmd.face
      const keys = new Set(this.active.model.parts.map((p) => p.key))
      if (![left, right, ...mouth].every((k) => keys.has(k))) throw new Error('얼굴 부위를 다시 짚어 주세요.')
      const { faceLost, ...step } = h.steps[h.cursor]
      const { model } = this.active
      const held = keepAtMouth({ model, face: step.face }, { model, face: cmd.face }, step.motions?.gesture, step.motions?.clips)
      append(h, {
        ...step,
        ...(model.draft.walk && split(model.draft.walk, held.gesture, held.clips)),
        face: cmd.face
      })
    }
    if (cmd.op === 'clips') {
      const step = h.steps[h.cursor]
      if (!step.motions?.walk) throw new Error('걷기를 먼저 만들어 주세요.')
      append(h, { ...step, motions: { ...step.motions, clips: cmd.clips } })
    }
    if (cmd.op === 'gesture') {
      const step = h.steps[h.cursor]
      if (!step.motions?.walk) throw new Error('걷기를 먼저 만들어 주세요.')
      append(h, {
        ...step,
        motions: {
          walk: step.motions.walk,
          ...(step.motions.clips && { clips: step.motions.clips }),
          ...(cmd.gesture && { gesture: cmd.gesture })
        }
      })
    }
    if (cmd.op === 'shade' && this.active.model.creation) append(h, { ...h.steps[h.cursor], smooth: cmd.smooth })
    if (cmd.op === 'edit' || cmd.op === 'editMany') {
      const { model } = this.active
      const changes = cmd.op === 'edit' ? { [cmd.key]: cmd.value } : cmd.values
      const step = h.steps[h.cursor]
      const next = { ...step.edits }
      for (const [key, patch] of Object.entries(changes)) {
        const part = model.parts.find((p) => p.key === key)
        if (!part) throw new Error('해당 부위를 찾을 수 없습니다.')
        if (patch.pose && !part.shape) throw new Error('가져온 모델의 모양은 바꿀 수 없습니다.')
        const value = { ...next[key], ...patch }
        if (value.label === part.name) delete value.label
        if (value.color === part.color) delete value.color
        if (part.unlit || value.roughness === part.roughness) delete value.roughness
        if (Object.keys(value).length) next[key] = value
        else delete next[key]
      }
      const updated = { ...step, edits: next }
      if (Object.values(changes).some((patch) => patch.pose) && step.rig && model.draft.walk)
        updated.rig = { ...step.rig, rest: reposition(model.draft.walk, model, model.parts, next) }
      append(h, updated)
    }
    this.writeHistory(cmd.id, h)
    if (
      h.steps[h.cursor].build !== this.active.model.draft.build ||
      h.steps[h.cursor].smooth !== this.active.model.draft.smooth
    )
      return this.load(cmd.id).draft
    this.active.history = h
    this.active.model.draft = draft(h)
    return this.active.model.draft
  }

  games(id: number, character = false) {
    this.checkFile()
    // Positive keys belong to the first publication, zero to the floor.
    // A character made from a published prop gets its own IDs and settings.
    const choices = games(this.path, this.db, character && this.model?.id === id && this.model.prop ? -id : id)
    if (id !== 0 || !this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='floors'").get()) return choices
    const drafts = this.db.prepare('SELECT * FROM floors ORDER BY rowid DESC').all()
    for (const game of choices) {
      const row = drafts.find((r) => r.game === game.gameId)
      if (!row || game.view !== 'quarter' || game.tileSize % 2) continue
      game.floor = floor.parse({
        ...JSON.parse(String(row.draft)),
        tileSize: game.tileSize,
        version: game.version,
        gameId: game.gameId
      })
    }
    return choices.sort((a, b) => Number(b.gameId === drafts[0]?.game) - Number(a.gameId === drafts[0]?.game))
  }
  paint(p: Floor) {
    this.prepareWrite()
    this.db.exec('CREATE TABLE IF NOT EXISTS floors(game TEXT PRIMARY KEY,draft TEXT)')
    this.db.prepare('INSERT OR REPLACE INTO floors VALUES(?,?)').run(p.gameId, JSON.stringify(p))
  }
  floor(p: Floor) {
    this.prepareWrite()
    return publishFloor(this.path, this.db, p)
  }
  prop(id: number, picture: PropPicture) {
    const model = this.model
    if (
      !model?.creation ||
      model.id !== id ||
      model.proposal ||
      model.prop === false ||
      (model.draft.walk && !allowsProp(model.draft.walk))
    )
      throw new Error('소품 모델을 다시 열어 주세요.')
    this.prepareWrite()
    const edition = publishProp(this.path, this.db, id, model.name, picture)
    model.prop = true
    return edition
  }
  send(id: number, pictures: Pictures) {
    const model = this.model
    if (!model?.draft.walk || (model.prop && !allowsProp(model.draft.walk)) || model.id !== id || model.proposal)
      throw new Error('먼저 걷기를 만들어 주세요.')
    this.prepareWrite()
    const edition = publish(this.path, this.db, model.prop ? -id : id, model.name, pictures, model.draft.walk)
    model.prop ??= false
    return edition
  }

  save(id: number, file: string) {
    if (!this.active || this.active.model.id !== id) throw new Error('모델을 다시 열어 주세요.')
    if (extname(file).toLowerCase() !== '.glb') throw new Error('파일 이름 끝에 .glb를 붙여 주세요.')
    const previous = statSync(file, { throwIfNoEntry: false })
    // Compare files, not paths: macOS ignores case and Unicode composition in names.
    const original = this.db
      .prepare('SELECT source FROM models')
      .all()
      .some((row) => {
        const stat = statSync(String(row.source), { throwIfNoEntry: false })
        return previous && stat?.ino === previous.ino && stat.dev === previous.dev
      })
    if (original) {
      throw new Error('가져온 원본입니다. 다른 이름으로 저장해 주세요.')
    }
    const { source, history } = this.active
    const step = history.steps[history.cursor]
    const edited = exportModel(source, step.edits)
    const clip = walking(step)
    const bytes = clip ? animate(edited, clip, step.motions?.clips) : edited
    const temp = file + '.' + randomUUID() + '.tmp'
    try {
      writeFileSync(temp, bytes, { flag: 'wx', flush: true })
      const check = readFileSync(temp)
      if (!check.equals(bytes)) throw new Error('다시 읽은 파일이 다릅니다.')
      inspectGlb(check, { decodeTextures: true })
      renameSync(temp, file)
    } finally {
      rmSync(temp, { force: true })
    }
  }
}
