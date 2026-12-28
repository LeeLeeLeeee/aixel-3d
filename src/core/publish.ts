import { sample, type Walk } from '../shared/walk'
import type { Floor } from '../shared/floor'
import { floorFiles } from './floor'
import { createHash, randomUUID } from 'node:crypto'
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { basename, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { PNG } from 'pngjs'
import { z } from 'zod'
import { isWalk, isIdle, views, type Pictures, type PropPicture } from '../shared/pictures'
import { games, madeFor, remember } from './targets'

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

function destination(
  root: string,
  db: DatabaseSync,
  id: number,
  kind: 'character' | 'prop' | 'tileset',
  p: Pictures | PropPicture | Floor
) {
  const game = games(root, db, id).find((g) => g.gameId === p.gameId)
  if (
    !game ||
    game.version !== p.version ||
    (p.gameId &&
      (game.view !== ('view' in p ? p.view ?? 'quarter' : 'quarter') || ('tileSize' in p && game.tileSize !== p.tileSize)))
  )
    throw new Error('게임 설정이 바뀌었습니다. 보내기를 다시 열어 주세요.')
  if ('scale' in p && game.scale !== undefined && p.scale !== game.scale && p.previousScale !== game.scale)
    throw new Error('게임의 기준 크기가 바뀌었습니다. 보내기를 다시 열어 주세요.')
  const { libraryId, assetId, edition } = identity(root, db, id)
  let parent = root
  for (const folder of p.gameId ? ['exports-by-game', p.gameId] : ['exports']) {
    parent = join(parent, folder)
    if (!stat(parent)) mkdirSync(parent)
    if (!stat(parent)?.isDirectory()) throw new Error('보관함의 내보내기 폴더를 확인해 주세요.')
  }
  const dest = join(parent, assetId),
    // The game looks for eight hex digits when a swap into its own folder was cut short.
    backup = join(parent, '.old-' + (p.gameId ? assetId.slice(0, 8) : assetId))
  if (!stat(dest) && stat(backup)?.isDirectory()) renameSync(backup, dest)
  const previous = stat(dest)
  if (previous && !previous.isDirectory()) throw new Error('묶음 폴더를 확인해 주세요.')
  const old = previous ? JSON.parse(readFileSync(join(dest, 'export.json'), 'utf8')) : undefined
  if (previous && (old?.assetId !== assetId || old.libraryId !== libraryId || !Number.isSafeInteger(old.exportVersion)))
    throw new Error('앞서 보낸 묶음 정보를 확인해 주세요.')
  const exportVersion = Math.max(edition, old?.exportVersion ?? 0) + 1

  if (old && old.kind !== kind) throw new Error('이미 다른 종류로 보낸 모델입니다.')
  // A killed app can leave these behind. The library lock rules out another writer.
  if (previous) rmSync(backup, { recursive: true, force: true })
  for (const name of readdirSync(parent))
    if (name.startsWith('.tmp-')) rmSync(join(parent, name), { recursive: true, force: true })
  const creationHeight = 'motions' in p ? madeFor(db, game, p, old?.creationHeight) : undefined
  return { libraryId, assetId, exportVersion, parent, dest, backup, previous, old, kind, p, creationHeight, referenceHeight: game.referenceHeight }
}

// Model IDs begin at 1. Each library has one yard with a separate draft per game.
export function publishFloor(root: string, db: DatabaseSync, p: Floor) {
  return writeBundle(db, 0, '마당 바닥', destination(root, db, 0, 'tileset', p), floorFiles(p), {})
}

export function publishProp(root: string, db: DatabaseSync, id: number, name: string, p: PropPicture) {
  const target = destination(root, db, id, 'prop', p)
  const { image, width, height, anchor, collision, footprint, bakedShadow, tileSize } = p
  return writeBundle(
    db,
    id,
    name,
    target,
    {
      'prop.png': png(image, width, height),
      'prop.json': json({ anchor, collision, footprint, bakedShadow, tileSize, display: 'smooth' }),
      'asset.json': json({ version: 1, kind: 'prop' })
    },
    {}
  )
}

export function publish(root: string, db: DatabaseSync, id: number, name: string, p: Pictures, walk: Walk) {
  const { width: frameWidth, height: frameHeight, ground: directionGroundY, view } = p
  const { directions: drawn } = views[view]
  const target = destination(root, db, id, 'character', p)
  const { old } = target
  const files: Record<string, Buffer> = {}
  const motions: Record<string, object> = {}
  const refs: Record<string, object> = {}
  // Keep direction IDs even while a different view omits those sheets.
  // Older libraries can hold two names that differ only in case. The exact one wins.
  const findMotion = db.prepare(
    'SELECT uuid FROM publication_motions WHERE model=? AND name=? COLLATE NOCASE ORDER BY name=? DESC LIMIT 1'
  )
  const priorKey = db.prepare('SELECT name FROM publication_motions WHERE model=? AND uuid=?')
  const addMotion = db.prepare('INSERT INTO publication_motions VALUES(?,?,?)')
  // Match the renderer's phase, independent of projection, squash and direction.
  const size = walk.hop?.size
  for (const [i, dir] of drawn.entries()) {
    for (const {
      name: ofName,
      origin,
      cycle,
      count: frameCount,
      sourceFrames,
      directions,
      durations,
      loop,
      strike,
      grounded
    } of p.motions) {
      const suffix = i ? '-' + dir : ''
      const key = ofName + suffix
      const source = (origin ?? ofName) + suffix
      const { png: sheet, strides } = directions[i]
      files[key + '.png'] = png(sheet, frameWidth * frameCount, frameHeight)
      if (i && ofName === '기준그림') continue
      motions[key] = {
        frameWidth,
        frameHeight,
        frameCount,
        directionGroundY,
        durations,
        ...(strike !== undefined && {
          frameIntents: durations.map((_, i) => ({
            intent: i === strike ? '타격' : i < strike ? '준비' : '회수',
            next: '다음'
          }))
        }),
        strides,
        grounded,
        lifts: size && isWalk(cycle ?? ofName)
          ? Array.from({ length: frameCount }, (_, cut) => sample(walk, cut / frameCount).Body.position.y / size)
          : undefined,
        loop:
          isWalk(cycle ?? ofName) || isIdle(cycle ?? ofName)
            ? frameCount > 1 || undefined
            : ofName === '기준그림'
              ? undefined
              : loop ?? false,
        ...(i ? { of: ofName, dir } : {})
      }
      const saved = findMotion.get(id, source, source)
      // An old display name can now belong to a different motion.
      const prior = old?.motions?.[source]?.motionId ?? (cycle && old?.motions?.[key]?.motionId)
      const owner = !saved && prior ? priorKey.get(id, prior) : undefined
      const reuse = !owner || (cycle && owner.name === key)
      const motionId = z.uuid().parse(saved?.uuid ?? (reuse ? prior : undefined) ?? randomUUID())
      if (!saved) addMotion.run(id, source, motionId)
      refs[key] = { motionId, cutIds: Array.from({ length: frameCount }, (_, j) => 'phase-' + (sourceFrames?.[j] ?? (24 * j) / frameCount)) }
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
  return writeBundle(db, id, name, target, files, refs, walk.quadruped)
}
function writeBundle(
  db: DatabaseSync,
  id: number,
  name: string,
  target: ReturnType<typeof destination>,
  files: Record<string, Buffer>,
  refs: Record<string, object>,
  quadruped = false
) {
  const { libraryId, assetId, exportVersion, parent, dest, backup, previous, kind, p } = target
  const hashes = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, digest(v)]))
  files['export.json'] = json({
    version: 2,
    libraryId,
    assetId,
    exportVersion,
    exportedAt: new Date().toISOString(),
    kind,
    name,
    goal: kind === 'character' ? 'move' : undefined,
    profile: null,
    creationHeight: target.creationHeight,
    targetProfile: p.gameId ? { gameId: p.gameId, version: p.version } : undefined,
    targetCamera: p.gameId && 'motions' in p ? p.view : undefined,
    materials:
      kind === 'tileset'
        ? { upper: { source: 'words', description: '흙길' }, lower: { source: 'words', description: '잔디' } }
        : undefined,
    motions: refs,
    rig: {
      body: kind === 'character' ? (quadruped ? 'quadruped' : 'biped') : null,
      weaponPart: false,
      hasPartRig: false
    },
    files: hashes
  })
  const temp = mkdtempSync(join(parent, '.tmp-'))
  try {
    for (const [key, data] of Object.entries(files)) writeFileSync(join(temp, key), data, { flag: 'wx' })
    if (previous) renameSync(dest, backup)
    try {
      renameSync(temp, dest)
    } catch (error) {
      if (previous) renameSync(backup, dest)
      throw error
    }
    if ('scale' in p) remember(db, id, name, p, target.referenceHeight)
    db.prepare('UPDATE publications SET edition=? WHERE model=?').run(exportVersion, id)
    if (previous) rmSync(backup, { recursive: true })
    return exportVersion
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}
