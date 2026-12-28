import { test, expect } from 'vitest'
import { BoxGeometry, Mesh } from 'three'
import { mannequin } from './created'
import { buildWalk, type Arm } from '../src/renderer/shoulder'
import { suggest } from '../src/shared/walk'

function actor(offset: number, x = 0.48, head = 1.7, left = -0.48, placed: Arm[] = []) {
  const parts = mannequin('몸통')
  const boxes = [
    [0, head, 0, 1, 0.6, 0.5],
    [0, 1, 0, 0.8, 0.85, 0.5],
    [left, 1, 0, 0.28, 0.7, 0.4],
    [x, 1, 0, 0.28, 0.7, 0.4],
    [-0.2, 0.2, 0, 0.24, 0.4, 0.4],
    [0.2, 0.2, 0, 0.24, 0.4, 0.4],
    [0, 0.7, -0.3, 0.15, 0.3, 0.3]
  ]
  const meshes = parts.map((p, i) => {
    const [x, y, z, w, h, d] = boxes[i]
    p.shape.at = [x, y, z]
    p.shape.size = [w, h, d]
    const mesh = new Mesh(new BoxGeometry(w, h, d).translate(x, y, z))
    mesh.name = p.key
    return mesh
  })
  const initial = suggest(parts, {})!
  initial.rest.ArmR[0] += offset
  const before = structuredClone(initial.rest)
  const result = buildWalk(meshes, parts, initial, { Part_4: { label: '소매' } }, placed)
  expect(initial.rest).toEqual(before)
  return { before, ...result }
}

test('only the separated shoulder moves, by a quarter if that suffices', () => {
  const { before, walk, affected, reason } = actor(0.1)
  expect(affected).toEqual(['ArmR'])
  expect(reason).toBeUndefined()
  // Sleeve starts at x=.34 and torso ends at x=.40.
  expect(walk.rest.ArmR[0]).toBeCloseTo(before.ArmR[0] * 0.75 + 0.37 * 0.25, 6)
  expect({ ...walk.rest, ArmR: before.ArmR }).toEqual(before)
})

test('the second attempt moves halfway down to the overlap centre', () => {
  const { before, walk, reason } = actor(0.35)
  expect(reason).toBeUndefined()
  expect(walk.rest.ArmR[0]).toBeCloseTo(0.37, 6)
  expect(walk.rest.ArmR[1]).toBeCloseTo((before.ArmR[1] + 1) / 2, 6)
})

test('a new head collision leaves the shoulder in place with an explanation', () => {
  const { before, walk, reason, affected } = actor(0.35, 0.48, 1.5)
  expect(affected).toEqual(['ArmR'])
  expect(reason).toBe('옮기면 ‘소매’ 부위가 머리에 닿아 그대로 뒀어요')
  expect(walk.rest).toEqual(before)
})

test('an intact shoulder and a sleeve already detached at rest are left alone silently', () => {
  for (const x of [0.48, 0.8]) {
    const { before, walk, reason, affected } = actor(0, x)
    expect(walk.rest).toEqual(before)
    expect(affected).toEqual([])
    expect(reason).toBeUndefined()
  }
})

test('a shoulder placed by the user stays, and an arm apart at rest does not block the other one', () => {
  const kept = actor(0.1, 0.48, 1.7, -0.48, ['ArmR'])
  expect(kept.walk.rest).toEqual(kept.before)
  expect(kept.affected).toEqual([])
  const other = actor(0.1, 0.48, 1.7, -0.8)
  expect(other.affected).toEqual(['ArmR'])
  expect(other.reason).toBeUndefined()
  expect({ ...other.walk.rest, ArmR: other.before.ArmR }).toEqual(other.before)
})
