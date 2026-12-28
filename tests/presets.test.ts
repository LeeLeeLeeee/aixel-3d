import { expect, test } from 'vitest'
import { between, clip, newClip } from '../src/shared/gesture'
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
