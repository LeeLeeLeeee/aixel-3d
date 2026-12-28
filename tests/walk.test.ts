import { test, expect } from 'vitest'
import { Matrix4, Vector3, BoxGeometry, Mesh } from 'three'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { bind, linkParts, jointTip, renewTips, frames, handOptions, paws, sample, suggest, suggestHop, reposition, stepSize } from '../src/shared/walk'
import { firstWalk, rig } from '../src/renderer/pose'
import { standing, idleTimes } from '../src/renderer/idle'
import { newClip, setKey, standingKey } from '../src/shared/gesture'
import { readGlb } from '../src/core/glb'
import { Library } from '../src/core/library'
import { created, mannequin, proposal } from './created'

test('목 위에서 머리에 닿은 묶음만 처음에 머리로 연결하고, 이미 정한 관절은 보존한다', () => {
  const parts = mannequin()
  for (const [name, y] of [
    ['새싹', 2],
    ['잎', 2.2],
    ['단추', 0.2],
    ['장식', 2]
  ] as const) {
    const id = parts.length + 1
    const shape = {
      ...parts[0].shape,
      id,
      name,
      group: name,
      parent: id === 9 ? 8 : 0
    }
    shape.at = [0, y, 0]
    parts.push({ ...parts[0], shape, key: 'Part_' + id, name })
  }
  const contacts = new Map([
    ['Part_8', ['Part_1']],
    ['Part_10', ['Part_1']]
  ])
  const saved = suggest(parts, {})!
  expect(suggest(parts, {}, contacts)?.links).toMatchObject({
    Part_8: 'Head',
    Part_9: 'Head',
    Part_10: 'Body',
    Part_11: 'Body'
  })
  expect(bind(saved, parts).links.Part_8).toBe('Body')
  // A scarf or a sword on the back touches the head and the torso, or something else that does.
  for (const other of ['Part_2', 'Part_3', 'Part_10']) {
    contacts.set('Part_8', ['Part_1', other]).set('Part_10', ['Part_1', 'Part_2'])
    expect(suggest(parts, {}, contacts)?.links).toMatchObject({ Part_8: 'Body', Part_9: 'Body', Part_10: 'Body' })
  }
})

