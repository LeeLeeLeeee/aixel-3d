import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { counts, type Game, type Pictures, type PropPicture } from '../shared/pictures'

const profile = z.object({
  schemaVersion: z.literal(1),
  gameId: z.string().regex(/^[a-zA-Z0-9_-]+$/),
  name: z.string().optional(),
  folderName: z.string().optional(),
  version: z.int().positive(),
  referenceHeight: z.number().positive().optional().catch(undefined),
  screenHeight: z.int().positive().optional().catch(undefined),
  camera: z.enum(['quarter', 'top-down', 'side']),
  tileSize: z.object({ width: z.int().min(8).max(64) })
})
// The picture already in the bundle. A prop has no record of the scale it was sent at.
function sentSize(root: string, db: DatabaseSync, id: number, gameId: string): [number, number] | undefined {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='publications'").get()) return
  const row = db.prepare('SELECT asset FROM publications WHERE model=?').get(id)
  const file = row && join(root, gameId ? join('exports-by-game', gameId) : 'exports', String(row.asset), 'prop.png')
  if (!file || !lstatSync(file, { throwIfNoEntry: false })?.isFile()) return
  const head = readFileSync(file)
  return head.length < 24 ? undefined : [head.readUInt32BE(16), head.readUInt32BE(20)]
}
export function games(root: string, db: DatabaseSync, id: number) {
  const result: Game[] = []
  const folder = join(root, 'profiles')
  if (lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue
      try {
        const p = profile.parse(JSON.parse(readFileSync(join(folder, entry.name), 'utf8')))
        if (entry.name !== p.gameId + '.json') continue
        result.push({
          gameId: p.gameId,
          name: p.name || p.folderName || p.gameId,
          version: p.version,
          view: p.camera,
          referenceHeight: p.referenceHeight,
          screenHeight: p.screenHeight,
          tileSize: p.tileSize.width
        })
      } catch {
        continue
      }
    }
  }
  result.push({ gameId: '', name: '보관함 공통', view: 'quarter', tileSize: 64 })
  // Looking at the send screen must not write to the library.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='send_settings'").get()) return result
  const scale = db.prepare('SELECT * FROM game_scale WHERE game=?')
  const settings = db.prepare('SELECT * FROM send_settings WHERE model=? AND game=?')
  const areas = db.prepare("SELECT 1 FROM sqlite_master WHERE name='block_areas'").get()
    ? db.prepare('SELECT area FROM block_areas WHERE model=? AND game=?')
    : undefined
  for (const game of result) {
    const row = scale.get(game.gameId)
    if (row) {
      game.scale = Number(row.scale)
      if (row.image instanceof Uint8Array)
        game.guide = {
          name: String(row.name),
          ground: Number(row.ground),
          url: 'data:image/png;base64,' + Buffer.from(row.image).toString('base64')
        }
    }
    const saved = settings.get(id, game.gameId)
    if (!saved) continue
    game.percent = Number(saved.percent)
    game.sent = sentSize(root, db, id, game.gameId)
    const area = areas?.get(id, game.gameId)?.area ?? saved.footprint
    if (typeof area === 'string' && (!game.gameId || saved.view === game.view)) game.area = JSON.parse(area)
    if (!game.gameId && saved.tile) game.tileSize = Number(saved.tile)
    if (!game.gameId && (saved.view === 'quarter' || saved.view === 'top-down' || saved.view === 'side'))
      game.view = saved.view
    game.count = counts.find((n) => n === saved.walk)
    game.idle = counts.find((n) => n === saved.idle)
  }
  const last =
    db.prepare('SELECT game FROM send_settings WHERE model=? ORDER BY rowid DESC LIMIT 1').get(id) ??
    db.prepare('SELECT game FROM send_settings ORDER BY rowid DESC LIMIT 1').get()
  return result.sort((a, b) => Number(b.gameId === last?.game) - Number(a.gameId === last?.game))
}

// The shared px per metre may come from an earlier app (192px) or from a prop. Only a recorded height says who fits it.
export function madeFor(db: DatabaseSync, game: Game, p: Pictures, sent?: number) {
  const percent = p.percent ?? 100
  if (p.scale !== game.scale) return game.referenceHeight
  if (percent !== 100) return (percent === game.percent ? sent : undefined) ?? game.referenceHeight
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='scale_heights'").get()) return
  const row = db.prepare('SELECT height FROM scale_heights WHERE game=? AND scale=?').get(p.gameId, p.scale)
  return row ? Number(row.height) : undefined
}

export function remember(
  db: DatabaseSync,
  id: number,
  name: string,
  p: Pictures | PropPicture,
  referenceHeight?: number
) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS game_scale(game TEXT PRIMARY KEY, scale REAL, name TEXT, ground INTEGER, image BLOB); CREATE TABLE IF NOT EXISTS send_settings(model INTEGER,game TEXT,view TEXT,walk INTEGER,idle INTEGER,percent INTEGER,tile INTEGER,PRIMARY KEY(model,game))'
  )
  // Earlier apps insert exactly seven send_settings values. Keep the blocked cells in their own table.
  db.exec('CREATE TABLE IF NOT EXISTS block_areas(model INTEGER,game TEXT,area TEXT,PRIMARY KEY(model,game))')
  if (
    db
      .prepare('PRAGMA table_info(send_settings)')
      .all()
      .some((c) => c.name === 'footprint')
  )
    db.exec(
      'BEGIN; INSERT OR IGNORE INTO block_areas SELECT model,game,footprint FROM send_settings WHERE footprint IS NOT NULL; ALTER TABLE send_settings DROP COLUMN footprint; COMMIT'
    )
  const before = db.prepare('SELECT scale FROM game_scale WHERE game=?').get(p.gameId)
  if (before?.scale !== p.scale) {
    db.exec('CREATE TABLE IF NOT EXISTS scale_heights(game TEXT PRIMARY KEY, scale REAL, height REAL)')
    if ('motions' in p && referenceHeight)
      db.prepare('INSERT OR REPLACE INTO scale_heights VALUES(?,?,?)').run(p.gameId, p.scale, referenceHeight)
    else db.prepare('DELETE FROM scale_heights WHERE game=?').run(p.gameId)
  }
  if ('motions' in p) {
    const base = p.motions.find((m) => m.name === '기준그림')!
    db.prepare('INSERT OR REPLACE INTO game_scale VALUES(?,?,?,?,?)').run(
      p.gameId,
      p.scale,
      name,
      p.ground,
      base.directions[0].png
    )
  } else {
    db.prepare(
      'INSERT INTO game_scale(game,scale) VALUES(?,?) ON CONFLICT(game) DO UPDATE SET scale=excluded.scale'
    ).run(p.gameId, p.scale)
  }
  const walk = 'motions' in p ? p.motions.find((m) => m.name === '걷기')?.count : null
  const idle = 'motions' in p ? p.motions.find((m) => m.name === '대기')?.count : null
  db.prepare('INSERT OR REPLACE INTO send_settings VALUES(?,?,?,?,?,?,?)').run(
    id,
    p.gameId,
    p.view ?? 'quarter',
    walk ?? null,
    idle ?? null,
    p.percent ?? 100,
    'tileSize' in p ? p.tileSize : null
  )
  if ('footprint' in p)
    db.prepare('INSERT OR REPLACE INTO block_areas VALUES(?,?,?)').run(
      id,
      p.gameId,
      JSON.stringify({ start: p.start ?? [0, 0], cells: p.footprint, measured: p.measured ?? p.footprint })
    )
}
