import { test, expect } from 'vitest'
import { BoxGeometry, Mesh, Quaternion } from 'three'
import { mannequin } from './created'
import { buildWalk, type Arm } from '../src/renderer/shoulder'
import { suggest } from '../src/shared/walk'
import { newClip, standingKey, type Clip } from '../src/shared/gesture'
import { pinHand, poseAt, solve } from '../src/shared/solve'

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

test('자동으로 좁힌 어깨와 직접 정한 어깨에서 손은 몸통을 따라간다', () => {
  for (const manual of [false, true]) {
    const { walk, affected } = actor(0.1, 0.48, 1.7, -0.48, manual ? ['ArmR'] : [])
    expect(affected).toEqual(manual ? [] : ['ArmR'])
    const c: Clip = {
      ...newClip('공격'),
      keys: [standingKey(0),
        { ...standingKey(11), stretch: 1.04, move: { ElbowR: [0, 0.15, 0.13] }, turn: { Body: [0.2, 0, 0] } },
        { ...standingKey(16), stretch: 0.9, move: { Body: [0.1, 0.3, 0] }, turn: { Body: [0.1, -1.4, 0.2] } },
        standingKey(23)]
    }
    const key = poseAt(walk, c, 11)
    const before = solve(walk, [], key)
    const pinned = pinHand(walk, [], c, 'ElbowR', 11)
    const direction = new Quaternion().setFromRotationMatrix(before.body.clone().invert().multiply(before.matrices.ElbowR))
    const local = before.points.ElbowR!.clone().applyMatrix4(before.body.clone().invert())
    for (let i = 11; i <= 16; i += 0.25) {
      const { points, body, matrices } = solve(walk, [], poseAt(walk, pinned, i))
      const facing = new Quaternion().setFromRotationMatrix(body.clone().invert().multiply(matrices.ElbowR))
      expect(facing.angleTo(direction)).toBeLessThan(1e-6)
      expect(points.ElbowR!.distanceTo(local.clone().applyMatrix4(body))).toBeLessThan(1e-8)
    }
  }
})
