import * as T from 'three'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, test } from 'vitest'
import { Library } from '../src/core/library'
import { performancePose } from '../src/renderer/gesture'
import { rig } from '../src/renderer/pose'
import { firstGesture, gestureTimes } from '../src/shared/gesture'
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
  const { act, letter } = performancePose(scene, meshes, parts, walk)
  function frame(i?: number, right = false) {
    pose(walk)
    act(walk, i === undefined ? undefined : firstGesture, i, right)
  }
  return { meshes, letter, frame }
}

test('각 구간에서 8컷의 시간을 더하면 지정한 길이와 같다', () => {
  const times = gestureTimes({ ...firstGesture, prepare: 161, peak: 801, recover: 1599 })
  expect(times).toHaveLength(24)
  expect(Math.min(...times)).toBeGreaterThanOrEqual(20)
  expect([0, 8, 16].map((i) => times.slice(i, i + 8).reduce((a, b) => a + b))).toEqual([161, 801, 1599])
})

test.each([true, false])('봉투 모서리가 손과 함께 움직이다가 손을 떠나며 작아진다 (오른손 %s)', (right) => {
  const { meshes, letter, frame } = actor()
  const hand = meshes[right ? 2 : 1]
  const lips = meshes[0].geometry
  const rest = lips.getAttribute('position')
  const paper = letter!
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
  const { meshes, letter, frame } = actor(true)
  const [mouth, , paw] = meshes
  const rest = new T.Matrix4()
  expect(letter).toBeUndefined()
  frame(0)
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
