import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { Library } from '../src/core/library'
import { between, clip, gestureCuts, letter, newClip, standingKey, type Clip, type HandHold } from '../src/shared/gesture'
import { delay, delayChanges, deletePose, easePose, putPose, rowKeys, samplePose } from '../src/shared/tracks'
import { created, proposal } from './created'
import { editable, poseAt, setHold } from '../src/shared/solve'

const facing: Pick<HandHold, 'direction' | 'gripDirection'> = { direction: [0, 0, 0, 1], gripDirection: [0, 0, 0, 1] }
function swing(): Clip {
  return {
    ...newClip('공격'),
    strike: 11,
    keys: [0, 7, 9, 11, 13, 16, 19, 23].map((frame) => ({
      ...standingKey(frame),
      tailTurn: frame,
      turn: { Head: [0, frame / 100, 0] },
      move: { ElbowR: [0, frame / 20, 0] }
    }))
  }
}

test('손과 타격은 그대로, 머리와 꼬리는 다른 컷에 멈춘다', () => {
  const c = swing()
  const shifted = clip.parse(delay(delay(c, 'Head', 1), 'Tail', 2))
  expect(shifted.strike).toBe(11)
  expect(samplePose(shifted, 11).move.ElbowR).toEqual(c.keys[3].move.ElbowR)
  expect(samplePose(shifted, 12).turn.Head).toEqual(c.keys[3].turn.Head)
  expect(samplePose(shifted, 13).tailTurn).toBe(11)
  for (let i = 0; i < 24; i++) {
    expect(samplePose(c, i)).toEqual(between(c.keys, i))
    expect(samplePose(shifted, i).move).toEqual(between(c.keys, i).move)
  }
  expect(delay(delay(shifted, 'Head', 0), 'Tail', 0)).toEqual(c)
})

test('꼬리 점을 옮기고 잇는 방법을 바꿔도 다른 줄은 유지한다', () => {
  const c = delay(swing(), 'Head', 1)
  const key = rowKeys(c, 'Tail')[3]
  const moved = putPose(c, 'Tail', { ...key, frame: 12 }, 11)
  const changed = clip.parse(easePose(moved, 'Tail', rowKeys(moved, 'Tail')[3], 'quick'))
  expect(changed.delays).toEqual({ Head: 1 })
  expect(changed.keys.find((k) => k.frame === 12)?.parts).toEqual({ Tail: 'quick' })
  expect(samplePose(changed, 12).tailTurn).toBe(11)
  expect(samplePose(changed, 12.5).tailTurn).toBe(12.5)
  expect(deletePose(changed, 'Tail', 12).keys.some((k) => k.frame === 12)).toBe(false)
  for (let n = 0; n < 24; n++) {
    expect(samplePose(changed, n).turn).toEqual(samplePose(c, n).turn)
    expect(samplePose(changed, n).move).toEqual(samplePose(c, n).move)
  }
})

test('전체 줄에서 자세를 고쳐도 부위마다 정한 잇기는 남는다', () => {
  const c = easePose(swing(), 'Tail', rowKeys(swing(), 'Tail')[3], 'quick')
  const key = samplePose(c, 11)
  const edited = clip.parse(putPose(c, undefined, { ...key, move: { ...key.move, ElbowR: [0, 1, 0] } }))
  expect(edited.keys.find((k) => k.frame === 11)?.parts).toMatchObject({ Tail: 'quick', Head: 'smooth' })
  for (let n = 0; n < 24; n++) {
    expect(samplePose(edited, n).tailTurn).toBe(samplePose(c, n).tailTurn)
    expect(samplePose(edited, n).turn).toEqual(samplePose(c, n).turn)
  }
})

test('끝을 넘는 점을 합쳐도 0으로 복구되고, 반복이면 24컷 전체가 돈다', () => {
  const c = swing()
  c.keys.splice(-1, 0, { ...standingKey(22), tailTurn: 42 })
  const once = delay(c, 'Tail', 4)
  expect(rowKeys(once, 'Tail').map((k) => k.frame)).toEqual([0, 11, 13, 15, 17, 20, 23])
  expect(samplePose(once, 23).tailTurn).toBe(23)
  expect(delay(once, 'Tail', 0)).toEqual(c)
  for (let cuts = 1; cuts <= 4; cuts++) {
    const loop = delay({ ...c, loop: true }, 'Tail', cuts)
    for (let i = 0; i < 24; i++)
      expect(samplePose(loop, i).tailTurn).toBe(samplePose(c, (i + 24 - cuts) % 24).tailTurn)
  }
})

