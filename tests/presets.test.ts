import { Vector3 } from 'three'
import { solve } from '../src/shared/solve'
import { expect, test } from 'vitest'
import { between, clip, farthestCut, gestureCuts, gestureTimes, newClip } from '../src/shared/gesture'
import { proposeFace } from '../src/shared/mouth'
import { preset, templates } from '../src/shared/presets'
import type { Part } from '../src/shared/studio'
import { mannequin, proposal } from './created'

test.each(templates)('%s은 처음과 끝을 포함한 보통 자세로 저장한다', (kind) => {
  const base = newClip(kind)
  const c = clip.parse(preset(kind, base, proposal(), []))
  expect(base.keys).toHaveLength(2)
  expect(c.keys.length).toBeGreaterThan(2)
  expect(c.strike).toBe(kind === '휘두르기' ? 11 : undefined)
  if (kind === '휘두르기') {
    expect(between(c.keys, 12).quarterTurn).toBe(28)
    expect(c.item).toBeNull()
  }
  if (kind === '폴짝') {
    expect(between(c.keys, 5).stretch).toBeLessThan(1)
    expect(between(c.keys, 12).move.KneeL?.[1]).toBeGreaterThan(0)
  }
})

test('네발은 마지막에 옆으로 누워 눈을 감고 입을 벌린다', () => {
  const w = { ...proposal(), quadruped: true as const }
  const c = clip.parse(preset('쓰러지기', newClip('쓰러지기'), w, []))
  expect(c.keys.length).toBeLessThanOrEqual(8)
  expect(between(c.keys, 23).turn.Body?.[2]).toBeCloseTo(Math.PI / 2)
  expect(c.expression).toMatchObject({ closed: true, openMouth: true, smile: false })
})

test('얼굴 제안은 눈썹과 반사광을 빼고, 눈의 높이가 다르거나 입이 모호하면 직접 짚게 한다', () => {
  const p = mannequin()[0]
  const part = (name: string, x: number, y: number): Part => ({
    ...p,
    key: name,
    name,
    shape: { ...p.shape, at: [x, y, 1] }
  })
  const parts = [
    part('왼눈', -1, 2),
    part('오른눈', 1, 2),
    part('입', 0, 1),
    part('눈썹', 1, 3),
    part('눈 반사광', 1, 2)
  ]
  expect(proposeFace(parts, {})).toEqual({ left: '왼눈', right: '오른눈', mouth: ['입'] })
  expect(proposeFace([...parts, part('웃는 입', 0, 1)], {})).toBeUndefined()
  expect(proposeFace([part('왼눈', -1, 3), ...parts.slice(1)], {})).toBeUndefined()
  expect(proposeFace([{ ...p, shape: undefined }], {})).toBeUndefined()
})

test('새 휘두르기는 몸통이 비틀려도 꼬리 뿌리와 끝이 뒤에 남는다', () => {
  const w = proposal()
  w.links.tail = 'Tail'
  const c = clip.parse(preset('휘두르기', newClip('공격'), w, []))
  for (const n of [10, 11, 12, 13]) {
    const pose = between(c.keys, n)
    const { matrices } = solve(w, [], pose)
    const behind = new Vector3(...w.rest.Body).add(new Vector3(0, 0, -1))
    const hip = new Vector3(...w.rest.Body).applyMatrix4(matrices.Body)
    expect(behind.applyMatrix4(matrices.Tail).z).toBeLessThan(hip.z - 0.9)
  }
})

test('옆뷰 점프는 높이를 게임에 맡기고 공중에서만 무릎을 당긴다', () => {
  const c = clip.parse(preset('옆뷰 점프', newClip('점프'), proposal(), []))
  expect(c.basis).toBe('옆뷰 점프')
  expect(between(c.keys, 4).stretch).toBeGreaterThan(1)
  expect(between(c.keys, 12).move.KneeL![1]).toBeGreaterThan(0)
  expect(between(c.keys, 12).move.KneeR![1]).toBeGreaterThan(0)
  expect(between(c.keys, 19).move.KneeL![2]).toBeGreaterThan(0)
  expect(between(c.keys, 22).stretch).toBeLessThan(1)
  for (let frame = 0; frame < 24; frame++) {
    const { move } = between(c.keys, frame)
    expect(move.Body?.[1] ?? 0).toBe(0)
    if (frame > 0 && frame < 22) continue
    expect(move.KneeL?.[1] ?? 0).toBe(0)
    expect(move.KneeR?.[1] ?? 0).toBe(0)
  }
})

