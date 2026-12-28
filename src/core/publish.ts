import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { PNG } from 'pngjs'
import { z } from 'zod'
import { timing, views, type Pictures } from '../shared/pictures'
import type { Walk } from '../shared/walk'

const json = (value: unknown) => Buffer.from(JSON.stringify(value, null, 2) + '\n')
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex')
const stat = (file: string) => lstatSync(file, { throwIfNoEntry: false })
export function createManifest(root: string) {
  const libraryId = randomUUID()
  writeFileSync(
    join(root, 'library.json'),
    json({ schemaVersion: 1, app: 'aixel-3d', libraryId, name: basename(root), createdAt: new Date().toISOString() }),
    { flag: 'wx' }
  )
  return libraryId
}

function identity(root: string, db: DatabaseSync, id: number) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS publications(model INTEGER PRIMARY KEY, library TEXT, asset TEXT, edition INTEGER)'
  )
  db.exec(
    'CREATE TABLE IF NOT EXISTS publication_motions(model INTEGER, name TEXT, uuid TEXT, PRIMARY KEY(model,name))'
  )
  const row = db.prepare('SELECT * FROM publications WHERE model=?').get(id)
  const file = join(root, 'library.json')
  const entry = stat(file)
  if (!entry && !db.prepare('SELECT 1 FROM publications LIMIT 1').get()) createManifest(root)
  if (!stat(file)?.isFile()) throw new Error('보관함의 library.json을 찾을 수 없습니다.')
  const info = JSON.parse(readFileSync(file, 'utf8'))
  if (
    info.app !== 'aixel-3d' ||
    info.schemaVersion !== 1 ||
    !z.uuid().safeParse(info.libraryId).success ||
    db.prepare('SELECT 1 FROM publications WHERE library<>? LIMIT 1').get(info.libraryId)
  )
    throw new Error('이 3D 보관함의 library.json이 아닙니다. 원래 파일을 확인해 주세요.')
  const assetId = row ? z.uuid().parse(row.asset) : randomUUID()
  if (!row) db.prepare('INSERT INTO publications VALUES(?,?,?,0)').run(id, info.libraryId, assetId)
  return { libraryId: String(info.libraryId), assetId, edition: Number(row?.edition ?? 0) }
}

function png(bytes: Uint8Array, width: number, height: number) {
  const data = Buffer.from(bytes)
  if (data.length < 33 || data.readUInt32BE(16) !== width || data.readUInt32BE(20) !== height)
    throw new Error('보낼 그림 크기가 맞지 않습니다.')
  PNG.sync.read(data)
  return data
}

export function publish(root: string, db: DatabaseSync, id: number, name: string, w: Walk, p: Pictures) {
  const { width: frameWidth, height: frameHeight, ground: directionGroundY, count, view } = p
  const { directions: drawn } = views[view]
  const { libraryId, assetId, edition } = identity(root, db, id)
  const parent = join(root, 'exports')
  if (!stat(parent)) mkdirSync(parent)
  if (!stat(parent)?.isDirectory()) throw new Error('보관함의 exports 폴더를 확인해 주세요.')
  const dest = join(parent, assetId),
    backup = join(parent, '.old-' + assetId)
  if (!stat(dest) && stat(backup)?.isDirectory()) renameSync(backup, dest)
  const previous = stat(dest)
  if (previous && !previous.isDirectory()) throw new Error('묶음 폴더를 확인해 주세요.')
  const old = previous ? JSON.parse(readFileSync(join(dest, 'export.json'), 'utf8')) : undefined
  if (previous && (old?.assetId !== assetId || old.libraryId !== libraryId || !Number.isSafeInteger(old.exportVersion)))
    throw new Error('앞서 보낸 묶음 정보를 확인해 주세요.')
  const exportVersion = Math.max(edition, old?.exportVersion ?? 0) + 1
  const files: Record<string, Buffer> = {}
  const motions: Record<string, object> = {}
  const refs: Record<string, object> = {}
  // Keep direction IDs even while a different view omits those sheets.
  const findMotion = db.prepare('SELECT uuid FROM publication_motions WHERE model=? AND name=?')
  const addMotion = db.prepare('INSERT INTO publication_motions VALUES(?,?,?)')
  for (const [i, dir] of drawn.entries()) {
    const idle = png(p.sheets[i].idle, frameWidth, frameHeight)
    const walk = png(p.sheets[i].walk, frameWidth * count, frameHeight)
    for (const ofName of ['기준그림', '대기', '걷기']) {
      const key = ofName + (i ? '-' + dir : '')
      const walking = ofName === '걷기'
      files[key + '.png'] = walking ? walk : idle
      if (i && ofName === '기준그림') continue
      const frameCount = walking ? count : 1
      const { durations, strides } = timing(w, p, dir)
      motions[key] = {
        frameWidth,
        frameHeight,
        frameCount,
        directionGroundY,
        ...(walking ? { loop: true, durations, strides } : {}),
        ...(i ? { of: ofName, dir } : {})
      }
      const saved = findMotion.get(id, key)
      const motionId = z.uuid().parse(saved?.uuid ?? old?.motions?.[key]?.motionId ?? randomUUID())
      if (!saved) addMotion.run(id, key, motionId)
      refs[key] = { motionId, cutIds: Array.from({ length: frameCount }, (_, j) => 'phase-' + (24 * j) / frameCount) }
    }
  }
  const directions =
    view === 'side'
      ? undefined
      : {
          set: view,
          base: drawn[0],
          drawn,
          flip: {},
          groundY: Object.fromEntries(drawn.map((d) => [d, directionGroundY]))
        }
  const kind = 'character'
  files['asset.json'] = json({ version: 1, kind, display: 'smooth', directions, motions })
  const hashes = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, digest(v)]))
  files['export.json'] = json({
    version: 2,
    libraryId,
    assetId,
    exportVersion,
    exportedAt: new Date().toISOString(),
    kind,
    name,
    goal: 'move',
    profile: null,
    motions: refs,
    rig: { body: 'biped', weaponPart: false, hasPartRig: false },
    files: hashes
  })
  const temp = mkdtempSync(join(parent, '.tmp-'))
  try {
    for (const [key, data] of Object.entries(files)) writeFileSync(join(temp, key), data, { flag: 'wx' })
    if (previous) {
      if (stat(backup)) throw new Error('앞서 보낸 묶음의 백업 폴더를 확인해 주세요.')
      renameSync(dest, backup)
    }
    try {
      renameSync(temp, dest)
    } catch (error) {
      if (previous) renameSync(backup, dest)
      throw error
    }
    db.prepare('UPDATE publications SET edition=? WHERE model=?').run(exportVersion, id)
    if (previous) rmSync(backup, { recursive: true })
    return exportVersion
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}
