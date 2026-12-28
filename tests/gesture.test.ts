import { measureGrips } from '../src/renderer/grips'
import { editable, gripRotation, pinHand, poseAt, rotateHold, setHold, solve } from '../src/shared/solve'
import { putPose } from '../src/shared/tracks'
import { pairGesture, newClip, standingKey, type Clip } from '../src/shared/gesture'
import * as T from 'three'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, test } from 'vitest'
import { Library } from '../src/core/library'
import { performancePose } from '../src/renderer/gesture'
import { rig } from '../src/renderer/pose'
import { toggle } from '../src/renderer/Face'
import { expressionOf, firstGesture, gestureTimes, letter, gesture, type Item } from '../src/shared/gesture'
import { created, mannequin, proposal } from './created'

function actor(four = false) {
  const parts = mannequin()
  const walk = proposal()
  if (four) walk.quadruped = true
  walk.links = { Part_1: 'Head', Part_3: 'ElbowL', Part_4: 'ElbowR' }
  parts[0].name = four ? '오른쪽 입꼬리' : '웃는 입'
  const scene = new T.Scene()
  const meshes = [0, 2, 3].map((i) => {
    const shape = new T.BoxGeometry(0.2, 0.2, 0.2).translate(i === 2 ? -0.4 : 0.4, i === 0 ? 1.6 : 0.6, 0.2)
    const mesh = new T.Mesh(shape)
    mesh.name = parts[i].key
    scene.add(mesh)
    return mesh
  })
  const { pose } = rig(meshes)
  const stage = performancePose(scene, meshes, parts, walk)
  function frame(i?: number, right = false) {
    pose(walk)
    stage.act(walk, i === undefined ? undefined : { ...firstGesture, item: undefined, expression: undefined }, i, right)
  }
  return { meshes, stage, walk, pose, frame }
}

test('각 구간에서 8컷의 시간을 더하면 지정한 길이와 같다', () => {
  const times = gestureTimes({ ...firstGesture, prepare: 161, peak: 801, recover: 1599 })
  expect(times).toHaveLength(24)
  expect(Math.min(...times)).toBeGreaterThanOrEqual(20)
  expect([0, 8, 16].map((i) => times.slice(i, i + 8).reduce((a, b) => a + b))).toEqual([161, 801, 1599])
})

test.each([true, false])('봉투 모서리가 손과 함께 움직이다가 손을 떠나며 작아진다 (오른손 %s)', (right) => {
  const { meshes, stage, frame } = actor()
  const hand = meshes[right ? 2 : 1]
  const lips = meshes[0].geometry
  const rest = lips.getAttribute('position')
  const paper = stage.holder
  for (let i = 1; i <= 15; i++) {
    frame(i, right)
    expect(paper.visible).toBe(true)
    const corner = paper.localToWorld(new T.Vector3(right ? -0.49 : 0.49, -0.34, 0))
    const grip = new T.Box3().setFromObject(hand, true).getCenter(new T.Vector3())
    expect(corner.distanceTo(grip)).toBeLessThan(1e-6)
  }
  for (let i = 16; i <= 18; i++) {
    const { z } = paper.position
    const width = paper.scale.x
    frame(i, right)
    expect(paper.visible).toBe(true)
    expect(paper.position.z).toBeGreaterThan(z)
    expect(paper.scale.x).toBeLessThan(width)
  }
  for (let i = 19; i <= 23; i++) {
    frame(i, right)
    expect(paper.visible).toBe(false)
  }
  expect(hand.matrix.equals(new T.Matrix4())).toBe(true)
  expect(lips.getAttribute('position')).not.toBe(rest)
  frame()
  expect(lips.getAttribute('position')).toBe(rest)
})

test('반기기 마지막에는 앞발을 내려놓고 웃으며 다음 대사에서 원래 표정으로 돌아간다', () => {
  const { meshes, stage, frame } = actor(true)
  const [mouth, , paw] = meshes
  const rest = new T.Matrix4()
  frame(0)
  expect(stage.holder.visible).toBe(false)
  expect(mouth.matrix.equals(rest)).toBe(true)
  frame(11)
  expect(paw.matrix.equals(rest)).toBe(false)
  frame(23)
  expect(paw.matrix.equals(rest)).toBe(true)
  expect(mouth.matrix.equals(rest)).toBe(false)
  frame()
  expect(mouth.matrix.equals(rest)).toBe(true)
})

