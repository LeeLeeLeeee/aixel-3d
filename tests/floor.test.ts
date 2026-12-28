import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { expect, test } from 'vitest'
import { Library } from '../src/core/library'
import { grass, paintFloor, soil, tiles, type Floor } from '../src/shared/floor'

const draft: Floor = { gameId: '', tileSize: 64, lawn: grass[1], road: soil[3], shade: 8, flowers: true }

test('마당 · 게임마다 다른 색과 명암을 기억하고 다시 보낼 때 같은 묶음에서 꽃만 뺀다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'yard-'))
  let lib = new Library(dir, true)
  try {
    mkdirSync(join(dir, 'profiles'), { recursive: true })
    const profile = join(dir, 'profiles', 'letter.json')
    const update = (version: number) =>
      writeFileSync(
        profile,
        JSON.stringify({ gameId: 'letter', version, schemaVersion: 1, camera: 'quarter', tileSize: { width: 32 } })
      )
    update(1)
    const other = { ...draft, gameId: 'letter', tileSize: 32, version: 1, shade: 0, lawn: grass[0] }
    lib.paint(other)
    lib.paint(draft)
    lib.close()
    lib = new Library(dir, false)
    expect(lib.games(0).map((g) => g.floor)).toEqual([draft, other])
    expect(lib.floor(draft)).toBe(1)
    const parent = join(dir, 'exports')
    const folder = join(parent, readdirSync(parent)[0])
    const spec = () => JSON.parse(readFileSync(join(folder, 'tileset.json'), 'utf8'))
    expect(spec()).toMatchObject({ display: 'smooth', view: 'quarter', layout: 47, tileWidth: 64, tileHeight: 32 })
    expect(spec().light).toHaveLength(2048)
    expect(spec().tiles).toHaveLength(47)
    expect(existsSync(join(folder, 'detail.png'))).toBe(true)
    const before = readFileSync(join(folder, 'tiles.png'))
    expect(PNG.sync.read(before)).toMatchObject({ width: 512, height: 192 })
    expect(lib.floor({ ...draft, flowers: false })).toBe(2)
    expect(existsSync(join(folder, 'detail.png'))).toBe(false)
    expect(spec().terrainDetail).toBeUndefined()
    expect(readFileSync(join(folder, 'tiles.png')).equals(before)).toBe(true)
    update(2)
    expect(() => lib.floor(other)).toThrow('게임 설정이 바뀌었습니다')
    expect(lib.games(0)[1].floor).toEqual({ ...other, version: 2 })
  } finally {
    lib.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('마당 · 함께 이어지는 두 조각의 가장자리 색이 맞고 마름모끼리 빈틈없이 덮인다', () => {
  for (const w of [8, 16, 32, 64]) {
    const h = w / 2
    const { edges, lower, variants } = paintFloor({ ...draft, tileSize: w })
    const shape = lower.filter((_, i) => i % 4 === 3)
    expect(shape.filter((a) => a === 255)).toHaveLength((w * h) / 2)
    expect([...edges, ...variants].every((tile) => tile.every((a, i) => i % 4 !== 3 || a === shape[i >> 2]))).toBe(true)
    const straight = edges[tiles.findIndex((t) => t.bitmask === 68)]
    const border = (x: number, y: number) => straight.slice((y * w + x) * 4, (y * w + x) * 4 + 4)
    for (let y = 0; y < h / 2; y++) {
      const x = h + 2 * y + 1
      expect(border(x, y)).toEqual(border(w - 1 - x, h - 1 - y))
    }
  }
})
