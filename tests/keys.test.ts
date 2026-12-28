import { expect, test } from 'vitest'
import { BoxGeometry, BufferGeometry, CylinderGeometry, Mesh, Quaternion, SphereGeometry, Vector3 } from 'three'
import {
  between,
  clip,
  clips,
  newClip,
  renameClip,
  repeatPair,
  setKey,
  standingKey,
  type Keyframe
} from '../src/shared/gesture'
import { editable, poseAt, solve } from '../src/shared/solve'
import { rig } from '../src/renderer/pose'
import { proposal } from './created'

test('서 있는 두 끝 자세를 지키고, 간격을 유지하며 반복한다', () => {
  const start = newClip('손 흔들기')
  expect(start.keys.map((k) => k.frame)).toEqual([0, 23])
  const a = setKey(start, { ...standingKey(4), move: { ElbowR: [0, 1, 0] }, ease: 'quick' })
  const b = setKey(a, { ...standingKey(8), move: { ElbowR: [0, 0, 0] }, ease: 'slow' })
  expect(between(b.keys, 6).move.ElbowR?.[1]).toBe(0.25)
  const repeated = repeatPair(b, 8)!
  expect(repeated.keys.map((k) => k.frame)).toEqual([0, 4, 8, 12, 16, 23])
  expect(between(repeated.keys, 10).move.ElbowR?.[1]).toBe(0.25)
  expect(repeatPair(repeated, 16)).toBeUndefined()
  expect(clips.safeParse([a, b]).success).toBe(false)
  expect(clip.safeParse({ ...a, name: '빈손 걷기' }).success).toBe(false)
  expect(clip.parse({ ...a, follow: undefined }).follow).toBe(0)
})

test('머리와 몸이 늦게 기울며 직접 정한 값이 우선이고, 몸을 낮춰도 두 발은 제자리다', () => {
  const w = proposal()
  const k = standingKey(7)
  k.move.ElbowR = [0, 1, 0]
  const c = setKey(newClip('인사'), k)
  expect(poseAt(w, c, 7).turn.Body?.[2]).toBeGreaterThan(0)
  expect(poseAt(w, c, 7).turn.Head?.[2]).toBeLessThan(0)
  expect(poseAt(w, { ...c, follow: 0 }, 7)).toEqual(k)
  k.turn.Head = [0, 0.1, 0]
  k.move.Body = [0, -0.03, 0]
  expect(poseAt(w, c, 7)).toEqual(k)
  const before = solve(w, [], standingKey(0)),
    after = solve(w, [], k)
  for (const foot of ['KneeL', 'KneeR'] as const)
    expect(after.points[foot]!.distanceTo(before.points[foot]!)).toBeLessThan(0.00001)
})

test('몸통 높이는 자세 사이를 잇고 부피와 머리 크기, 두 발 자리를 지킨다', () => {
  const w = proposal()
  w.rest.Head = [0, 2, 0]
  w.rest.HipL[1] = w.rest.HipR[1] = 0.7
  const start = standingKey(0)
  const low = { ...standingKey(4), stretch: 0.8 }
  expect(between([start, low], 2).stretch).toBeCloseTo(0.9)
  const before = solve(w, [], start)
  const after = solve(w, [], low)
  expect(after.matrices.Body.determinant()).toBeCloseTo(1)
  expect(after.matrices.Head.determinant()).toBeCloseTo(1)
  expect(after.points.Head!.y).toBeLessThan(before.points.Head!.y)
  for (const foot of ['KneeL', 'KneeR'] as const) expect(after.points[foot]).toEqual(before.points[foot])
})

test('몸통을 늘리면 꼬리와 팔이 붙은 자리를 따라가고, 조금만 눌러도 팔꿈치가 꺾이지 않는다', () => {
  const w = proposal()
  w.rest.HipL[1] = w.rest.HipR[1] = 0.7
  w.rest.Tail = [0, 1, -0.4]
  w.rest.ArmL = [-0.5, 1.4, 0]
  w.rest.ElbowL = [-0.7, 1, 0.1]
  const at = (stretch: number) => solve(w, [], { ...standingKey(0), stretch })
  for (const height of [0.75, 1.25]) {
    const { matrices } = at(height)
    for (const j of ['Tail', 'ArmL'] as const) {
      const joined = new Vector3(...w.rest[j])
      const surface = joined.clone().applyMatrix4(matrices.Body)
      expect(joined.applyMatrix4(matrices[j]).distanceTo(surface)).toBeLessThan(1e-9)
      expect(matrices[j].determinant()).toBeCloseTo(1)
    }
  }
  const turn = (s: number) => new Quaternion().setFromRotationMatrix(at(s).matrices.ElbowL)
  expect(turn(1).angleTo(turn(0.99))).toBeLessThan(1e-6)
})

