import { homedir } from 'node:os'
import { privateText } from '../src/core/make'
import { expect, test } from 'vitest'
import { readDesign } from '../src/core/design'
const body = { id: 1, parent: 0, shape: 'ball', color: '#e8a33f', name: '몸통', at: [0, 1, 0], size: [1, 1, 1] }
const brim = { ...body, id: 2, parent: 1, name: '모자챙' }
const band = { ...body, id: 3, parent: 2, name: '장식' }
function reply(...parts: object[]) {
  return JSON.stringify({ name: '여울', parts })
}

test('지원하지 않는 도형과 명령, 잘못된 크기와 연결은 만들지 않는다', () => {
  for (const invalid of [
    { shape: 'shell' },
    {
      shape: 'lathe',
      profile: [
        [0, 1],
        [0, 0.5]
      ]
    },
    { size: [1, 1, 201] },
    { at: [0, -22, 1] },
    { name: 'sea.003' },
    { parent: 1 },
    { parent: 3 },
    { python: 'print(5)' }
  ]) {
    expect(() => readDesign(reply({ ...body, ...invalid }))).toThrow()
  }
  expect(() => readDesign(reply(...Array(97).fill(body)))).toThrow(/96/)
  expect(() => readDesign(reply(body, body))).toThrow(/겹칩니다/)
  expect(() => readDesign('not json')).toThrow(/JSON/)
})
test('고른 부위와 그 자식만 바꾼다', () => {
  const current = readDesign(reply(body, brim, band))
  const target = { current, id: 2 }
  const reduced = { ...brim, size: [0.7, 0.2, 0.6] }
  expect(readDesign(reply(reduced), target).parts).toEqual([current.parts[0], expect.objectContaining(reduced)])
  expect(() => readDesign(reply(reduced, body), target)).toThrow(/밖/)
  expect(() => readDesign(reply({ ...reduced, parent: 0 }), target)).toThrow(/연결/)
  expect(() => readDesign(reply(reduced, { ...band, id: 1 }), target)).toThrow(/겹칩니다/)
})

test('요청에 적은 사용자 이름과 경로만 가리고 비율과 고정 지시는 그대로 둔다', () => {
  const clean = (text: string) => privateText(text, 'art')
  expect(clean('키를 1/2로, 몸/머리 비율 유지')).toBe('키를 1/2로, 몸/머리 비율 유지')
  expect(clean('art의 party 모자 /tmp/a/b.png ~/x')).toBe('[사용자]의 party 모자 [경로] [경로]')
  expect(clean(homedir() + '/a')).not.toContain(homedir())
})
