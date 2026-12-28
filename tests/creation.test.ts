import { bodyInstruction, bodyKind } from '../src/shared/modelRequest'
import { expect, test } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Library } from '../src/core/library'
import { compare, type Generated } from '../src/core/compare'
import { prompt } from '../src/core/design'
import { readGlb } from '../src/core/glb'
import { created } from './created'
import { together } from '../src/renderer/selection'

test('여러 부위를 마지막 부위 기준으로 돌리고 늘린 뒤 한 번에 되돌린다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'selection-'))
  const lib = new Library(dir, true)
  try {
    const model = lib.create(created().first)
    const { id } = model
    const values = together(model, 'Part_1', ['Part_2'], {
      pose: { at: [1, 1, 0], size: [1, 1, 2], turn: [0, 90, 0] }
    })
    const draft = lib.change({ op: 'editMany', id, values })
    const eye = draft.edits.Part_2.pose!
    expect(eye.at[0]).toBeCloseTo(2)
    expect(eye.at[1]).toBeCloseTo(1)
    expect(eye.at[2]).toBeCloseTo(0)
    expect(eye.size).toEqual([0.1, 0.1, 0.2])
    expect(eye.turn[1]).toBeCloseTo(90)
    expect(lib.change({ op: 'undo', id }).edits).toEqual({})
    const color = together(model, 'Part_2', ['Part_3'], { color: '#123456' })
    expect(() => lib.change({ op: 'editMany', id, values: { ...color, Part_999: {} } })).toThrow('부위')
    expect(lib.load(id).draft.edits).toEqual({})
    expect(lib.change({ op: 'editMany', id, values: color }).edits).toEqual(color)
  } finally {
    lib.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('기준과 다르게 돌아간 부위도 기준이 늘어난 방향으로 늘린다', () => {
  const model = structuredClone({ parts: [], draft: { edits: {} } }) as unknown as Parameters<typeof together>[0]
  model.draft.edits = {
    Part_1: { pose: { at: [0, 0, 0], size: [1, 1, 1], turn: [0, 0, 0] } },
    Part_2: { pose: { at: [1, 0, 0], size: [1, 1, 1], turn: [0, 0, 90] } }
  }
  const { size } = together(model, 'Part_1', ['Part_2'], {
    pose: { at: [0, 0, 0], size: [2, 1, 1], turn: [0, 0, 0] }
  }).Part_2.pose!
  expect(size.map((n) => +n.toFixed(6))).toEqual([1, 2, 1])
})

test('잠근 부위가 바뀌는 판 불러오기는 막고 되돌리기는 그대로 한다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'locked-'))
  const lib = new Library(dir, true)
  try {
    const { first } = created()
    const { id } = lib.create(first)
    lib.change({ op: 'edit', id, key: 'Part_1', value: { color: '#123456' } })
    const locked = ['Part_1']
    expect(() => lib.change({ op: 'restore', id, version: 0, locked })).toThrow('잠근 부위')
    expect(lib.load(id).draft.edits.Part_1.color).toBe('#123456')
    expect(lib.change({ op: 'undo', id }).edits).toEqual({})
  } finally {
    lib.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('보관함 그림은 다른 모델을 열거나 제안을 적용하지 않고 현재 작업본을 따라간다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gallery-'))
  const lib = new Library(dir, true)
  try {
    const { first, next } = created()
    const { id } = lib.create(first)
    const key = () => lib.list().assets.find((a) => a.id === id)?.thumbnailKey
    const original = key()
    lib.change({ op: 'edit', id, key: 'Part_1', value: { color: '#ff0000' } })
    expect(key()).not.toBe(original)
    lib.change({ op: 'undo', id })
    expect(key()).toBe(original)
    lib.propose(id, 1, next)
    const other = lib.create(first)
    expect(lib.thumbnail(id).proposal).toBeUndefined()
    expect(lib.model?.id).toBe(other.id)
    expect(lib.load(id).proposal).toBeDefined()
  } finally {
    lib.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('부위의 순서와 구성이 바뀌어도 다른 부위의 이름·재질·위치와 판별 모양이 남는다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'shape-'))
  let lib = new Library(dir, true)
  try {
    const { first, next } = created()
    const { id } = lib.create(first)
    const pose = { ...first.design.parts[2], at: [0.12, 0.25, 0] as [number, number, number] }
    const value = { label: '이름표', color: '#81a334', pose: { at: pose.at, size: pose.size, turn: pose.turn } }
    lib.change({ op: 'edit', id, key: 'Part_3', value })
    lib.change({ op: 'edit', id, key: 'Part_1', value: { label: '새 얼굴' } })
    lib.change({ op: 'edit', id, key: 'Part_2', value: { label: '눈동자', color: '#556644' } })
    const target = lib.target(id, 'Part_1')
    expect(target.context?.find((p) => p.id === 3)?.at).toEqual(pose.at)
    expect(prompt(next.request, target)).not.toContain('이름표')
    expect(prompt(next.request, target, true, 'prop')).toBe(prompt(next.request, target))
    const original = lib.change({ op: 'version', id })
    lib.propose(id, 1, next)
    expect(lib.resolve(id, false).draft).toEqual(original)
    lib.propose(id, 1, next)
    lib.close()
    lib = new Library(dir, false)
    const before = lib.load(id)
    const proposal = before.proposal!
    expect(proposal.untouched).toBe(1)
    expect(proposal.model.parts.map((p) => p.key)).toEqual(['Part_3', 'Part_1', 'Part_4'])
    const after = structuredClone(proposal.model)
    after.draft.edits.Part_3.color = '#abcdef'
    expect(() => compare(before, after, 1)).toThrow(/받침/)
    expect(() => lib.change({ op: 'undo', id })).toThrow(/적용/)
    const applied = lib.resolve(id, true).draft
    expect(applied.edits).toEqual({ Part_3: value, Part_1: { label: '새 얼굴' } })
    expect(applied.build).not.toBe(original.build)
    expect(lib.change({ op: 'undo', id }).edits).toEqual(original.edits)
    expect(lib.change({ op: 'redo', id }).build).toBe(applied.build)
    lib.change({ op: 'version', id })
    for (const [version, expected] of [
      [1, original],
      [2, applied]
    ] as const) {
      const restored = lib.change({ op: 'restore', id, version })
      expect(restored.build).toBe(expected.build)
      expect(restored.edits).toEqual(expected.edits)
    }
    expect(lib.change({ op: 'restore', id, version: 0 }).edits).toEqual({})
    expect(lib.model?.creation?.original).toBe(true)
  } finally {
    lib.close()
    rmSync(dir, { recursive: true })
  }
})

test('몸 선택은 새 모델 요청에 보이는 문장만 더하고, 다른 몸을 적은 글은 그대로 둔다', () => {
  const request = '뱀을 만들어 줘.'
  for (const smooth of [true, false]) {
    const original = prompt(request, undefined, smooth)
    expect(original.endsWith(JSON.stringify(request))).toBe(true)
    for (const kind of bodyKind.options) {
      expect(original).not.toContain(bodyInstruction[kind])
      const added = prompt(request, undefined, smooth, kind)
      expect(added).toContain(bodyInstruction[kind])
      expect(added.replace(bodyInstruction[kind] + '\n', '')).toBe(original)
    }
  }
})

test('전체 표면을 바꾸면 저장한 GLB의 법선만 달라지고 원본으로 돌아갈 수 있다', () => {
  expect(prompt('모형')).not.toContain('로우폴리')
  expect(prompt('모형', undefined, false)).toContain('로우폴리')
  const dir = mkdtempSync(join(tmpdir(), 'surface-'))
  const lib = new Library(dir, true)
  try {
    const { first } = created()
    const { id } = lib.create(first)
    function save(smooth: boolean) {
      lib.change({ op: 'shade', id, smooth })
      const file = join(dir, 'model.glb')
      lib.save(id, file)
      return readGlb(readFileSync(file))
    }
    const flat = save(false),
      smooth = save(true)
    expect(flat.json).toEqual(smooth.json)
    expect(flat.bin.equals(smooth.bin)).toBe(false)
    const { meshes, accessors, bufferViews } = flat.json as unknown as Generated
    for (const mesh of meshes) {
      const attr = accessors[mesh.primitives[0].attributes.NORMAL]
      const v = bufferViews[attr.bufferView],
        start = v.byteOffset ?? 0
      smooth.bin.fill(0, start, start + v.byteLength)
      flat.bin.fill(0, start, start + v.byteLength)
    }
    expect(flat.bin.equals(smooth.bin)).toBe(true)
    expect(lib.change({ op: 'undo', id }).smooth).toBe(false)
    expect(Buffer.from(lib.model!.bytes).equals(first.glb)).toBe(true)
  } finally {
    lib.close()
    rmSync(dir, { recursive: true })
  }
})

test('고른 부위는 새 답의 색을 쓰고, 볼 수 없는 제안이나 망가진 기록이 다른 모델을 막지 않는다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'proposal-'))
  let lib = new Library(dir, true)
  function damage(sql: string) {
    lib.close()
    const db = new DatabaseSync(join(dir, 'aixel-3d.sqlite'))
    db.exec(sql)
    db.close()
    lib = new Library(dir, false)
  }
  try {
    const { first, next } = created()
    const { id } = lib.create(first)
    const other = lib.create(first).id
    lib.load(id)
    lib.change({ op: 'edit', id, key: 'Part_1', value: { label: '새 얼굴', color: '#ff0000', roughness: 0.1 } })
    expect(lib.propose(id, 1, next).proposal!.model.draft.edits).toEqual({ Part_1: { label: '새 얼굴' } })
    damage("UPDATE builds SET design='{}' WHERE pending>0")
    expect(lib.load(id).proposal).toBeUndefined()
    expect(lib.propose(id, 1, next).proposal).toBeDefined()
    damage("UPDATE models SET history='{' WHERE id=" + id)
    expect(lib.list().assets).toHaveLength(2)
    expect(lib.load(other).parts.length).toBeGreaterThan(0)
  } finally {
    lib.close()
    rmSync(dir, { recursive: true })
  }
})

test('수정으로 눈이 사라지면 적용 전에 알리고 다시 짚거나 되돌릴 수 있다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'face-'))
  const lib = new Library(dir, true)
  try {
    const { first, next } = created()
    const { id } = lib.create(first)
    const face = { left: 'Part_1', right: 'Part_2', mouth: ['Part_3'] }
    lib.change({ op: 'face', id, face })
    expect(lib.propose(id, 1, next).proposal?.model.draft.faceLost).toBe(true)
    const changed = lib.resolve(id, true).draft
    expect(changed.faceLost).toBe(true)
    expect(changed.face).toBeUndefined()
    expect(lib.change({ op: 'face', id, face: { ...face, right: 'Part_4' } }).faceLost).toBeUndefined()
    expect(lib.change({ op: 'undo', id }).faceLost).toBe(true)
    expect(lib.change({ op: 'undo', id }).face).toEqual(face)
  } finally {
    lib.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('다른 모델을 편집하는 중 AI 결과가 와도 그 모델과 되돌리기 기록을 지킨다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'background-'))
  const lib = new Library(dir, true)
  try {
    const { first, next } = created()
    const a = lib.create(first)
    const { id } = lib.create(first)
    lib.change({ op: 'edit', id, key: 'Part_1', value: { label: '내 그림' } })
    lib.finishRequest(a.id, () => lib.propose(a.id, 1, next))
    const made = lib.finishRequest(undefined, () => lib.create(first))
    expect(lib.model?.id).toBe(id)
    expect(lib.model?.draft.edits.Part_1.label).toBe('내 그림')
    expect(lib.change({ op: 'undo', id }).edits).toEqual({})
    expect(lib.load(a.id).proposal?.target).toBe(1)
    expect(lib.list().assets[0].id).toBe(made.id)
  } finally {
    lib.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