test('한 손에만 닿은 편지는 처음에만 그 손에 붙이고, 우비에 닿은 가방은 선택만 제안한다', () => {
  const parts = mannequin()
  function add(name: string, x: number, parent = 0) {
    const id = parts.length + 1
    const shape = { ...parts[0].shape, id, parent, name, group: name }
    shape.at = [x, 1, 0]
    parts.push({ ...parts[0], shape, key: 'Part_' + id, name })
  }
  add('왼손', -1)
  add('오른손', 1)
  add('편지', -1.1)
  add('봉인', -1.2, 10)
  add('우편가방', 1)
  add('가방끈', 0.5, 12)
  add('우비 주머니', -0.8, 2)
  add('카드', 1, 9)
  const contacts = new Map([
    ['Part_10', ['Part_8', 'Part_11']],
    ['Part_11', ['Part_10']],
    ['Part_12', ['Part_9']],
    ['Part_13', ['Part_2']],
    ['Part_14', ['Part_8']]
  ])
  const saved = suggest(parts, {})!
  expect(suggest(parts, {}, contacts)?.links).toMatchObject({
    Part_10: 'ElbowL', Part_11: 'ElbowL', Part_12: 'Body', Part_13: 'Body', Part_14: 'Hem', Part_15: 'ElbowR'
  })
  const ends = parts.map(p => ({ key: p.key, point: new Vector3(...p.shape.at) }))
  expect(suggest(parts, {}, contacts, ends)?.handTips).toBeUndefined()
  // The lowest piece of a hanging prop is not the hand, even if its handle is level with the glove.
  ends[10].point.y -= 0.5
  ends.sort((a, b) => a.point.y - b.point.y)
  const manual = linkParts(saved, ['Part_10', 'Part_11'], 'ElbowL', ends)
  expect(suggest(parts, {}, contacts, ends)).toEqual(manual)
  expect(manual.handTips).toEqual({ ElbowL: 'Part_8' })
  expect(jointTip(manual, ends, 'ElbowL')).toEqual(jointTip(saved, ends, 'ElbowL'))
  expect(jointTip({ ...saved, links: manual.links }, ends, 'ElbowL')).toEqual(ends[0].point)
  expect(linkParts(manual, ['Part_10', 'Part_11'], 'Body', ends)).toEqual(saved)
  // Linking the hand elsewhere and back, or moving the prop over from the other hand, keeps the hand as the tip.
  const away = linkParts(manual, ['Part_8'], 'Body', ends)
  expect(linkParts(away, ['Part_8'], 'ElbowL', ends)).toEqual(manual)
  const other = linkParts(saved, ['Part_10', 'Part_11'], 'ElbowR', ends)
  expect(linkParts(other, ['Part_10', 'Part_11'], 'ElbowL', ends)).toEqual(manual)
  // A remade hand has a new key. The prop must not take over as the tip.
  const remade = parts.map((p) => (p.key === 'Part_8' ? { ...p, key: 'Part_90' } : p))
  const links = { ...manual.links, Part_90: 'ElbowL' as const }
  expect(renewTips({ ...manual, links }, remade, {}).handTips).toEqual({ ElbowL: 'Part_90' })
  expect(renewTips(manual, parts, {})).toEqual(manual)
  expect(renewTips(saved, parts, {})).toEqual(saved)
  expect(handOptions(saved, parts, {}, contacts)).toMatchObject([
    { keys: ['Part_10', 'Part_11'], hand: 'ElbowL', isolated: true },
    { keys: ['Part_12', 'Part_13'], hand: 'ElbowR', isolated: false }
  ])
  expect(bind(saved, parts).links.Part_10).toBe('Body')
  contacts.set('Part_11', ['Part_9'])
  expect(suggest(parts, {}, contacts)?.links.Part_10).toBe('Body')
  contacts.set('Part_11', [])
  // Worn items and a box reaching for the other hand are only offered.
  for (const [name, width] of [['허리 주머니', 0.2], ['상자', 2.4]] as const) {
    const shape = { ...parts[9].shape, group: name, size: [width, 1, 1] as [number, number, number] }
    const next = parts.with(9, { ...parts[9], name, shape })
    expect(suggest(next, {}, contacts)?.links.Part_10).toBe('Body')
    expect(handOptions(saved, next, {}, contacts)[0]).toMatchObject({ hand: 'ElbowL', isolated: false })
  }
  parts[9].shape.at = [-0.2, 1, 0]
  expect(suggest(parts, {}, contacts)?.links.Part_10).toBe('Body')
  expect(handOptions({ ...saved, quadruped: true }, parts, {}, contacts)).toEqual([])
})

test('딛는 동안 양발은 눈금과 같은 속도로 움직이고 첫 자세로 돌아온다', () => {
  const w = proposal()
  for (let i = 0; i < frames; i++) {
    const tracks = sample(w, i / frames)
    const point = new Vector3().applyMatrix4(tracks[i < frames / 2 ? 'KneeL' : 'KneeR'].matrix)
    expect(point.y).toBeCloseTo(0, 8)
    expect(point.z).toBeCloseTo(stepSize(w) * (0.5 - ((i % (frames / 2)) * 2) / frames), 8)
  }
  expect(sample(w, 1)).toEqual(sample(w, 0))
  const still = sample({ ...w, follow: 0, sway: 0, rise: 0 }, 0.25)
  for (const joint of [still.Body, still.Head, still.Tail])
    expect(joint.matrix.elements).toEqual(still.Body.matrix.elements)
})

test('새 우비 걷기만 팔을 벌리고, 팔 흔들기를 끄면 원래대로 내린다', () => {
  const w = proposal()
  w.rest.ArmL[0] = -0.5
  w.rest.ArmR[0] = 0.5
  expect(proposal('몸통').armSpread).toBe(0)
  for (const arm of ['ArmL', 'ArmR'] as const) {
    const end = new Vector3(...w.rest[arm])
    end.y -= 0.5
    const reach = (settings: typeof w) => Math.abs(end.clone().applyMatrix4(sample(settings, 0)[arm].matrix).x)
    expect(reach(w)).toBeGreaterThan(0.64)
    expect(reach({ ...w, armSpread: undefined })).toBeCloseTo(0.5)
    expect(reach({ ...w, swing: 0 })).toBeCloseTo(0.5)
  }
})