test('부위 편집과 형식 변경은 함께 저장하고, 되돌려도 기록을 새 형식에 남긴다', () => {
  const root = mkdtempSync(join(tmpdir(), 'track-'))
  let lib = new Library(root, true)
  const db = lib['db']
  db.exec('PRAGMA user_version=12')
  const version = () => db.prepare('PRAGMA user_version').get()?.user_version
  try {
    const { id } = lib.create(created().first)
    const walk = proposal()
    walk.links = { Part_1: 'Head', Part_2: 'Head', Part_3: 'Body' }
    lib.change({ op: 'walk', id, walk })
    const basic = { op: 'clips' as const, id, clips: [swing()] }
    lib.change(basic)
    expect(version()).toBe(12)
    const changed = { ...basic, clips: [delay(swing(), 'Tail', 2)] }
    expect(lib.needsTrackFormat(changed.clips)).toBe(true)
    db.exec("CREATE TRIGGER fail BEFORE UPDATE ON models BEGIN SELECT RAISE(ABORT,'stop'); END")
    expect(() => lib.change(changed)).toThrow(/stop/)
    expect(version()).toBe(12)
    db.exec('DROP TRIGGER fail')
    lib.change(changed)
    expect(version()).toBe(13)
    expect(lib.change({ op: 'undo', id }).clips).toEqual(basic.clips)
    expect(version()).toBe(13)
    lib.close()
    lib = new Library(root, false)
    lib.load(id)
    expect(lib.change({ op: 'redo', id }).clips).toEqual(changed.clips)
    const paced = { ...basic, clips: [{ ...changed.clips[0], pace: 'fast' as const }] }
    expect(lib.needsTrackFormat(paced.clips)).toBe(true)
    lib.change(paced)
    expect(lib['db'].prepare('PRAGMA user_version').get()?.user_version).toBe(14)
    expect(lib.change({ op: 'undo', id }).clips).toEqual(changed.clips)
    expect(lib.needsTrackFormat(paced.clips)).toBe(false)
    lib.close()
    lib = new Library(root, false)
    lib.load(id)
    expect(lib.change({ op: 'redo', id }).clips).toEqual(paced.clips)
    const held = { ...paced, clips: [setHold(paced.clips[0], 'ElbowL', { ...facing, start: 9, last: 16, offset: [0, 0.2, 0] })] }
    expect(lib.needsTrackFormat(held.clips)).toBe(true)
    lib.change(held)
    expect(lib['db'].prepare('PRAGMA user_version').get()?.user_version).toBe(16)
    expect(lib.change({ op: 'undo', id }).clips).toEqual(paced.clips)
    lib.close()
    lib = new Library(root, false)
    lib.load(id)
    expect(lib.needsTrackFormat(held.clips)).toBe(false)
    expect(lib.change({ op: 'redo', id }).clips).toEqual(held.clips)
    const coat = { ...held, clips: [{ ...held.clips[0], hemFollow: 0.62 }] }
    expect(lib.needsTrackFormat(coat.clips)).toBe(true)
    lib.change(coat)
    expect(lib['db'].prepare('PRAGMA user_version').get()?.user_version).toBe(17)
    expect(lib.change({ op: 'undo', id }).clips).toEqual(held.clips)
    lib.close()
    lib = new Library(root, false)
    lib.load(id)
    expect(lib.needsTrackFormat(coat.clips)).toBe(false)
    expect(lib.change({ op: 'redo', id }).clips).toEqual(coat.clips)
  } finally {
    lib.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('같은 자세를 옮기면 알리고, 실제 회전이나 반복 경계가 달라지면 알리지 않는다', () => {
  const c = swing()
  for (const k of c.keys) {
    delete k.tailTurn
    if (k.frame && k.frame < 23) k.tailBehind = true
  }
  expect(delayChanges(c, 'Tail', 2)).toBe(false)
  expect(delayChanges(c, 'KneeR', 4)).toBe(false)
  expect(delayChanges(c, 'Head', 1)).toBe(true)
  expect(delayChanges({ ...c, loop: true }, 'Tail', 2)).toBe(true)
  c.keys[2].tailTurn = 20
  expect(delayChanges(c, 'Tail', 2)).toBe(true)
})

test('표정, 들고 놓는 때, 늦춘 꼬리는 원본 컷에서 읽는다', () => {
  const c = delay(swing(), 'Tail', 2)
  c.item = { ...letter, start: 2, release: 17, tail: 4 }
  c.expression = { start: 3, last: 14, smile: true, closed: false, surprise: false }
  const fast = clip.parse({ ...c, pace: 'fast' })
  const cuts = gestureCuts(fast)
  expect(cuts.map(cut => cut.frame)).toEqual([0, 2, 3, 10, 11, 12, 14, 17, 21, 23])
  for (const { frame } of cuts) expect(samplePose(fast, frame)).toEqual(samplePose(c, frame))
})

test('손 위치 고정은 양옆 자세에 이어지고 풀면 늦춘 원래 자세가 돌아온다', () => {
  const w = proposal()
  const c = delay({ ...swing(), follow: 0 }, 'ElbowR', 1)
  const hold = { ...facing, start: 10, last: 17, offset: [0, 0.12, 0.23] as [number, number, number] }
  const pinned = setHold(c, 'ElbowR', hold)
  const point = (f: number) => poseAt(w, pinned, f).move.ElbowR
  for (const f of [0, 8, 20, 23]) expect(point(f)).toEqual(samplePose(c, f).move.ElbowR)
  for (const f of [10, 11.5, 13, 16, 17]) expect(point(f)).toEqual(hold.offset)
  expect(point(9)?.[2]).toBeCloseTo(0.115)
  expect(point(18)?.[2]).toBeGreaterThan(point(19)![2])
  expect(point(19)?.[2]).toBeGreaterThan(0)
  expect(setHold(pinned, 'ElbowR')).toEqual(c)
  expect(clip.safeParse(setHold(c, 'ElbowR', { ...hold, last: 9 })).success).toBe(false)
})

test('고정 구간 앞뒤에서 다른 부위를 고쳐도 손은 보이던 자리에 남는다', () => {
  const w = proposal()
  const c = setHold({ ...newClip('공격'), follow: 0 }, 'ElbowR', { ...facing, start: 10, last: 15, offset: [0, 0.1, 0.4] })
  for (const frame of [9, 16]) {
    const before = poseAt(w, c, frame).move.ElbowR
    const key = editable(w, c, frame)
    const next = putPose(c, undefined, { ...key, turn: { ...key.turn, Head: [0, 0.2, 0] } })
    expect(poseAt(w, next, frame).move.ElbowR).toEqual(before)
  }
  expect(editable(w, c, 12).move.ElbowR).toBeUndefined()
})

test('컷은 보이는 위치를 복사하고, 빠르기와 동작 복제는 양손 고정 구간을 유지한다', () => {
  const w = proposal()
  const one = setHold({ ...swing(), follow: 0 }, 'ElbowR', { ...facing, start: 9, last: 16, offset: [0, 0.1, 0] })
  const c = setHold(one, 'ElbowL', { ...facing, start: 2, last: 12, offset: [0, 0, 0.3] })
  const copy = poseAt(w, c, 11)
  const pasted = putPose(c, 'ElbowR', { ...copy, frame: 19 })
  expect(pasted.handHolds).toEqual(c.handHolds)
  expect(poseAt(w, pasted, 19).move.ElbowR).toEqual(copy.move.ElbowR)
  const hidden = putPose(c, 'ElbowR', { ...standingKey(13), move: { ElbowR: [0, 0.4, 0] } })
  expect(poseAt(w, hidden, 13).move.ElbowR).toEqual(copy.move.ElbowR)
  expect(poseAt(w, setHold(hidden, 'ElbowR'), 13).move.ElbowR).toEqual([0, 0.4, 0])
  for (const pace of ['normal', 'fast', 'heavy']) {
    const clone = clip.parse({ ...c, name: '복사', pace })
    expect(setHold(clone, 'ElbowL').handHolds).toEqual(one.handHolds)
    expect(clone.handHolds).toEqual(c.handHolds)
    for (const { frame } of gestureCuts(clone)) expect(poseAt(w, clone, frame)).toEqual(poseAt(w, c, frame))
  }
})