test('다시 연 뒤 같은 걷기를 저장하면 다시 하기와 판 표시가 남고, 동작을 넣었다 빼도 같은 판이다', () => {
  const path = mkdtempSync(join(tmpdir(), 'gesture-'))
  let lib = new Library(path, true)
  try {
    const { id } = lib.create(created().first)
    const walk = proposal()
    walk.links = { Part_1: 'Head', Part_2: 'Head', Part_3: 'KneeL' }
    lib.change({ op: 'walk', id, walk })
    lib.change({ op: 'version', id })
    lib.change({ op: 'gesture', id, gesture: firstGesture })
    lib.change({ op: 'undo', id })
    lib.close()
    lib = new Library(path, false)
    const same = lib.load(id).draft.walk!
    expect(lib.change({ op: 'walk', id, walk: same })).toMatchObject({ redo: true, current: 1 })
    expect(lib.change({ op: 'redo', id }).gesture).toEqual(firstGesture)
    expect(lib.change({ op: 'gesture', id, gesture: null }).current).toBe(1)
  } finally {
    lib.close()
    rmSync(path, { recursive: true })
  }
})

test('카메라를 바꿔도 고른 손에 들고 놓는 순간의 물건 가운데에서 앞으로 보낸다', () => {
  const { stage, pose, walk, meshes } = actor()
  const { holder, releasePoint, end, act } = stage
  const g = gesture.parse({
    ...firstGesture,
    item: { ...letter, hand: 'left', start: 0, carry: true, release: 12, tail: 4 }
  })
  for (const right of [true, false]) {
    for (const i of [undefined, 0, 5, 12]) {
      pose(walk)
      act(walk, i === undefined ? undefined : g, i, right, undefined, g)
      expect(holder.visible).toBe(true)
      const grip = holder.localToWorld(new T.Vector3(...letter.grip))
      expect(grip.distanceTo(new T.Box3().setFromObject(meshes[1], true).getCenter(new T.Vector3()))).toBeLessThan(1e-6)
    }
    const origin = holder.position.clone()
    expect(origin.distanceTo(releasePoint)).toBeLessThan(1e-6)
    expect(end.z).toBeGreaterThan(origin.z)
    for (const i of [13, 16, 17, 23]) {
      pose(walk)
      act(walk, g, i, right)
      expect(holder.visible).toBe(i <= 16)
      if (i <= 16) expect(holder.position.distanceTo(origin.clone().lerp(end, (i - 12) / 5))).toBeLessThan(1e-6)
    }
    expect(meshes[1].matrix.equals(new T.Matrix4())).toBe(true)
  }
})

test('놀람은 웃음과 눈 감음을 풀고 지정한 입을 타원으로 교체한다. 구간이 지나면 원상복구한다', () => {
  const { stage, pose, walk, meshes } = actor()
  const [lip, eye] = meshes
  const mapping = { left: eye.name, right: meshes[2].name, mouth: [lip.name] }
  const both = toggle(toggle(undefined, 'closed')!, 'smile')!
  const surprise = toggle(both, 'surprise')!
  expect(surprise).toMatchObject({ surprise: true, closed: false, smile: false })
  expect(toggle(surprise, 'closed')?.surprise).toBe(false)
  const open = eye.geometry.getAttribute('position')
  for (const expression of [both, surprise, null]) {
    pose(walk)
    stage.act(walk, { ...firstGesture, expression }, 9, false, mapping)
    expect(lip.visible).toBe(expression !== surprise)
    expect(stage.oval.visible).toBe(expression === surprise)
    expect(eye.geometry.getAttribute('position') === open).toBe(expression !== both)
    expect(eye.matrix.determinant() > 1.1).toBe(expression === surprise)
  }
})