test('옷이 없으면 옷자락을 연결하지 않고, 우비가 있으면 첫 컷과 끝 컷의 장화 뚫림을 짚는다', () => {
  expect(Object.values(proposal('몸통').links)).not.toContain('Hem')
  const w = proposal()
  w.rise = w.sway = 0
  w.stride = 0.3
  const coat = new Mesh(new BoxGeometry(1, 1, 0.6))
  coat.name = 'Part_2'
  coat.position.y = 1
  const boot = new Mesh(new BoxGeometry(0.1, 0.7, 0.1))
  boot.name = 'Part_5'
  boot.position.y = 0.35
  for (const m of [coat, boot]) m.updateMatrixWorld()
  const r = rig([coat, boot])
  const issues = r.check({ ...w, flare: 0 }).filter((i) => i.key === 'Part_5')
  expect(issues.map((i) => i.frame)).toEqual(expect.arrayContaining([0, 23]))
  expect(r.check({ ...w, flare: 0.6 }).filter((i) => i.key === 'Part_5')).toEqual([])
})

test('팔을 옮기면 어깨와 팔꿈치가 따라오고 손으로 맞춘 간격은 남는다', () => {
  const parts = mannequin()
  const w = proposal()
  w.rest.ElbowL[2] = 0.1
  const moved = reposition(w, { parts, draft: { edits: {} } }, parts, {
    Part_3: { pose: { at: [0, 1, 0.5], size: [1, 1, 1], turn: [0, 0, 0] } }
  })
  expect(moved.ArmL[2]).toBeCloseTo(0.5)
  expect(moved.ElbowL[2]).toBeCloseTo(0.6)
  expect(moved.ElbowR).toEqual(w.rest.ElbowR)
})

test('양발의 바닥 아래와 뜬 컷을 구별한다', () => {
  const w = proposal()
  const feet = ['Part_5', 'Part_6'].map((name, i) => {
    const m = new Mesh(new BoxGeometry(0.1, 0.1, 0.1))
    m.name = name
    m.position.y = i ? 0.1 : 0
    m.updateMatrixWorld()
    return m
  })
  const issues = rig(feet).check(w)
  expect(issues.some((i) => i.text === '왼발 바닥 아래' && i.frame === 1)).toBeTruthy()
  expect(issues.some((i) => i.text === '오른발 뜸' && i.frame === 14)).toBeTruthy()
  expect(issues.some((i) => i.text === '오른발 뜸' && i.frame === 5)).toBeFalsy()
})

