import { DatabaseSync } from 'node:sqlite'
import { closeSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { edits, type Command, type Draft, type LibraryView, type Model } from '../shared/studio'
import { checkEditable, describe, exportModel } from './materials'
import { design, type Design } from '../shared/shapes'
import { inspectGlb, MAX_GLB_BYTES } from './glb'

const snapshot = z.object({ build: z.int().nonnegative(), edits })
const history = z.object({
  original: z.int().nonnegative(),
  steps: z.array(snapshot).min(1),
  cursor: z.int().nonnegative(),
  versions: z.array(snapshot)
})
function initial(build: number): History {
  return { original: build, steps: [{ build, edits: {} }], cursor: 0, versions: [] }
}
type History = z.infer<typeof history>
type Mutation = Exclude<Extract<Command, { id: number }>, { op: 'load' | 'save' | 'revise' | 'apply' | 'discard' }>

function draft({ steps, cursor, versions }: History): Draft {
  const step = steps[cursor]
  const current = versions.findLastIndex((v) => isDeepStrictEqual(v, step))
  return {
    ...step,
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
          'BEGIN; CREATE TABLE models(id INTEGER PRIMARY KEY, name TEXT, source TEXT, glb BLOB, history TEXT); PRAGMA user_version=2; COMMIT'
        )
      if (this.db.prepare('PRAGMA user_version').get()?.user_version !== 2)
        throw new Error('열 수 없는 보관함 형식입니다.')
      this.list()
      this.db.exec(
        'CREATE TABLE IF NOT EXISTS builds(id INTEGER PRIMARY KEY, model INTEGER, request TEXT, design TEXT, glb BLOB, pending INTEGER DEFAULT 0)'
      )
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

  list(): LibraryView {
    const rows = this.db
      .prepare("SELECT id,name,json_array_length(history,'$.versions') AS versions FROM models ORDER BY id DESC")
      .all()
    return {
      path: this.path,
      assets: rows.map((r) => ({ id: Number(r.id), name: String(r.name), versions: Number(r.versions) }))
    }
  }

  import(file: string) {
    this.checkFile()
    if (statSync(file).size > MAX_GLB_BYTES) throw new Error('GLB 크기는 64 MiB까지입니다.')
    const source = readFileSync(file)
    checkEditable(source)
    const info = describe(source)
    const name = basename(file, extname(file))
    const h = initial(0)
    const result = this.db
      .prepare('INSERT INTO models(name,source,glb,history) VALUES(?,?,?,?)')
      .run(name, realpathSync(file), source, JSON.stringify(h))
    return this.activate(Number(result.lastInsertRowid), name, source, h, info)
  }

  create({ design, glb, request }: { design: Design; glb: Buffer; request: string }) {
    this.checkFile()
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
    this.checkFile()
    this.db.prepare('UPDATE models SET history=? WHERE id=?').run(JSON.stringify(h), id)
  }

  private built(id: number, name: string, h: History): Model {
    const state = draft(h)
    const build = this.db.prepare('SELECT * FROM builds WHERE model=? AND id=?').get(id, state.build)
    if (!build || !(build.glb instanceof Uint8Array)) throw new Error('만든 모델을 찾을 수 없습니다.')
    const plan = design.parse(JSON.parse(String(build.design)))
    const bytes = Buffer.from(build.glb)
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
      creation: { request: String(build.request), explanation: plan.explanation, original: h.original === state.build }
    }
  }

  load(id: number): Model {
    const row = this.db.prepare('SELECT name,glb,history FROM models WHERE id=?').get(id)
    if (!row) throw new Error('모델을 찾을 수 없습니다.')
    const h = history.parse(JSON.parse(String(row.history)))
    if (!h.steps[h.cursor]) throw new Error('변경 기록의 순서가 맞지 않습니다.')
    if (row.glb instanceof Uint8Array) {
      const source = Buffer.from(row.glb)
      return this.activate(id, String(row.name), source, h, describe(source))
    }
    const model = this.built(id, String(row.name), h)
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

  change(cmd: Mutation) {
    if (!this.active || this.active.model.id !== cmd.id) throw new Error('모델을 다시 열어 주세요.')
    const h = structuredClone(this.active.history)
    if (cmd.op === 'undo' && h.cursor > 0) h.cursor--
    if (cmd.op === 'redo' && h.cursor + 1 < h.steps.length) h.cursor++
    if (cmd.op === 'version') h.versions.push(h.steps[h.cursor])
    if (cmd.op === 'restore') {
      const next = cmd.version === 0 ? { build: h.original, edits: {} } : h.versions[cmd.version - 1]
      if (!next) throw new Error('해당 판을 찾을 수 없습니다.')
      append(h, next)
    }
    if (cmd.op === 'edit') {
      const part = this.active.model.parts.find((p) => p.key === cmd.key)
      if (!part) throw new Error('해당 부위를 찾을 수 없습니다.')
      if (cmd.value.pose && !part.shape) throw new Error('가져온 모델의 모양은 바꿀 수 없습니다.')
      const step = h.steps[h.cursor]
      const next = { ...step.edits }
      const value = { ...next[part.key], ...cmd.value }
      if (value.label === part.name) delete value.label
      if (value.color === part.color) delete value.color
      if (part.unlit || value.roughness === part.roughness) delete value.roughness
      if (Object.keys(value).length) next[part.key] = value
      else delete next[part.key]
      append(h, { build: step.build, edits: next })
    }
    this.writeHistory(cmd.id, h)
    if (h.steps[h.cursor].build !== this.active.model.draft.build) return this.load(cmd.id).draft
    this.active.history = h
    this.active.model.draft = draft(h)
    return this.active.model.draft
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
    const bytes = exportModel(source, history.steps[history.cursor].edits)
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
