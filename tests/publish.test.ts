import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { PNG } from 'pngjs'
import { expect, test } from 'vitest'
import { Library } from '../src/core/library'
import { pictures, timing, views, type Pictures } from '../src/shared/pictures'
import { created, proposal } from './created'

function sheets(view: Pictures['view'], count: Pictures['count']) {
  const image = (width: number) => PNG.sync.write(new PNG({ width, height: 8 }))
  return pictures.parse({
    view,
    count,
    width: 8,
    height: 8,
    ground: 7,
    scale: 100,
    sheets: views[view].directions.map(() => ({ idle: image(8), walk: image(8 * count) }))
  })
}

test('방향과 컷 수에 따라 두 걸음의 거리와 시간이 맞는다', () => {
  const w = proposal()
  const p = sheets('quarter', 12)
  const base = timing(w, p, 'se')
  for (const dir of views.quarter.directions) {
    const t = timing(w, { ...p, count: 24 }, dir)
    expect(t.step).toBeCloseTo(base.step)
    expect(t.strides?.reduce((a, b) => a + b, 0)).toBeCloseTo(2 * base.step)
    expect(t.durations.reduce((a, b) => a + b, 0)).toBe(Math.round(2000 / w.rate))
  }
  const top = sheets('top-down', 8)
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
    expect(lib.send(id, p)).toBe(1)
    const exports = join(dir, 'exports')
    const bundle = join(exports, readdirSync(exports)[0])
    const read = (file: string) => JSON.parse(readFileSync(join(bundle, file), 'utf8'))
    const first = read('export.json')
    expect(first.libraryId).toBe(JSON.parse(readFileSync(manifest, 'utf8')).libraryId)
    expect(read('asset.json')).toMatchObject({ display: 'smooth', directions: { drawn: views.quarter.directions } })
    expect(first.files['걷기.png']).toBe(createHash('sha256').update(p.sheets[0].walk).digest('hex'))
    p.sheets[1].walk = p.sheets[1].idle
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