test('얼굴을 짚지 않은 옛 동작은 표정 구간을 옮겨도 웃음이 남는다', () => {
  const { stage, pose, walk, meshes } = actor()
  const lips = meshes[0].geometry
  const rest = lips.getAttribute('position')
  const old = { ...firstGesture, item: undefined, expression: undefined }
  for (const [g, smiling] of [
    [old, true],
    [{ ...old, expression: { ...expressionOf(old)!, start: 5 } }, true],
    [{ ...old, expression: null }, false]
  ] as const) {
    pose(walk)
    stage.act(walk, g, 11)
    expect(lips.getAttribute('position') !== rest).toBe(smiling)
  }
})

test.each(['Head', 'Hem'] as const)('몸통이 옷뿐이어도 물건을 든 팔이 걷는 몸을 따라간다 (%s)', (joint) => {
  const { stage, pose, walk, meshes } = actor()
  walk.links.Part_1 = joint
  const g = { ...firstGesture, item: { ...letter, hand: 'left' as const, start: 0, carry: true } }
  const hand = meshes[1].geometry.boundingSphere?.center ?? new T.Vector3(-0.4, 0.6, 0.2)
  function at(phase?: number) {
    const tracks = pose(walk, phase)
    stage.act(walk, undefined, 0, false, undefined, g, tracks?.Body.matrix)
    return { point: hand.clone().applyMatrix4(meshes[1].matrix), body: tracks?.Body.matrix }
  }
  const { point } = at()
  const moved = at(0.125)
  expect(moved.point.distanceTo(point)).toBeGreaterThan(0.01)
  expect(moved.point.distanceTo(point.applyMatrix4(moved.body!))).toBeLessThan(1e-6)
})

test('다시 열고 되돌려도 고른 물건과 얼굴 부위는 그 판에 남는다', () => {
  const path = mkdtempSync(join(tmpdir(), 'held-'))
  let lib = new Library(path, true)
  try {
    const lamp = lib.create(created().first)
    const { id } = lib.create(created().first)
    const walk = proposal()
    walk.links = { Part_1: 'Head', Part_2: 'Head', Part_3: 'Head' }
    lib.change({ op: 'walk', id, walk })
    const face = { left: 'Part_1', right: 'Part_2', mouth: ['Part_3'] }
    lib.change({ op: 'face', id, face })
    const { source } = lib.item(lamp.id)
    const action = { ...firstGesture, item: { ...letter, source }, expression: toggle(undefined, 'closed') }
    lib.change({ op: 'gesture', id, gesture: action })
    lib.change({ op: 'version', id })
    lib.change({ op: 'gesture', id, gesture: firstGesture })
    lib.close()
    lib = new Library(path, false)
    expect(lib.load(id).draft.gesture).toEqual(firstGesture)
    expect(lib.change({ op: 'undo', id })).toMatchObject({ current: 1, face, gesture: action })
    expect(lib.item(lamp.id, source).source).toEqual(source)
  } finally {
    lib.close()
    rmSync(path, { recursive: true })
  }
})

test.each(['mouth', 'neck'] as const)('네 발로 걸을 때 %s에 단 물건은 앞발을 바꾸지 않고 관절을 따라간다', (hand) => {
  const { stage, pose, walk, meshes } = actor(true)
  const carrying = { ...firstGesture, item: { ...letter, hand, start: 0, carry: true } }
  pose(walk)
  stage.act(walk, undefined, 0, false, undefined, carrying)
  const rest = stage.holder.position.clone()
  for (const phase of [0.12, 0.36, 0.62, 0.88]) {
    const tracks = pose(walk, phase)!
    const paws = meshes.slice(1).map((m) => m.matrix.clone())
    stage.act(walk, undefined, 0, false, undefined, carrying, tracks.Body.matrix)
    expect(stage.holder.visible).toBe(true)
    expect(meshes.slice(1).map((m) => m.matrix)).toEqual(paws)
    expect(
      stage.holder.position.distanceTo(rest.clone().applyMatrix4(tracks[hand === 'mouth' ? 'Head' : 'Body'].matrix))
    ).toBeLessThan(1e-6)
  }
})

test('대기와 걷기는 직접 만든 동작에서도 물건을 찾고 이미 고른 두 벌을 먼저 쓴다', () => {
  const clip = { ...newClip('뛰기'), item: letter }
  expect(pairGesture({ clips: [clip] })).toBe(clip)
  const paired = { ...clip, item: { ...letter, pair: true } }
  expect(pairGesture({ gesture: firstGesture, clips: [clip, paired] })).toBe(paired)
})

