import { createHash, randomUUID } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  writeFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync
} from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { PNG } from 'pngjs'
import { expect, test } from 'vitest'
import { Library } from '../src/core/library'
import {
  fitArea,
  pictureShift,
  propPicture,
  pictures,
  timing,
  views,
  type Area,
  type Count,
  type Pictures
} from '../src/shared/pictures'
import { firstGesture, gestureTimes, gestureName, letter } from '../src/shared/gesture'
import { suggestHop } from '../src/shared/walk'
import { created, proposal } from './created'

function sheets(view: Pictures['view'], count: Count) {
  const image = (width: number) => PNG.sync.write(new PNG({ width, height: 8 }))
  return pictures.parse({
    view,
    gameId: '',
    width: 8,
    height: 8,
    ground: 7,
    scale: 100,
    motions: ['기준그림', '대기', '걷기'].map((name, i) => {
      const n = [1, 8, count][i]
      return {
        name,
        count: n,
        durations: Array(n).fill(i === 1 ? 251 : 83),
        directions: views[view].directions.map(() => ({
          png: image(8 * n),
          strides: i === 2 ? Array(n).fill(4) : undefined
        }))
      }
    })
  })
}

test('방향과 컷 수에 따라 두 걸음의 거리와 시간이 맞는다', () => {
  const w = proposal()
  const p = { ...sheets('quarter', 12), count: 12 }
  const base = timing(w, p, 'se')
  for (const dir of views.quarter.directions) {
    const t = timing(w, { ...p, count: 24 }, dir)
    expect(t.step).toBeCloseTo(base.step)
    expect(t.strides?.reduce((a, b) => a + b, 0)).toBeCloseTo(2 * base.step)
    expect(t.durations.reduce((a, b) => a + b, 0)).toBe(Math.round(2000 / w.rate))
  }
  const top = { ...sheets('top-down', 8), count: 8 }
  expect(timing(w, top, 'e').step).toBeCloseTo(timing(w, top, 's').step * Math.SQRT2)
  expect(timing(w, { ...p, scale: 0.1 }, 'sw').strides).toBeUndefined()
})