test('5컷에 옷자락 아래서 올라온 앞코를 짚고, 양발이 뜨면 한발 경고와 구별한다', () => {
  const w = proposal()
  w.links = { coat: 'Hem', left: 'KneeL', right: 'KneeR' }
  const coat = new Mesh(new BoxGeometry(1, 1, 0.6))
  coat.name = 'coat'
  coat.position.y = 1
  const boots = ['left', 'right'].map((name) => {
    const m = new Mesh(new BoxGeometry(0.1, 0.4, 0.1))
    m.name = name
    m.position.set(0, 0.2, 0.4)
    return m
  })
  const meshes = [coat, ...boots]
  for (const m of meshes) m.updateMatrixWorld()
  const issues = rig(meshes).check(w, false, (f) => {
    const m = solve(w, [], standingKey(0)).matrices
    if (f === 4) m.Body.makeTranslation(0, -0.2, 0)
    if (f === 7 || f === 8) m.KneeL.makeTranslation(0, 0.05, 0)
    if (f === 7) m.KneeR.makeTranslation(0, 0.05, 0)
    if (f === 9) m.KneeR.makeTranslation(0, -0.05, 0)
    return m
  })
  expect(issues.filter((i) => i.frame === 4).map((i) => i.text)).toEqual(['옷 뚫림', '옷 뚫림'])
  expect(issues.filter((i) => i.frame === 7)).toMatchObject([{ jump: true, text: '뛰는 중' }])
  expect(issues.filter((i) => i.frame === 8)).toMatchObject([{ text: '왼발 뜸' }])
  expect(issues.filter((i) => i.frame === 9)).toMatchObject([{ text: '오른발 바닥 아래' }])
})

test('몸과 머리를 한 컷에서만 정해도 기울기가 끊기지 않고, 잡은 자세는 보이던 그대로다', () => {
  const w = proposal()
  const up = { ElbowR: [0, 1, 0] as [number, number, number] }
  const own: Keyframe = { ...standingKey(15), move: up, turn: { Body: [0.05, 0, 0], Head: [0.2, 0, 0] } }
  const c = setKey(setKey(newClip('인사'), { ...standingKey(7), move: up }), own)
  const turns = Array.from({ length: 24 }, (_, f) => poseAt(w, c, f).turn)
  for (const id of ['Body', 'Head'] as const)
    for (let f = 1; f < 24; f++)
      expect(Math.abs((turns[f][id]?.[2] ?? 0) - (turns[f - 1][id]?.[2] ?? 0))).toBeLessThan(0.1)
  expect(turns[15]).toEqual(own.turn)
  // Inserting or grabbing between the two keeps the picture of that cut.
  expect(poseAt(w, setKey(c, editable(w, c, 11)), 11).turn).toEqual(turns[11])
  expect(editable(w, c, 7).turn.Head).toBeUndefined()
  expect(editable(w, c, 7, 'Head').turn.Head).toEqual(turns[7].Head)
  const held = { ...c, keys: [0, 23].map((frame) => ({ ...standingKey(frame), move: up })) }
  expect(poseAt(w, held, 23).turn).toEqual(poseAt(w, held, 12).turn)
})

test('발을 둔 채 몸만 떠서 장화가 옷에서 빠지면 짚는다', () => {
  const w = proposal()
  w.links = { coat: 'Hem', left: 'KneeL', right: 'KneeR' }
  const box = (name: string, size: [number, number, number], x: number, y: number) => {
    const m = new Mesh(new BoxGeometry(...size))
    m.name = name
    m.position.set(x, y, 0)
    m.updateMatrixWorld()
    return m
  }
  const meshes = [box('coat', [1, 1, 0.6], 0, 0.9), box('left', [0.2, 0.5, 0.2], -0.2, 0.25), box('right', [0.2, 0.5, 0.2], 0.2, 0.25)]
  const issues = rig(meshes).check(w, false, (f) => {
    const m = solve(w, [], standingKey(0)).matrices
    if (f === 5) m.Body.makeTranslation(0, 0.05, 0)
    if (f === 6) m.Body.makeTranslation(0, 0.3, 0)
    return m
  })
  expect(issues.map((i) => [i.frame, i.text])).toEqual([
    [6, '왼발 떨어짐'],
    [6, '오른발 떨어짐']
  ])
})