test('긴 도구에서 손잡이 중심과 반대쪽 끝을 찾는다', () => {
  const tool = new T.Mesh(new T.BoxGeometry(0.2, 1, 0.1))
  const handle = new T.Mesh(new T.BoxGeometry(0.1, 0.2, 0.1))
  handle.position.y = 0.4
  tool.add(handle)
  const grips = measureGrips(tool, handle)
  expect(grips.handle?.[1]).toBeCloseTo(0.4)
  expect(grips.ends.map((e) => e.grip)).toEqual([[0, -0.36, 0], grips.handle])
  expect(measureGrips(new T.Mesh(new T.BoxGeometry())).ends).toHaveLength(0)
  const cane = new T.Group()
  const shaft = new T.Mesh(new T.BoxGeometry(0.06, 0.9, 0.06))
  const hook = new T.Mesh(new T.BoxGeometry(0.46, 0.06, 0.06))
  shaft.position.x = 0.2
  hook.position.y = 0.47
  cane.add(shaft, hook)
  for (const { grip } of measureGrips(cane).ends) expect(grip[0]).toBeCloseTo(0.2)
})

test('입 부위가 사라지거나 다시 짚어도 입에 단 물건은 보이던 자리에 남는다', () => {
  const path = mkdtempSync(join(tmpdir(), 'mouth-'))
  const lib = new Library(path, true)
  try {
    const { first, next } = created()
    const { id } = lib.create(first)
    const w = proposal()
    w.links = { Part_1: 'Head', Part_2: 'Head', Part_3: 'Head' }
    lib.change({ op: 'walk', id, walk: w })
    const item: Item = { ...letter, hand: 'mouth', grip: [0.1, 0.2, 0.3], turn: [0.4, 0.5, 0.6], size: 0.8 }
    lib.change({ op: 'gesture', id, gesture: { ...firstGesture, item } })
    // Part_3 is a box centred here.
    const mouth = new T.Vector3(0, 0.25, 0)
    function place(origin: T.Vector3) {
      const { item, ...rest } = lib.load(id).draft.gesture!
      expect(rest).toMatchObject({ prepare: firstGesture.prepare })
      return new T.Vector3(...item!.grip)
        .multiplyScalar(-w.rest.Body[1] * item!.size)
        .applyEuler(new T.Euler(...item!.turn))
        .add(origin)
    }
    const before = place(new T.Vector3(...w.rest.Head))
    lib.change({ op: 'face', id, face: { left: 'Part_1', right: 'Part_2', mouth: ['Part_3'] } })
    expect(place(mouth).distanceTo(before)).toBeLessThan(1e-5)
    const { grip } = lib.load(id).draft.gesture!.item!
    lib.propose(id, 1, next)
    const { draft } = lib.resolve(id, true)
    expect(draft.faceLost).toBe(true)
    expect(place(new T.Vector3(...draft.walk!.rest.Head)).distanceTo(before)).toBeLessThan(1e-5)
    lib.change({ op: 'undo', id })
    expect(lib.load(id).draft.gesture!.item!.grip).toEqual(grip)
  } finally {
    lib.close()
    rmSync(path, { recursive: true })
  }
})

