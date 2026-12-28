import { expect, test } from 'vitest'
import { BoxGeometry, type BufferGeometry, Mesh, OrthographicCamera, SphereGeometry } from 'three'
import { ancestors, eyeBlockers, inspect } from '../src/renderer/inspect'
import { mannequin } from './created'

function box(name: string, x: number, z: number, size = 1) {
  const mesh = new Mesh<BufferGeometry>(new BoxGeometry(size, size, size))
  mesh.name = name
  mesh.position.set(x, 0, z)
  mesh.updateMatrixWorld()
  return mesh
}
const camera = new OrthographicCamera(-5, 5, 5, -5, 0.01, 50)
camera.position.z = 10
camera.updateMatrixWorld()

test('서로만 닿은 장식도 본체에서 떨어진 부위에 포함하고, 이어 붙이면 제외한다', () => {
  const body = box('몸통', 0, 0, 2)
  const star = box('별', 2, 0)
  const tip = box('끝', 3, 0)
  expect(inspect([body, star, tip], [], camera).detached).toEqual(['별', '끝'])
  const joint = box('받침', 1, 0)
  expect(inspect([body, joint, star, tip], [], camera).detached).toEqual([])
})
test('경계 상자만 겹치면 붙은 것으로 세지 않는다', () => {
  const a = box('몸통', 0, 0)
  a.geometry = new SphereGeometry(1, 16, 16)
  const b = box('귀', 1.3, 1.3)
  expect(inspect([a, b], [], camera).detached).toEqual(['귀'])
})
test('예시 장면에서 눈 중심을 가린 부위를 찾는다', () => {
  const eye = box('눈', 0, 1, 0.25)
  const brim = box('챙', 0, 2)
  expect(inspect([eye, brim], ['눈'], camera).blockers).toEqual(['챙'])
  expect(inspect([eye], ['눈'], camera).blockers).toEqual([])
})

test('보내기에서는 눈 중심을 비켜 눈 위쪽만 덮는 챙도 알린다', () => {
  const eye = box('눈', 0, 1)
  const brim = box('모자챙', 0, 2, 0.15)
  brim.position.y = 0.325
  brim.updateMatrixWorld()
  expect(eyeBlockers([eye, brim], ['눈'], camera)).toEqual([])
  expect(eyeBlockers([eye, brim], ['눈'], camera, true)).toEqual(['모자챙'])
})

test('반짝임 위의 반짝임도 눈에 딸린 부위로 찾는다', () => {
  const [head, eye, shine, dot] = mannequin().map((p, i) => ({ ...p, shape: { ...p.shape, parent: i } }))
  const parts = [head, eye, shine, dot]
  expect(ancestors(parts, dot.key)).toEqual([shine.key, eye.key, head.key])
  expect(ancestors(parts, head.key)).toEqual([])
})