test('이름을 거듭 고쳐도 처음 이름으로 보내고, 이전 이름을 재사용한 새 동작은 구별한다', () => {
  const a = newClip('Jump')
  const b = renameClip(renameClip(a, '깜짝 폴짝'), '건너뛰기')
  expect(clip.parse(b).origin).toBe('Jump')
  expect(clips.safeParse([a, newClip('jump')]).success).toBe(false)
  expect(newClip('jump', [b]).origin).toBeDefined()
})

test('이름 없는 긴 옷은 다리를 감춰도 괜찮고 밑단 위에 크게 드러날 때만 경고한다', () => {
  const w = proposal()
  w.links = { shell: 'Body', left: 'KneeL', right: 'KneeR' }
  w.rest.HipL = [-0.2, 0.75, 0]
  w.rest.HipR = [0.2, 0.75, 0]
  w.rest.KneeL = [-0.2, 0.5, 0]
  w.rest.KneeR = [0.2, 0.5, 0]
  function box(name: string, x: number, y: number, width: number, height: number) {
    const mesh = new Mesh(new BoxGeometry(width, height, width))
    mesh.name = name
    mesh.position.set(x, y, 0)
    mesh.updateMatrixWorld()
    return mesh
  }
  const ready = rig([box('shell', 0, 1, 1, 1), box('left', -0.2, 0.2, 0.2, 0.4), box('right', 0.2, 0.2, 0.2, 0.4)])
  const motion = (frame: number) => {
    const m = solve(w, [], standingKey(0)).matrices
    if (frame === 2) m.KneeL.makeTranslation(0, 0.4, 0)
    if (frame === 3) m.KneeL.makeTranslation(0, 0.2, 0.6)
    if (frame === 4) m.KneeL.makeTranslation(0, 0.002, 0.6)
    // A single small patch above the hem does not expose the whole strip below it.
    if (frame === 5) m.KneeL.makeScale(0.1, 0.025, 0.1).setPosition(0, 0.6, 0.6)
    return m
  }
  const result = ready.check(w, false, motion)
  expect(ready.check(w, 'preset', motion).some(i => i.text === '옷 뚫림')).toBe(false)
  expect(ready.check(w, 'stride', motion).some(i => i.text === '옷 뚫림')).toBe(false)
  expect(result.filter(i => i.key)).toMatchObject([{ frame: 3, key: 'left', text: '옷 뚫림' }])
})

test('긴 옷과 치마만 옷으로 보고 둥근 몸통, 짧은 상의, 망토, 네 발은 고르지 않는다', () => {
  const w = proposal()
  w.rest.HipL = [-0.2, 0.75, 0]
  w.rest.HipR = [0.2, 0.75, 0]
  w.rest.KneeL = [-0.2, 0.5, 0]
  w.rest.KneeR = [0.2, 0.5, 0]
  function part(name: string, geometry: BufferGeometry, y: number, z = 0) {
    const mesh = new Mesh(geometry)
    mesh.name = name
    mesh.position.set(0, y, z)
    mesh.updateMatrixWorld()
    return mesh
  }
  const long = () => part('long', new CylinderGeometry(0.4, 0.5, 1, 24), 1)
  const skirt = () => part('skirt', new CylinderGeometry(0.3, 0.6, 0.5, 24), 0.75)
  const torso = () => part('torso', new SphereGeometry(0.5, 24, 16), 1)
  const top = () => part('top', new CylinderGeometry(0.5, 0.5, 0.6, 24), 1.1)
  const cape = () => part('cape', new BoxGeometry(1.4, 1.6, 0.05), 1.2, -0.6)
  function found(pieces: Mesh[], quadruped?: true) {
    const links = Object.fromEntries(pieces.map((p) => [p.name, 'Body' as const]))
    return rig(pieces).coat({ ...w, quadruped, links })
  }
  expect(found([long()])).toBe('long')
  expect(found([torso(), skirt()])).toBe('skirt')
  expect(found([cape(), long()])).toBe('long')
  expect(found([torso()])).toBeUndefined()
  expect(found([top()])).toBeUndefined()
  expect(found([cape(), torso()])).toBeUndefined()
  expect(found([long()], true)).toBeUndefined()
})