test('옆뷰 쓰러지기만 꼬리가 달린 쪽에 따라 옆으로 뺀다', () => {
  const w = proposal()
  for (const side of [-1, 1]) {
    w.rest.Tail[0] = side * 0.2
    const last = (basis: '쓰러지기' | '옆뷰 쓰러지기') =>
      clip.parse(preset(basis, newClip('쓰러지기'), w, [])).keys.at(-1)!
    expect(last('옆뷰 쓰러지기').tailTurn! * side).toBeLessThan(-90)
    expect(last('쓰러지기').tailTurn).toBeUndefined()
  }
})

test('공격은 보통으로 시작하고, 빠르기가 없던 공격의 길이와 자세는 유지한다', () => {
  const c = preset('휘두르기', newClip('공격'), proposal(), [])
  expect(c.pace).toBe('normal')
  delete c.pace
  const original = JSON.stringify(c)
  expect(gestureTimes(c)).toEqual([...Array(8).fill(40), ...Array(8).fill(20), ...Array(8).fill(55)])
  expect(gestureCuts(c)).toHaveLength(24)
  expect(JSON.stringify(c)).toBe(original)
})

test.each([
  ['fast', 10, 230, 85, 125],
  ['normal', 16, 460, 250, 330],
  ['heavy', 24, 780, 380, 480]
] as const)('%s · 맨손 공격의 타격과 그 양쪽은 남기고 시각을 다시 계산한다', (pace, count, total, before, after) => {
  const c = preset('휘두르기', newClip('공격'), proposal(), [])
  const keys = JSON.stringify(c.keys)
  for (let strike = 0; strike < 24; strike++) {
    const g = { ...c, strike, pace }
    const cuts = gestureCuts(g)
    expect(cuts).toHaveLength(count)
    expect(cuts.every(({ ms }) => ms >= 20)).toBe(true)
    expect(cuts.reduce((sum, { ms }) => sum + ms, 0)).toBe(total)
    for (const frame of [strike - 1, strike, strike + 1].filter(n => n >= 0 && n < 24))
      expect(cuts.map(cut => cut.frame)).toContain(frame)
    if (strike === 11 || strike === 16)
      expect(gestureTimes(g).slice(0, strike).reduce((a, b) => a + b, 0)).toBe(strike === 11 ? before : after)
  }
  expect(JSON.stringify(c.keys)).toBe(keys)
})

test('뻗은 컷은 손이 실제로 더 나갈 때만 제안하고, 내려찍는 중이면 제안하지 않는다', () => {
  const tips = (fronts: number[], lows: number[] = []) => fronts.map((front, i) => ({ front, low: lows[i] ?? 1 }))
  expect(farthestCut(tips([0, 0.4, 1, 1.3, 0.2]), 2, 1)).toBe(3)
  expect(farthestCut(tips([0, 0.4, 1, 1.03, 0.2]), 2, 1)).toBeUndefined()
  // A kick or a bite: the hands stay, or only sway with the body.
  expect(farthestCut(tips([0, 0, 0, 0]), 2, 1)).toBeUndefined()
  expect(farthestCut(tips([0, 0.08, 0, 0]), 2, 1)).toBeUndefined()
  // Overhead: farthest while it is still above the target.
  expect(farthestCut(tips([0, 1.2, 1, 0.9], [1, 1.4, 0.6, 0.5]), 2, 1)).toBeUndefined()
  // The item is not in the hand yet at the current strike.
  expect(farthestCut([undefined, undefined, { front: 0, low: 1 }, { front: 1, low: 1 }], 1, 1)).toBe(3)
  expect(farthestCut([undefined, undefined], 1, 1)).toBeUndefined()
})