test('고정한 손과 물건은 몸통을 따라 돌고 풀면 원래 돌림이 돌아온다', () => {
  const { stage, walk, pose } = actor()
  const c: Clip = {
    ...newClip('막기'), strike: 11, follow: 0,
    item: { ...letter, hand: 'left', start: 0, release: 16, tail: 4 },
    keys: [standingKey(0),
      { ...standingKey(11), move: { ElbowL: [0, 0.1, 0.2] }, turn: { Body: [0.2, 0.1, 0], ElbowL: [0, 0.4, 0] } },
      { ...standingKey(16), turn: { Body: [0.3, 1.2, -0.3], ElbowL: [0, -0.8, 0.4] } },
      standingKey(23)]
  }
  const read = (clip: Clip, i: number) => {
    pose(walk)
    stage.act(walk, clip, i, false)
    const { body, matrices } = solve(walk, stage.ends, poseAt(walk, clip, i, stage.ends))
    const local = new T.Quaternion().setFromRotationMatrix(body).invert()
    return [local.clone().multiply(new T.Quaternion().setFromRotationMatrix(matrices.ElbowL)),
      local.multiply(stage.holder.quaternion)]
  }
  const pinned = pinHand(walk, stage.ends, c, 'ElbowL', 11)
  const start = read(c, 11)
  const turned = rotateHold(pinned.handHolds!.ElbowL!, poseAt(walk, pinned, 13, stage.ends), 85, 0)
  const next = setHold(pinned, 'ElbowL', turned)
  for (let i = 11; i <= 16; i += 0.25) {
    read(pinned, i).forEach((q, j) => expect(q.angleTo(start[j])).toBeLessThan(1e-6))
    read(next, i).forEach((q, j) => expect(q.angleTo(start[j])).toBeCloseTo(1, 6))
  }
  const released = stage.holder.quaternion.clone()
  read(next, 19)
  expect(stage.holder.quaternion.angleTo(released)).toBeLessThan(1e-6)
  expect(setHold(next, 'ElbowL')).toEqual(c)
})

test('고정 구간 양쪽에서 179도와 -179도 사이를 짧게 잇는다', () => {
  const { stage, walk } = actor()
  const c: Clip = {
    ...newClip('막기'), follow: 0, strike: 11,
    keys: [0, 7, 11, 20, 23].map(frame => ({
      ...standingKey(frame), turn: { ElbowL: [0, 0, (frame === 11 ? -179 : 179) * Math.PI / 180] }
    }))
  }
  const pinned = pinHand(walk, stage.ends, c, 'ElbowL', 11)
  for (let i = 7; i <= 20; i += 0.25) {
    const key = poseAt(walk, pinned, i, stage.ends)
    const q = new T.Quaternion().setFromRotationMatrix(solve(walk, stage.ends, key).matrices.ElbowL)
    const from = i <= 11 ? 7 : 20
    const edge = poseAt(walk, c, from, stage.ends)
    const a = new T.Quaternion().setFromEuler(new T.Euler(...edge.turn.ElbowL!))
    const b = new T.Quaternion(...pinned.handHolds!.ElbowL!.direction)
    expect(a.angleTo(b)).toBeCloseTo(Math.PI / 90, 6)
    expect(q.angleTo(a) + q.angleTo(b)).toBeCloseTo(a.angleTo(b), 6)
  }
})

test('몸을 돌리고 늘여도 고정한 팔은 팔꿈치에서 벌어지지 않는다', () => {
  const { stage, walk } = actor()
  const c: Clip = {
    ...newClip('막기'), follow: 0, strike: 11,
    keys: [standingKey(0), { ...standingKey(9), stretch: 1.05, turn: { Body: [0, -0.3, 0] } },
      { ...standingKey(15), stretch: 0.95, turn: { Body: [0, 1.5, 0] } }, standingKey(23)]
  }
  const pinned = pinHand(walk, stage.ends, c, 'ElbowL', 9)
  for (let i = 5; i <= 18; i += 0.5) {
    const { matrices } = solve(walk, stage.ends, poseAt(walk, pinned, i, stage.ends))
    const elbow = (joint: 'ArmL' | 'ElbowL') => new T.Vector3(...walk.rest.ElbowL).applyMatrix4(matrices[joint])
    expect(elbow('ArmL').distanceTo(elbow('ElbowL'))).toBeLessThan(0.05 * walk.rest.Body[1])
  }
})