test('시점을 바꿨다가 돌아와도 같은 캐릭터와 동작으로 보내며 잘못된 그림은 앞 판을 덮지 않는다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'publish-'))
  let lib = new Library(dir, true)
  try {
    const manifest = join(dir, 'library.json')
    expect(JSON.parse(readFileSync(manifest, 'utf8')).app).toBe('aixel-3d')
    const { id } = lib.create(created().first)
    const w = proposal()
    w.links = { Part_1: 'Head', Part_2: 'ArmL', Part_3: 'Tail' }
    lib.change({ op: 'walk', id, walk: w })
    lib.close()
    rmSync(manifest)
    lib = new Library(dir, false)
    expect(lib.load(id).draft.walk).toEqual(w)
    expect(existsSync(manifest)).toBe(false)
    const p = sheets('quarter', 12)
    p.motions.push({ ...p.motions[1], name: '공격', strike: 5 })
    expect(
      pictures.safeParse({ ...p, motions: [...p.motions, { ...p.motions[1], name: '추가 공격', strike: 8 }] }).success
    ).toBe(false)
    expect(lib.send(id, p)).toBe(1)
    const exports = join(dir, 'exports')
    const bundle = join(exports, readdirSync(exports)[0])
    const read = (file: string) => JSON.parse(readFileSync(join(bundle, file), 'utf8'))
    const first = read('export.json')
    expect(first.libraryId).toBe(JSON.parse(readFileSync(manifest, 'utf8')).libraryId)
    expect(read('asset.json')).toMatchObject({ display: 'smooth', directions: { drawn: views.quarter.directions } })
    expect(first.files['걷기.png']).toBe(createHash('sha256').update(p.motions[2].directions[0].png).digest('hex'))
    expect(read('asset.json').motions['대기-sw']).toMatchObject({
      frameCount: 8,
      durations: Array(8).fill(251),
      loop: true
    })
    const { motions } = read('asset.json')
    expect(motions['걷기'].frameIntents).toBeUndefined()
    expect(motions['걷기'].lifts).toBeUndefined()
    for (const key of ['공격', '공격-sw', '공격-ne', '공격-nw']) {
      expect(motions[key].frameIntents.map((f: { intent: string }) => f.intent)).toEqual([
        '준비',
        '준비',
        '준비',
        '준비',
        '준비',
        '타격',
        '회수',
        '회수'
      ])
    }
    expect(read('asset.json').motions['걷기-ne'].strides).toEqual(Array(12).fill(4))
    p.motions[2].directions[1].png = p.motions[0].directions[1].png
    expect(() => lib.send(id, p)).toThrow(/크기/)
    expect(read('export.json')).toEqual(first)
    expect(lib.send(id, sheets('side', 6))).toBe(2)
    expect(lib.send(id, sheets('quarter', 24))).toBe(3)
    const last = read('export.json')
    expect(last.assetId).toBe(first.assetId)
    expect(last.motions['걷기-sw'].motionId).toBe(first.motions['걷기-sw'].motionId)
    expect(last.motions['걷기-sw'].cutIds[2]).toBe(first.motions['걷기-sw'].cutIds[1])
  } finally {
    lib.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test.each(['side', 'top-down'] as const)('%s 소품은 같은 시점의 캐릭터 크기를 쓰며 시점이 다른 사진은 보내지 않는다', (view) => {
  const dir = mkdtempSync(join(tmpdir(), 'views-'))
  const lib = new Library(dir, true)
  try {
    const target = { gameId: 'yard', version: 1 }
    mkdirSync(join(dir, 'profiles'), { recursive: true })
    writeFileSync(join(dir, 'profiles/yard.json'), JSON.stringify({
      ...target, schemaVersion: 1, camera: view, tileSize: { width: 16 }
    }))
    const { id } = lib.create(created().first)
    const walk = proposal()
    walk.links = { Part_1: 'Head', Part_2: 'ArmL', Part_3: 'Tail' }
    lib.change({ op: 'walk', id, walk })
    const p = { ...sheets(view, 6), ...target }
    lib.send(id, p)
    const prop = lib.create(created().first)
    expect(lib.games(prop.id)[0]).toMatchObject({ view, scale: 100, guide: { ground: 7 } })
    const shot = propPicture.parse({
      ...target, view, scale: 100, percent: 100, width: 8, height: 8, tileSize: 16,
      footprint: [1, 1], anchor: [4, 8], collision: { x: 1, y: 6, width: 6, height: 2 },
      bakedShadow: true, image: p.motions[0].directions[0].png
    })
    expect(() => lib.prop(prop.id, { ...shot, view: undefined })).toThrow(/게임 설정/)
    lib.prop(prop.id, shot)
    expect(lib.games(prop.id)[0].area?.cells).toEqual([1, 1])
    expect(lib.games(prop.id)[0].sent).toEqual([8, 8])
    const out = join(dir, 'exports-by-game', 'yard')
    const folder = readdirSync(out).find((d) => existsSync(join(out, d, 'prop.png')))!
    expect(JSON.parse(readFileSync(join(out, folder, 'export.json'), 'utf8'))).not.toHaveProperty('targetCamera')
  } finally {
    lib.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('같은 게임은 m당 크기를 함께 쓰고 모델마다 컷 수와 소품 배율을 기억한다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'games-'))
  let lib = new Library(dir, true)
  try {
    const target = { gameId: 'yard', version: 2 }
    const folder = join(dir, 'profiles')
    mkdirSync(folder, { recursive: true })
    const game = {
      ...target, schemaVersion: 1, name: '마당', camera: 'quarter', tileSize: { width: 64, height: 64 }, referenceHeight: 72
    }
    writeFileSync(join(folder, 'yard.json'), JSON.stringify(game))
    writeFileSync(join(folder, 'other.json'), JSON.stringify({ ...game, gameId: 'other' }))
    const { id } = lib.create(created().first)
    const walk = proposal()
    walk.links = { Part_1: 'Head', Part_2: 'ArmL', Part_3: 'Tail' }
    lib.change({ op: 'walk', id, walk })
    const p = { ...sheets('quarter', 6), ...target }
    expect(() => lib.send(id, { ...p, version: 1 })).toThrow(/게임 설정/)
    lib.send(id, p)
    const prop = lib.create(created().first)
    expect(lib.games(prop.id)[0]).toMatchObject({ ...target, scale: 100, guide: { ground: 7 } })
    const shot = propPicture.parse({
      ...target,
      scale: 100,
      percent: 200,
      width: 8,
      height: 8,
      tileSize: 64,
      footprint: [11, 10],
      anchor: [4, 8],
      collision: { x: 1, y: 6, width: 6, height: 2 },
      bakedShadow: true,
      image: p.motions[0].directions[0].png
    })
    expect(() => lib.prop(prop.id, { ...shot, scale: 57 })).toThrow(/기준 크기/)
    lib.prop(prop.id, shot)
    lib.close()
    lib = new Library(dir, false)
    expect(lib.games(id)[0]).toMatchObject({
      ...target, view: 'quarter', count: 6, idle: 8, scale: 100, referenceHeight: 72
    })
    const games = lib.games(prop.id)
    expect(games[0]).toMatchObject({ ...target, percent: 200, scale: 100, guide: { ground: 7 } })
    expect(games.slice(1).every((g) => !g.scale && !g.guide)).toBe(true)
    const out = join(dir, 'exports-by-game', 'yard')
    const dirs = readdirSync(out)
    expect(dirs).toHaveLength(2)
    const character = dirs.find((d) => existsSync(join(out, d, '기준그림.png')))!
    expect(JSON.parse(readFileSync(join(out, character, 'export.json'), 'utf8'))).toMatchObject({
      kind: 'character',
      targetProfile: target,
      creationHeight: 72
    })
    const path = join(
      out,
      dirs.find((d) => existsSync(join(out, d, 'prop.png')))!
    )
    expect(JSON.parse(readFileSync(join(path, 'export.json'), 'utf8'))).toMatchObject({
      kind: 'prop',
      targetProfile: target
    })
    expect(JSON.parse(readFileSync(join(path, 'prop.json'), 'utf8'))).toMatchObject({
      display: 'smooth',
      footprint: [11, 10],
      bakedShadow: true
    })
    const second = lib.create(created().first)
    lib.change({ op: 'walk', id: second.id, walk })
    expect(() => lib.send(second.id, { ...p, scale: 145 })).toThrow(/기준 크기/)
    lib.send(second.id, { ...p, percent: 145.5 })
    lib.load(prop.id)
    lib.prop(prop.id, { ...shot, start: [1, 0], footprint: [7, 6] })
    lib.close()
    lib = new Library(dir, false)
    expect(lib.games(second.id)[0]).toMatchObject({ scale: 100, percent: 145.5 })
    expect(lib.games(id)[0]).toMatchObject({ scale: 100, percent: 100 })
    expect(lib.games(prop.id)[0]).toMatchObject({ scale: 100, percent: 200, area: { start: [1, 0], cells: [7, 6] } })
    lib.load(prop.id)
    lib.prop(prop.id, { ...shot, previousScale: 100, scale: 80 })
    expect(lib.games(prop.id)[0].area).toEqual({ start: [0, 0], cells: [11, 10], measured: [11, 10] })
    expect(lib.games(id)[0]).toMatchObject({ scale: 80, percent: 100 })
    expect(lib.games(second.id)[0]).toMatchObject({ scale: 80, percent: 145.5 })
    lib.load(id)
    expect(() => lib.send(id, { ...p, previousScale: 100 })).toThrow(/기준 크기/)
    lib.close()
    // Earlier apps insert seven values here. A build in between added an eighth column.
    const file = join(dir, 'aixel-3d.sqlite')
    let db = new DatabaseSync(file)
    db.exec(
      `DROP TABLE block_areas; ALTER TABLE send_settings ADD COLUMN footprint TEXT; UPDATE send_settings SET footprint='{"start":[1,0],"cells":[7,6]}' WHERE model=${prop.id}`
    )
    db.close()
    lib = new Library(dir, false)
    expect(lib.games(prop.id)[0].area).toEqual({ start: [1, 0], cells: [7, 6] })
    lib.load(id)
    lib.send(id, { ...p, scale: 80 })
    expect(lib.games(prop.id)[0].area).toEqual({ start: [1, 0], cells: [7, 6] })
    lib.close()
    db = new DatabaseSync(file)
    expect(db.prepare('PRAGMA table_info(send_settings)').all()).toHaveLength(7)
    db.close()
    lib = new Library(dir, false)
  } finally {
    lib.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('보내다 꺼져도 앞 판으로 이어 보내고, 보내기 화면을 보기만 하면 보관함이 바뀌지 않는다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'killed-'))
  let lib = new Library(dir, true)
  try {
    const { id } = lib.create(created().first)
    const walk = proposal()
    walk.links = { Part_1: 'Head', Part_2: 'ArmL', Part_3: 'Tail' }
    lib.change({ op: 'walk', id, walk })
    lib.close()
    const db = readFileSync(join(dir, 'aixel-3d.sqlite'))
    lib = new Library(dir, false)
    lib.load(id)
    expect(lib.games(id)).toHaveLength(1)
    lib.close()
    expect(readFileSync(join(dir, 'aixel-3d.sqlite')).equals(db)).toBe(true)
    lib = new Library(dir, false)
    lib.load(id)
    mkdirSync(join(dir, 'profiles'))
    const game = { schemaVersion: 1, gameId: 'yard', version: 1, camera: 'quarter', tileSize: { width: 64 } }
    writeFileSync(join(dir, 'profiles', 'yard.json'), JSON.stringify(game))
    const p = { ...sheets('quarter', 12), gameId: 'yard', version: 1 }
    lib.send(id, p)
    const out = join(dir, 'exports-by-game', 'yard')
    const [asset] = readdirSync(out)
    const old = join(out, '.old-' + asset.slice(0, 8))
    // Killed between the two renames, then killed before the backup was removed.
    renameSync(join(out, asset), old)
    mkdirSync(join(out, '.tmp-half'))
    expect(lib.send(id, p)).toBe(2)
    expect(readdirSync(out)).toEqual([asset])
    cpSync(join(out, asset), old, { recursive: true })
    expect(lib.send(id, p)).toBe(3)
    expect(readdirSync(out)).toEqual([asset])
  } finally {
    lib.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('소품 크기를 바꾸면 막는 칸이 건물을 따라가고, 놓인 그림이 밀리는 칸 수를 센다', () => {
  const sent = { start: [3, 0], cells: [8, 10], measured: [11, 10] } as Area
  expect(fitArea(sent, [11, 10])).toEqual(sent)
  const small = fitArea(sent, [3, 3])
  expect(small).toEqual({ start: [1, 0], cells: [2, 3], measured: [3, 3] })
  expect(pictureShift(sent, small)).toEqual([-2, -3.5])
  expect(pictureShift({ start: [0, 0], cells: [11, 10], measured: [11, 10] }, sent)).toEqual([-3, 0])
  expect(fitArea({ start: [0, 0], cells: [32, 1], measured: [16, 16] }, [32, 32]).cells).toEqual([32, 2])
})

test('걷기를 고쳐도 한 번 동작을 유지하고 네 방향으로 반복 없이 보낸다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'publish-'))
  const lib = new Library(dir, true)
  try {
    const { id } = lib.create(created().first)
    const walk = proposal()
    walk.links = { Part_1: 'Head', Part_2: 'ArmL', Part_3: 'Tail' }
    lib.change({ op: 'walk', id, walk })
    lib.change({ op: 'gesture', id, gesture: firstGesture })
    lib.change({ op: 'walk', id, walk: { ...walk, rate: 2.4 } })
    expect(lib.load(id).draft.gesture).toEqual(firstGesture)
    expect(lib.change({ op: 'gesture', id, gesture: null }).gesture).toBeUndefined()
    expect(lib.change({ op: 'undo', id }).gesture).toEqual(firstGesture)
    const p = sheets('quarter', 24)
    const durations = gestureTimes(firstGesture)
    p.motions.push({
      name: '편지 내밀기',
      count: 24,
      durations,
      directions: p.motions[2].directions.map(({ png }) => ({ png }))
    })
    lib.send(id, pictures.parse(p))
    const exports = join(dir, 'exports')
    const file = join(exports, readdirSync(exports)[0], 'asset.json')
    const { motions } = JSON.parse(readFileSync(file, 'utf8'))
    for (const suffix of ['', '-sw', '-ne', '-nw']) {
      const action = motions['편지 내밀기' + suffix]
      expect(action).toMatchObject({ frameCount: 24, durations, loop: false })
      expect(action.strides).toBeUndefined()
    }
    expect(motions['걷기'].loop).toBe(true)
    expect(motions['대기'].loop).toBe(true)
    const refs = () => JSON.parse(readFileSync(join(exports, readdirSync(exports)[0], 'export.json'), 'utf8')).motions
    const ids = refs()
    const lamp = lib.create(created().first)
    const model = lib.load(id)
    const { source } = lib.item(lamp.id)
    expect(model.legacyLetter).toBe(true)
    lib.change({ op: 'gesture', id, gesture: { ...firstGesture, item: { ...letter, source } } })
    p.motions[3].name = gestureName(false, model.legacyLetter)
    lib.send(id, pictures.parse(p))
    expect(JSON.parse(readFileSync(file, 'utf8')).motions).toEqual(motions)
    expect(refs()).toEqual(ids)
  } finally {
    lib.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('소품으로 보낸 네발 모델을 별도 캐릭터로 보내 두 벌의 ID와 되풀이를 지킨다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'two-'))
  const lib = new Library(dir, true)
  try {
    const { id } = lib.create(created().first)
    const walk = proposal()
    walk.links = { Part_1: 'Head', Part_2: 'ArmL', Part_3: 'Tail' }
    walk.quadruped = true
    lib.change({ op: 'walk', id, walk })
    const p = sheets('quarter', 12)
    const image = p.motions[0].directions[0].png
    lib.prop(
      id,
      propPicture.parse({
        gameId: '',
        scale: 100,
        percent: 100,
        width: 8,
        height: 8,
        tileSize: 32,
        footprint: [1, 1],
        anchor: [4, 8],
        collision: { x: 1, y: 6, width: 6, height: 2 },
        bakedShadow: true,
        image
      })
    )
    const out = join(dir, 'exports')
    const [old] = readdirSync(out)
    const manifest = join(out, old, 'export.json')
    const bytes = readFileSync(manifest)
    expect(lib.load(id).prop).toBe(true)
    expect(lib.send(id, p)).toBe(1)
    const dirs = readdirSync(out)
    expect(dirs).toHaveLength(2)
    const dest = join(
      out,
      dirs.find((d) => d !== old)!
    )
    const read = (file: string) => JSON.parse(readFileSync(join(dest, file), 'utf8'))
    const first = read('export.json')
    expect(first.kind).toBe('character')
    expect(first.assetId).not.toBe(old)
    p.motions.push(
      { ...p.motions[1], name: '빈손 대기' },
      { ...p.motions[2], name: '빈손 걷기' },
      { ...p.motions[1], name: '인사' }
    )
    expect(lib.load(id).prop).toBe(true)
    expect(lib.send(id, pictures.parse(p))).toBe(2)
    expect(read('export.json').motions).toMatchObject(first.motions)
    const motions = read('asset.json').motions
    expect(motions['빈손 걷기-sw']).toMatchObject({ loop: true, strides: Array(12).fill(4) })
    expect(motions['빈손 대기-ne'].loop).toBe(true)
    expect(motions['인사'].loop).toBe(false)
    const before = read('export.json').motions
    const extra = p.motions.splice(3)
    lib.send(id, p)
    p.motions.push(
      { ...extra[0], origin: '빈손 대기', name: '빈입 대기', cycle: '대기' },
      { ...extra[1], origin: '빈손 걷기', name: '빈입 걷기', cycle: '걷기' },
      { ...extra[2], origin: '인사', name: 'Jump' }
    )
    lib.send(id, pictures.parse(p))
    const renamed = read('export.json').motions
    expect(read('asset.json').motions['빈입 걷기-sw'].loop).toBe(true)
    for (const dir of ['', '-sw', '-ne', '-nw']) {
      expect(renamed['Jump' + dir]).toEqual(before['인사' + dir])
      expect(renamed['빈입 걷기' + dir]).toEqual(before['빈손 걷기' + dir])
    }
    p.motions[5].name = '다시 인사'
    p.motions.push({ ...extra[2], name: 'Jump' })
    lib.send(id, pictures.parse(p))
    const reused = read('export.json').motions
    expect(reused['다시 인사']).toEqual(before['인사'])
    expect(reused.Jump.motionId).not.toBe(before['인사'].motionId)
    p.motions.pop()
    lib.send(id, pictures.parse(p))
    p.motions.push({ ...extra[2], name: 'jump' })
    lib.send(id, pictures.parse(p))
    expect(read('export.json').motions.jump).toEqual(reused.Jump)
    expect(readFileSync(manifest)).toEqual(bytes)
    expect(readFileSync(join(out, old, 'prop.png'))).toEqual(Buffer.from(image))
  } finally {
    lib.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('대소문자만 다른 옛 동작 두 개는 저마다 보내던 ID를 쓴다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'case-'))
  let lib = new Library(dir, true)
  try {
    const { id } = lib.create(created().first)
    const walk = proposal()
    walk.links = { Part_1: 'Head', Part_2: 'ArmL', Part_3: 'Tail' }
    lib.change({ op: 'walk', id, walk })
    const p = sheets('side', 24)
    lib.send(id, p)
    const ids = { Wave: randomUUID(), wave: randomUUID() }
    lib.close()
    const db = new DatabaseSync(join(dir, 'aixel-3d.sqlite'))
    for (const [name, uuid] of Object.entries(ids))
      db.prepare('INSERT INTO publication_motions VALUES(?,?,?)').run(id, name, uuid)
    db.close()
    lib = new Library(dir, false)
    lib.load(id)
    for (const name of ['wave', 'Wave'] as const) {
      lib.send(id, pictures.parse({ ...p, motions: [...p.motions, { ...p.motions[2], name, origin: name }] }))
      const exports = join(dir, 'exports')
      const { motions } = JSON.parse(readFileSync(join(exports, readdirSync(exports)[0], 'export.json'), 'utf8'))
      expect(motions[name].motionId).toBe(ids[name])
    }
  } finally {
    lib.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('예전 기준 크기나 소품이 정한 크기에는 지금 게임의 기준 키를 붙이지 않는다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'heights-'))
  let lib = new Library(dir, true)
  try {
    mkdirSync(join(dir, 'profiles'), { recursive: true })
    const profile = (gameId: string, referenceHeight?: number) =>
      writeFileSync(
        join(dir, 'profiles', gameId + '.json'),
        JSON.stringify({
          schemaVersion: 1, gameId, version: 2, camera: 'quarter', tileSize: { width: 64, height: 64 }, referenceHeight
        })
      )
    const model = () => {
      const { id } = lib.create(created().first)
      const walk = proposal()
      walk.links = { Part_1: 'Head', Part_2: 'ArmL', Part_3: 'Tail' }
      lib.change({ op: 'walk', id, walk })
      return id
    }
    const send = (id: number, gameId: string, change = {}) => {
      lib.load(id)
      const known = new Set(sent(gameId).map((m) => m.assetId + m.exportVersion))
      lib.send(id, { ...sheets('quarter', 6), gameId, version: 2, ...change })
      return sent(gameId).find((m) => !known.has(m.assetId + m.exportVersion)).creationHeight
    }
    const sent = (gameId: string) => {
      const out = join(dir, 'exports-by-game', gameId)
      return existsSync(out) ? readdirSync(out).map((d) => JSON.parse(readFileSync(join(out, d, 'export.json'), 'utf8'))) : []
    }
    const [one, two] = [model(), model()]
    // An earlier app saved a scale without a height.
    profile('old')
    expect(send(one, 'old')).toBeUndefined()
    profile('old', 72)
    expect(send(one, 'old')).toBeUndefined()
    expect(send(two, 'old')).toBeUndefined()
    // A size chosen by hand was judged against the game.
    expect(send(two, 'old', { percent: 37.5 })).toBe(72)
    // A later change of the game's height must not relabel pictures of the same size.
    profile('new', 72)
    expect(send(one, 'new')).toBe(72)
    expect(send(two, 'new', { percent: 50 })).toBe(72)
    profile('new', 64)
    lib.close()
    lib = new Library(dir, false)
    expect(send(one, 'new')).toBe(72)
    expect(send(two, 'new', { percent: 50 })).toBe(72)
    expect(send(two, 'new', { percent: 40 })).toBe(64)
    expect(send(one, 'new', { previousScale: 100, scale: 80 })).toBe(64)
  } finally {
    lib.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('통째로 뛰기는 선택해야 저장되고 먼저 보낸 소품과 별도 묶음으로 나간다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hop-'))
  const lib = new Library(dir, true)
  try {
    const { id, parts, draft } = lib.create(created().first)
    const p = sheets('top-down', 12)
    const shot = propPicture.parse({
      gameId: '', scale: 100, percent: 100, width: 8, height: 8, tileSize: 64,
      footprint: [1, 1], anchor: [4, 8], collision: { x: 1, y: 6, width: 6, height: 2 },
      bakedShadow: true, image: p.motions[0].directions[0].png
    })
    lib.prop(id, shot)
    expect(lib.load(id).draft.walk).toBeUndefined()
    const walk = suggestHop(parts, draft.edits)!
    walk.hop!.front = 1
    lib.change({ op: 'walk', id, walk })
    expect(lib.change({ op: 'undo', id }).walk).toBeUndefined()
    lib.change({ op: 'redo', id })
    expect(lib.load(id).draft.walk).toEqual(walk)
    expect(lib.send(id, p)).toBe(1)
    const file = readdirSync(join(dir, 'exports')).map((folder) =>
      JSON.parse(readFileSync(join(dir, 'exports', folder, 'asset.json'), 'utf8'))
    ).find((asset) => asset.motions)
    const { motions } = file
    expect(motions['대기'].lifts).toBeUndefined()
    const lifts = motions['걷기'].lifts
    expect(lifts).toHaveLength(12)
    expect(lifts[0]).toBe(0)
    expect(lifts[6]).toBeCloseTo(walk.hop!.height)
    for (const dir of ['e', 'n', 'w']) expect(motions['걷기-' + dir].lifts).toEqual(lifts)
    expect(lib.prop(id, shot)).toBe(2)
  } finally {
    lib.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
