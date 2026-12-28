import { suggest, walk } from '../src/shared/walk'
import { readFileSync } from 'node:fs'
import { readDesign } from '../src/core/design'
import { finish } from '../src/core/materials'

const body = {
  id: 1,
  parent: 0,
  group: '머리',
  name: '얼굴',
  shape: 'ball',
  at: [0, 1, 0],
  size: [1, 1, 1],
  color: '#da6745',
  smooth: true
}
const eye = {
  id: 2,
  parent: 1,
  name: '눈',
  eye: true,
  shape: 'box',
  at: [0, 1, 0.5],
  size: [0.1, 0.1, 0.1],
  color: '#552222'
}
const base = {
  ...eye,
  id: 3,
  name: '받침',
  group: '받침대',
  parent: 0,
  eye: false,
  at: [0, 0.25, 0],
  size: [0.8, 0.5, 0.8]
}
export function created() {
  const current = readDesign(JSON.stringify({ name: '모형', parts: [body, eye, base] }))
  const initial = finish(readFileSync('tests/fixtures/base.glb'), current)
  const design = readDesign(
    JSON.stringify({
      name: '모형',
      parts: [
        { ...body, shape: 'box' },
        { ...eye, name: '코', eye: false }
      ]
    }),
    { current, id: 1 }
  )
  const changed = finish(readFileSync('tests/fixtures/edit.glb'), {
    ...design,
    parts: design.parts.filter((p) => p.id !== 3)
  })
  return {
    first: { design: current, glb: initial, request: '동그란 얼굴' },
    next: { design, glb: changed, request: '각진 얼굴에 코를 달아 줘' }
  }
}

export function mannequin(body = '몸통 우비') {
  const shape = created().first.design.parts[0]
  const parts = ['머리', body, '왼쪽 팔', '오른쪽 팔', '왼쪽 장화', '오른쪽 장화', '꼬리'].map((name, i) => ({
    key: 'Part_' + (i + 1),
    name,
    shape: { ...shape, id: i + 1, name, group: name },
    color: '#000000',
    roughness: 1,
    unlit: false
  }))
  return parts
}
export function proposal(body?: string) {
  return walk.parse(suggest(mannequin(body), {}))
}