test('고정 구간 옆 컷에서 머리를 고쳐도 손과 든 물건은 그대로다', () => {
  const { stage, walk } = actor()
  const c: Clip = {
    ...newClip('막기'), follow: 0, strike: 11, item: { ...letter, hand: 'left' },
    keys: [{ ...standingKey(0), ease: 'even' },
      { ...standingKey(11), ease: 'even', move: { ElbowL: [0, 0.2, 0.3] }, turn: { Body: [0, 1.2, 0], ElbowL: [0.3, 0.4, 0] } },
      standingKey(23)]
  }
  const pinned = pinHand(walk, stage.ends, c, 'ElbowL', 11)
  const read = (clip: Clip, i: number) => [
    new T.Quaternion().setFromRotationMatrix(solve(walk, stage.ends, poseAt(walk, clip, i, stage.ends)).matrices.ElbowL),
    gripRotation(walk, clip, 'ElbowL', i)
  ]
  for (const frame of [9, 18]) {
    const key = editable(walk, pinned, frame, 'Head', stage.ends)
    const next = putPose(pinned, undefined, { ...key, turn: { ...key.turn, Head: [0, 0.3, 0] } })
    expect(poseAt(walk, next, frame).turn.Head).toEqual([0, 0.3, 0])
    read(next, frame).forEach((q, j) => expect(q.angleTo(read(pinned, frame)[j])).toBeLessThan(1e-6))
    const own = putPose(pinned, 'ElbowL', editable(walk, pinned, frame, undefined, stage.ends))
    expect(read(own, frame)[0].angleTo(read(pinned, frame)[0])).toBeLessThan(1e-6)
    expect(poseAt(walk, own, frame).move.ElbowL).toEqual(poseAt(walk, pinned, frame).move.ElbowL)
  }
})

test('때리기가 아닌 동작에서 던진 물건도 고정한 동안 몸통을 따르고 놓은 뒤에는 돌지 않는다', () => {
  const { stage, walk, pose } = actor()
  const c: Clip = {
    ...newClip('던지기'), follow: 0, item: { ...letter, hand: 'left', start: 0, release: 13, tail: 5 },
    keys: [standingKey(0), { ...standingKey(9), move: { ElbowL: [0, 0.2, 0.3] } },
      { ...standingKey(16), turn: { Body: [0.2, 1.4, 0] } }, standingKey(23)]
  }
  const read = (clip: Clip, i: number) => {
    pose(walk)
    stage.act(walk, clip, i, false)
    return stage.holder.quaternion.clone()
  }
  const pinned = pinHand(walk, stage.ends, c, 'ElbowL', 9)
  const body = (i: number) => new T.Quaternion().setFromRotationMatrix(solve(walk, stage.ends, poseAt(walk, pinned, i, stage.ends)).body).invert()
  expect(read(pinned, 9).angleTo(read(c, 9))).toBeLessThan(1e-6)
  expect(read(pinned, 3).angleTo(read(c, 3))).toBeLessThan(1e-6)
  const start = body(9).multiply(read(pinned, 9))
  for (const i of [10, 11, 12, 13]) expect(body(i).multiply(read(pinned, i)).angleTo(start)).toBeLessThan(1e-6)
  for (const i of [14, 16, 18]) expect(read(pinned, i).angleTo(read(pinned, 13))).toBeLessThan(1e-6)
})

test('머리가 넓은 망치는 손잡이 끝을 쥐고, 양끝이 같은 막대나 상자는 추측하지 않는다', () => {
  const hammer = new T.Group()
  const shaft = new T.Mesh(new T.BoxGeometry(0.1, 1, 0.1))
  const head = new T.Mesh(new T.BoxGeometry(0.76, 0.4, 0.4))
  head.position.y = 0.3
  hammer.add(shaft)
  expect(measureGrips(hammer).weapon).toBeUndefined()
  hammer.add(head)
  expect(measureGrips(hammer).weapon?.grip).toEqual([0, -0.36, 0])
  hammer.rotation.z = Math.PI / 2
  expect(measureGrips(hammer).weapon?.grip[0]).toBeCloseTo(0.36)
  expect(measureGrips(new T.Mesh(new T.BoxGeometry())).weapon).toBeUndefined()
  const sword = new T.Group()
  const blade = new T.Mesh(new T.BoxGeometry(0.1, 0.75, 0.03))
  const guard = new T.Mesh(new T.BoxGeometry(0.32, 0.05, 0.08))
  const hilt = new T.Mesh(new T.BoxGeometry(0.08, 0.25, 0.08))
  blade.position.y = 0.125
  guard.position.y = -0.24
  hilt.position.y = -0.375
  sword.add(blade, guard, hilt)
  expect(measureGrips(sword).weapon).toBeUndefined()
})