test('고친 부위의 새 자식은 부모를 따르고 판별 관절과 동작을 다시 연다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'walk-'))
  let lib = new Library(dir, true)
  try {
    const { first, next } = created()
    const { id } = lib.create(first)
    const w = proposal()
    w.links = { Part_1: 'Head', Part_2: 'ArmL', Part_3: 'Tail' }
    lib.change({ op: 'walk', id, walk: w })
    lib.change({ op: 'version', id })
    lib.propose(id, 1, next)
    expect(lib.resolve(id, true).draft.walk?.links).toEqual({ Part_1: 'Head', Part_3: 'Tail', Part_4: 'Head' })
    expect(lib.change({ op: 'undo', id }).walk).toEqual(w)
    lib.change({ op: 'redo', id })
    lib.close()
    lib = new Library(dir, false)
    expect(lib.load(id).draft.walk?.links.Part_4).toBe('Head')
    expect(lib.change({ op: 'restore', id, version: 1 }).walk).toEqual(w)
    const out = join(dir, 'walk.glb')
    lib.save(id, out)
    const { json } = readGlb(readFileSync(out))
    expect(json.animations).toMatchObject([{ name: 'Walk-loop' }])
    expect(json.skins).toHaveLength(1)
    const original = readFileSync(out)
    const jump = setKey(newClip('폴짝'), { ...standingKey(12), move: { Body: [0, 0.5, 0] } })
    lib.change({ op: 'clips', id, clips: [newClip('손 흔들기'), jump] })
    lib.save(id, out)
    const unscaled = readFileSync(out)
    const { json: animated, bin } = readGlb(unscaled)
    expect(animated.animations).toMatchObject([{ name: 'Walk-loop' }, { name: '손 흔들기' }, { name: '폴짝' }])
    const [, , action] = animated.animations as {
      samplers: { input: number; output: number; interpolation: string }[]
    }[]
    const accessors = animated.accessors as { count: number; bufferView: number }[]
    const views = animated.bufferViews as { byteOffset: number }[]
    const { input, output, interpolation } = action.samplers[0]
    expect(interpolation).toBe('STEP')
    expect(accessors[input].count).toBe(25)
    expect(bin.readFloatLE(views[accessors[input].bufferView].byteOffset + 24 * 4)).toBeCloseTo(1.28)
    const base = views[accessors[output].bufferView].byteOffset + 4
    expect(bin.readFloatLE(base + 12 * 12) - bin.readFloatLE(base)).toBeCloseTo(0.5)
    // Godot imports Walk-loop as Walk.
    lib.change({ op: 'clips', id, clips: [newClip('walk'), newClip('Walk 2')] })
    lib.save(id, out)
    const { json: named } = readGlb(readFileSync(out))
    expect(named.animations).toMatchObject([{ name: 'Walk-loop' }, { name: 'walk 3' }, { name: 'Walk 2' }])
    lib.change({ op: 'undo', id })
    lib.change({ op: 'undo', id })
    lib.save(id, out)
    expect(readFileSync(out).equals(original)).toBe(true)
    const saveJump = (stretch: number) => {
      const scaled = setKey(jump, { ...jump.keys[1], stretch })
      lib.change({ op: 'clips', id, clips: [newClip('손 흔들기'), scaled] })
      lib.save(id, out)
      return readFileSync(out)
    }
    expect(saveJump(1).equals(unscaled)).toBe(true)
    const compressed = readGlb(saveJump(0.8))
    const shape = (compressed.json.nodes as { name: string }[]).findIndex((n) => n.name === 'BodyShape')
    expect(shape).toBeGreaterThan(0)
    const actions = compressed.json.animations as {
      channels: { sampler: number; target: { node: number; path: string } }[]
      samplers: { output: number }[]
    }[]
    for (const [i, a] of actions.entries()) {
      const channel = a.channels.find(({ target }) => target.node === shape && target.path === 'scale')!
      const output = a.samplers[channel.sampler].output
      const { bufferView, count } = (compressed.json.accessors as typeof accessors)[output]
      const offset = (compressed.json.bufferViews as typeof views)[bufferView].byteOffset
      const value = (frame: number) => compressed.bin.readFloatLE(offset + frame * 12 + 4)
      if (i === 2) expect(value(12)).toBeCloseTo(0.8)
      else for (let frame = 0; frame < count; frame++) expect(value(frame)).toBe(1)
    }
    expect(lib.change({ op: 'restore', id, version: 0 }).walk).toBeUndefined()
  } finally {
    lib.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test.each([2, 3, 4, 5, 6, 7, 8, 9, 10, 11])(
  '형식 %i 보관함은 읽을 때 그대로 두고 첫 수정 때 12로 올려 관절과 걷기를 따로 저장한다',
  (version) => {
    const dir = mkdtempSync(join(tmpdir(), 'upgrade-'))
    const file = join(dir, 'aixel-3d.sqlite')
    try {
      const first = new Library(dir, true)
      const { id } = first.create(created().first)
      first.change({ op: 'version', id })
      first.close()
      const old = new DatabaseSync(file)
      old.exec('PRAGMA user_version=' + version)
      old.close()
      const bytes = readFileSync(file)
      const browse = new Library(dir, false)
      browse.load(id)
      browse.games(id)
      browse.games(0)
      browse.close()
      expect(readFileSync(file).equals(bytes)).toBe(true)
      const next = new Library(dir, false)
      expect(next.load(id).draft.versions).toBe(1)
      next.change({ op: 'walk', id, walk: proposal() })
      next.change({ op: 'version', id })
      next.close()
      const db = new DatabaseSync(file)
      expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(12)
      const h = JSON.parse(String(db.prepare('SELECT history FROM models').get()?.history))
      const step = h.versions[1]
      expect(step.rig).toMatchObject({ rest: proposal().rest, links: { Part_1: 'Head' } })
      expect(step.motions.walk.stride).toBe(proposal().stride)
      expect(step.motions.walk.rest).toBeUndefined()
      expect(step.walk).toBeUndefined()
      db.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
)

test('한쪽 발에 연결한 부위가 없으면 검사를 통과하지 않는다', () => {
  const w = proposal()
  const boot = new Mesh(new BoxGeometry(0.1, 0.1, 0.1))
  boot.name = 'Part_5'
  boot.position.y = 0.05
  boot.updateMatrixWorld()
  const missing = rig([boot])
    .check(w)
    .filter((i) => i.text.includes('연결한 부위 없음'))
  expect(missing.map((i) => i.text)).toEqual(['오른발에 연결한 부위 없음'])
})

test('앞발 묶음이 장화보다 먼저 나와도 앞발은 팔꿈치에, 장화는 무릎에 연결한다', () => {
  const parts = mannequin()
  const paws = ['왼쪽 앞발', '오른쪽 앞발'].map((name, i) => ({
    ...parts[0],
    key: 'Part_' + (8 + i),
    name,
    shape: { ...parts[0].shape, id: 8 + i, name, group: name }
  }))
  const links = suggest([...paws, ...parts], {})!.links
  expect(links).toMatchObject({ Part_8: 'ElbowL', Part_9: 'ElbowR', Part_5: 'KneeL', Part_6: 'KneeR' })
})

test('새 걸음은 검사에 통과한 가장 넓은 보폭과 그때 가장 작은 옷자락을 쓴다', () => {
  const w = proposal()
  const blocked = [{ frame: 23, at: new Vector3(), text: '옷 뚫림' }]
  const chosen = firstWalk(w, (c) => (c.stride > 1.08 || c.flare < 0.42 ? blocked : []))
  expect(chosen).toEqual({ ...w, stride: 1.08, flare: 0.42 })
  expect(firstWalk(w, () => blocked)).toBe(w)
  expect(w).toEqual(proposal())
  const plain = proposal('몸통')
  expect(firstWalk(plain, () => [])).toEqual({ ...plain, stride: 1.16 })
})

test('걸음을 고를 때는 문제가 나온 컷에서 멈추고, 통과 여부는 전체 검사와 같다', () => {
  const w = proposal()
  const boots = ['Part_5', 'Part_6'].map((name, i) => {
    const mesh = new Mesh(new BoxGeometry(0.2, 0.2, 0.3))
    mesh.name = name
    mesh.position.set(i ? 0.2 : -0.2, 0.4, 0)
    mesh.updateMatrixWorld()
    return mesh
  })
  const { check } = rig(boots)
  const all = check(w)
  expect(all.some((i) => i.frame > 0)).toBe(true)
  expect(check(w, 'stride')).toEqual(all.filter((i) => i.frame === 0))
})

test('감은 눈은 곡선으로 남고 눈에 딸린 반짝임은 눈을 뜰 때 돌아온다', () => {
  const parts = mannequin()
    .slice(0, 4)
    .map((p, i) => ({ ...p, shape: { ...p.shape, parent: i, eye: i === 1 } }))
  const meshes = parts.map((p) => {
    const mesh = new Mesh(new BoxGeometry(1, 1, 1, 2))
    mesh.name = p.key
    return mesh
  })
  const { blink } = standing(meshes, parts, proposal())
  const eye = meshes[1].geometry
  const open = eye.getAttribute('position')
  blink(true)
  expect(meshes.map((m) => m.visible)).toEqual([true, true, false, false])
  const closed = eye.getAttribute('position')
  const vertices = Array.from({ length: closed.count }, (_, i) => new Vector3().fromBufferAttribute(closed, i))
  const top = (x: number) => Math.max(...vertices.filter((v) => v.x === x).map((v) => v.y))
  expect(top(0)).toBeGreaterThan(top(-0.5))
  expect(top(0)).toBeGreaterThan(top(0.5))
  blink(false)
  expect(meshes.every((m) => m.visible)).toBe(true)
  expect(eye.getAttribute('position')).toBe(open)
})

test('대기 컷 수를 바꿔도 한 숨은 3초, 눈을 감는 시간은 0.1초다', () => {
  for (const n of [6, 8, 12, 24]) {
    expect(idleTimes(n).at(-1)).toBe(100)
    expect(idleTimes(n).reduce((a, b) => a + b)).toBe(3000)
  }
})

test('네 발이 뒷발부터 여섯 컷마다 닿고 딛는 동안 같은 속도로 움직인다', () => {
  const parts = mannequin('몸통')
  for (const [i, name] of ['왼앞다리', '오른앞다리', '왼뒷다리', '오른뒷다리'].entries()) {
    const root = parts[i + 2]
    root.shape.group = name
    parts.push({
      ...root,
      key: 'Part_' + (8 + i),
      name: '발',
      shape: { ...root.shape, id: 8 + i, parent: root.shape.id }
    })
  }
  const w = suggest(parts, {})!
  expect(w.quadruped).toBe(true)
  expect(w.links.Part_8).toBe('ElbowL')
  expect(w.links.Part_11).toBe('KneeR')
  expect(sample(w, 1)).toEqual(sample(w, 0))
  for (const [i, { lower }] of paws.entries()) {
    const shift = (frame: number) => new Vector3().applyMatrix4(sample(w, (frame + 6 * i) / frames)[lower].matrix)
    for (let f = 0; f <= 15; f++) {
      const point = shift(f)
      expect(point.x).toBeCloseTo(0, 8)
      expect(point.y).toBeCloseTo(0, 8)
      expect(point.z).toBeCloseTo((stepSize(w) * (15 - 2 * f)) / frames, 8)
    }
    expect(shift(19).y).toBeGreaterThan(0)
  }
  expect(
    suggest(
      parts.filter((p) => p.key !== 'Part_6'),
      {}
    )
  ).toBeUndefined()
})

test('네발은 서 있을 때 네 발바닥의 가운데를 모든 방향의 바닥 기준으로 쓴다', () => {
  const w = proposal('몸통')
  const meshes = paws.map(({ lower }, i) => {
    const foot = new Mesh(new BoxGeometry(0.2, 0.1, 0.3))
    foot.name = 'Part_' + i
    w.links[foot.name] = lower
    foot.position.set(i < 2 ? -0.4 : 0.6, 0.05, i % 2 ? 0.322 : -0.644)
    foot.updateMatrixWorld()
    return foot
  })
  const r = rig(meshes)
  expect(r.ground(w)).toEqual(new Vector3())
  w.quadruped = true
  const at = r.ground(w)
  expect(at.x).toBeCloseTo(0.1)
  expect(at.z).toBeCloseTo(-0.161)
  r.pose(w, 0.4)
  expect(r.ground(w)).toEqual(at)
})

test('두 발로 선 동물의 앞발은 손으로 두고, 새로 만든 네발 다리의 발은 발목을 따른다', () => {
  const [first] = mannequin()
  const part = (id: number, name: string, parent = 0) => ({
    ...first,
    key: 'Part_' + id,
    name,
    shape: { ...first.shape, id, name, parent, group: parent ? undefined : name }
  })
  const torso = [part(1, '머리'), part(2, '몸통')]
  const upright = ['왼팔', '오른팔', '왼앞발', '오른앞발', '왼뒷발', '오른뒷발'].map((n, i) => part(3 + i, n))
  const biped = suggest([...torso, ...upright], {})!
  expect(biped.quadruped).toBeUndefined()
  expect(biped.links).toMatchObject({ Part_3: 'ArmL', Part_5: 'ElbowL', Part_7: 'KneeL' })
  const legs = ['왼앞다리', '오른앞다리', '왼뒷다리', '오른뒷다리'].map((n, i) => part(3 + i, n))
  const four = suggest([...torso, ...legs, part(7, '발톱', 3), ...[3, 4, 5, 6].map((p) => part(p + 5, '발', p))], {})!
  expect(four.links).toMatchObject({ Part_7: 'ArmL', Part_8: 'ElbowL', Part_10: 'KneeL' })
  expect(suggest([...torso, ...legs, part(30, '왼가운뎃다리'), part(31, '오른가운뎃다리')], {})).toBeUndefined()
  expect(bind(four, [...torso, ...legs, part(20, '발', 3), part(21, '발', 5)]).links).toMatchObject({
    Part_20: 'ElbowL',
    Part_21: 'KneeL'
  })
})

test('다리 없는 몸만 통째로 뛰며 착지·도약 때 부피와 한 번에 이동하는 거리를 지킨다', () => {
  expect(suggestHop(mannequin(), {})).toBeUndefined()
  expect(suggestHop(mannequin().slice(0, 5), {})).toBeUndefined()
  const w = suggestHop(mannequin().slice(0, 2), {})!
  expect(Object.values(w.links)).toEqual(['Body', 'Body'])
  const start = sample(w, 0).Body
  expect(sample(w, 1).Body).toEqual(start)
  expect(start.position.y).toBe(0)
  expect(start.scale.y).toBeCloseTo(0.84)
  expect(sample(w, 1 / 6).Body.scale.y).toBeGreaterThan(1)
  const adjusted = { ...w, hop: { ...w.hop!, height: 0.4, squash: 0 } }
  expect(sample(adjusted, 0).Body.scale.y).toBe(1)
  expect(sample(adjusted, 0.5).Body.position.y).toBeCloseTo(0.4 * w.hop!.size)
  expect(stepSize(adjusted)).toBe(stepSize(w))
  for (let i = 0; i < frames; i++) expect(sample(w, i / frames).Body.matrix.determinant()).toBeCloseTo(1)
})

test('누운 부위는 돌린 뒤의 높이로 몸 높이를 잰다', () => {
  const [part] = mannequin()
  const shape = { ...part.shape!, at: [0, 0.5, 0], size: [1, 4, 1], turn: [0, 0, 90] } as typeof part.shape
  expect(suggestHop([{ ...part, name: '몸통', shape }], {})!.hop!.size).toBeCloseTo(1)
})

test('GLB의 앞도 게임 그림처럼 고른 앞 방향을 따른다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'front-'))
  const lib = new Library(dir, true)
  try {
    const { id, parts, draft } = lib.create(created().first)
    const w = suggestHop(parts, draft.edits)!
    const centre = (front: number) => {
      lib.change({ op: 'walk', id, walk: { ...w, hop: { ...w.hop!, front } } })
      const file = join(dir, front + '.glb')
      lib.save(id, file)
      const { json } = readGlb(readFileSync(file))
      return (json.accessors as { min?: number[]; max?: number[]; type: string }[])
        .filter((a) => a.type === 'VEC3' && a.min)
        .map((a) => new Vector3().fromArray(a.min!).add(new Vector3().fromArray(a.max!)).divideScalar(2))
    }
    const plain = centre(0)
    expect(plain.some((p) => Math.abs(p.x) + Math.abs(p.z) > 0.01)).toBe(true)
    // The side picked as front, +X at 90 degrees, ends up at +Z.
    for (const [i, p] of centre(1).entries()) {
      expect(p.z).toBeCloseTo(plain[i].x)
      expect(p.x).toBeCloseTo(-plain[i].z)
    }
  } finally {
    lib.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('손끝이 바뀌는 붙이기만 형식 15를 쓰고, 되돌리기와 판마다 손끝을 복원한다', () => {
  const root = mkdtempSync(join(tmpdir(), 'tips-'))
  let lib = new Library(root, true)
  lib['db'].exec('PRAGMA user_version=12')
  const version = () => lib['db'].prepare('PRAGMA user_version').get()?.user_version
  try {
    const { id } = lib.create(created().first)
    const walk = proposal()
    walk.links = { Part_1: 'ElbowR', Part_2: 'Body', Part_3: 'Body' }
    const ends = [3, 1, 2].map(i => ({ key: 'Part_' + i, point: new Vector3(0, i === 3 ? -1 : i, 0) }))
    const letter = linkParts(walk, ['Part_2'], 'ElbowR', ends)
    lib.change({ op: 'walk', id, walk: letter })
    lib.change({ op: 'version', id })
    expect(version()).toBe(12)
    const lamp = linkParts(letter, ['Part_3'], 'ElbowR', ends)
    expect(lib.needsHandFormat(lamp)).toBe(true)
    lib.change({ op: 'walk', id, walk: lamp })
    expect(version()).toBe(15)
    expect(lib.change({ op: 'undo', id }).walk).toEqual(letter)
    expect(version()).toBe(15)
    lib.close()
    lib = new Library(root, false)
    lib.load(id)
    expect(lib.change({ op: 'redo', id }).walk).toEqual(lamp)
    expect(lib.needsHandFormat(lamp)).toBe(false)
    expect(lib.change({ op: 'restore', id, version: 1 }).walk).toEqual(letter)
    expect(lib.change({ op: 'undo', id }).walk).toEqual(lamp)
  } finally {
    lib.close()
    rmSync(root, { recursive: true, force: true })
  }
})

test('새 보관함은 랜턴을 든 모델의 첫 걷기를 형식 확인 없이 저장한다', () => {
  const root = mkdtempSync(join(tmpdir(), 'lamp-'))
  let lib = new Library(root, true)
  try {
    expect(lib['db'].prepare('PRAGMA user_version').get()?.user_version).toBe(17)
    const { id } = lib.create(created().first)
    const walk = proposal()
    walk.links = { Part_1: 'ElbowR', Part_2: 'Body', Part_3: 'Body' }
    const ends = [3, 1, 2].map(i => ({ key: 'Part_' + i, point: new Vector3(0, i === 3 ? -1 : i, 0) }))
    const lamp = linkParts(walk, ['Part_3'], 'ElbowR', ends)
    expect(lamp.handTips).toEqual({ ElbowR: 'Part_1' })
    expect(lib.needsHandFormat(lamp)).toBe(false)
    expect(lib.change({ op: 'walk', id, walk: lamp }).walk).toEqual(lamp)
    lib.close()
    lib = new Library(root, false)
    lib.load(id)
    expect(lib.model?.draft.walk).toEqual(lamp)
    const corrected = { ...lamp, hemFollow: 1 }
    expect(lib.needsCoatFormat(lamp)).toBe(false)
    expect(lib.needsCoatFormat(corrected)).toBe(false)
    expect(lib.change({ op: 'walk', id, walk: corrected }).walk).toEqual(corrected)
    expect(lib['db'].prepare('PRAGMA user_version').get()?.user_version).toBe(17)
    const file = join(root, 'coat.glb')
    lib.save(id, file)
    const nodes = readGlb(readFileSync(file)).json.nodes as { name: string; children?: number[] }[]
    for (const joint of ['Body', 'Hem']) {
      const links = nodes.find(n => n.name === joint)?.children?.map(i => nodes[i].name)
      expect(links).toEqual(expect.arrayContaining([joint + 'ClothL', joint + 'ClothR']))
    }
    expect(lib.change({ op: 'undo', id }).walk).toEqual(lamp)
  } finally {
    lib.close()
    rmSync(root, { recursive: true, force: true })
  }
})


test('옷과 가방끈은 밑단에서 함께 벌어지고 보정을 끄면 원래 꼭짓점으로 돌아온다', () => {
  const w = proposal()
  w.links = { coat: 'Hem', belt: 'Body' }
  w.rest.Hem = [0, 0, 0]
  w.rest.Body = [0, 1, 0]
  const pieces = ['coat', 'belt'].map((name) => {
    const m = new Mesh(new BoxGeometry(1, 1, 1))
    m.name = name
    m.position.y = 0.5
    m.updateMatrixWorld()
    return m
  })
  const r = rig(pieces)
  const points = () => pieces.map((m) => Array.from(m.geometry.attributes.position.array))
  const original = points()
  r.dress(w, 1, new Matrix4(), new Matrix4().makeTranslation(0, 0, 0.2), new Matrix4())
  const [coat, belt] = points()
  expect(coat).toEqual(belt)
  expect(Math.max(...coat.filter((_, i) => i % 3 === 0))).toBeGreaterThan(0.5)
  for (let i = 0; i < coat.length; i += 3)
    if (coat[i + 1] === 1) expect(coat.slice(i, i + 3)).toEqual(original[0].slice(i, i + 3))
  r.pose(w)
  expect(points()).toEqual(original)
})

test('처음부터 옷 밖에 있는 장화도 검사하고 최대 벌림으로도 보이면 경고한다', () => {
  const w = proposal()
  w.links = { coat: 'Hem', boot: 'KneeL' }
  w.rest.Hem = [0, 0, 0]
  w.rest.Body = [0, 1, 0]
  const coat = new Mesh(new BoxGeometry(1, 1, 1))
  coat.name = 'coat'
  coat.position.y = 0.5
  const boot = new Mesh(new BoxGeometry(0.1, 0.2, 0.2))
  boot.name = 'boot'
  boot.position.set(0.565, 0, 0)
  for (const m of [coat, boot]) m.updateMatrixWorld()
  const r = rig([coat, boot])
  const still = () => Object.fromEntries(Object.keys(w.rest).map((j) => [j, new Matrix4()])) as Record<keyof typeof w.rest, Matrix4>
  for (const amount of [undefined, 1]) {
    const hits = r.check(w, false, still, false, amount).filter((issue) => issue.text === '옷 뚫림')
    expect(hits).toHaveLength(frames)
  }
})
