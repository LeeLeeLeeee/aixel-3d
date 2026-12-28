import { test, expect } from 'vitest'
import { Vector3, BoxGeometry, Mesh } from 'three'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { frames, sample, suggest, stepSize, walk } from '../src/shared/walk'
import { rig } from '../src/renderer/pose'
import { readGlb } from '../src/core/glb'
import { Library } from '../src/core/library'
import { created } from './created'

function proposal() {
  const shape = created().first.design.parts[0]
  const parts = ['머리', '몸통 우비', '왼쪽 팔', '오른쪽 팔', '왼쪽 장화', '오른쪽 장화', '꼬리'].map((name, i) => ({
    key: 'Part_' + (i + 1),
    name,
    shape: { ...shape, id: i + 1, name, group: name },
    color: '#000000',
    roughness: 1,
    unlit: false
  }))
  return walk.parse(suggest(parts, {}))
}

test('딛는 동안 양발은 눈금과 같은 속도로 움직이고 첫 자세로 돌아온다', () => {
  const w = proposal()
  for (let i = 0; i < frames; i++) {
    const tracks = sample(w, i / frames)
    const point = new Vector3().applyMatrix4(tracks[i < frames / 2 ? 'KneeL' : 'KneeR'].matrix)
    expect(point.y).toBeCloseTo(0, 8)
    expect(point.z).toBeCloseTo(stepSize(w) * (0.5 - ((i % (frames / 2)) * 2) / frames), 8)
  }
  expect(sample(w, 1)).toEqual(sample(w, 0))
  const still = sample({ ...w, follow: 0, sway: 0, rise: 0 }, 0.25)
  for (const joint of [still.Body, still.Head, still.Tail])
    expect(joint.matrix.elements).toEqual(still.Body.matrix.elements)
})

test('양발의 바닥 아래와 뜬 컷을 구별한다', () => {
  const w = proposal()
  const feet = ['Part_5', 'Part_6'].map((name, i) => {
    const m = new Mesh(new BoxGeometry(0.1, 0.1, 0.1))
    m.name = name
    m.position.y = i ? 0.1 : 0
    m.updateMatrixWorld()
    return m
  })
  const issues = rig(feet).check(w)
  expect(issues.some((i) => i.text === '왼발 바닥 아래' && i.frame === 1)).toBeTruthy()
  expect(issues.some((i) => i.text === '오른발 뜸' && i.frame === 14)).toBeTruthy()
  expect(issues.some((i) => i.text === '오른발 뜸' && i.frame === 5)).toBeFalsy()
})

test('고친 부위의 새 자식은 부모를 따르고 판별 관절과 동작을 다시 연다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'walk-'))
  let lib = new Library(dir, true)
  try {
    const { first, next } = created()
    const { id } = lib.create(first)
    const w = proposal()
    w.links = { Part_1: 'Head', Part_2: 'ArmL', Part_3: 'Tail' }
    lib.change({ op: 'walk', id, walk: w })
    lib.change({ op: 'version', id })
    lib.propose(id, 1, next)
    expect(lib.resolve(id, true).draft.walk?.links).toEqual({ Part_1: 'Head', Part_3: 'Tail', Part_4: 'Head' })
    expect(lib.change({ op: 'undo', id }).walk).toEqual(w)
    lib.change({ op: 'redo', id })
    lib.close()
    lib = new Library(dir, false)
    expect(lib.load(id).draft.walk?.links.Part_4).toBe('Head')
    expect(lib.change({ op: 'restore', id, version: 1 }).walk).toEqual(w)
    const out = join(dir, 'walk.glb')
    lib.save(id, out)
    const { json } = readGlb(readFileSync(out))
    expect(json.animations).toMatchObject([{ name: 'Walk-loop' }])
    expect(json.skins).toHaveLength(1)
    expect(lib.change({ op: 'restore', id, version: 0 }).walk).toBeUndefined()
  } finally {
    lib.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
