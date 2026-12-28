import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { readGlb } from '../src/core/glb'
import { asArray, asRecord } from '../src/core/json'
import { checkEditable, describe, exportModel, writeGlb } from '../src/core/materials'
import { command } from '../src/shared/studio'

const lantern = readFileSync('tests/fixtures/lantern.glb')
const walk = readFileSync('tests/fixtures/walk.glb')

test('부위 이름만 고치면 원본 바이트를 그대로 쓴다', () => {
  expect(exportModel(lantern, { '10:0': { label: '등갓' } }).equals(lantern)).toBe(true)
})

test('걷기의 공유 재질에서 고른 띠만 달라지고 뼈대와 동작, BIN은 같다', () => {
  const key = '41:0'
  const original = describe(walk)
  const saved = exportModel(walk, { [key]: { label: '모자 띠', color: '#8d77d4', roughness: 1 } })
  const before = readGlb(walk)
  const after = readGlb(saved)
  expect(after.bin.equals(before.bin)).toBe(true)
  for (const field of ['nodes', 'skins', 'animations', 'accessors', 'bufferViews']) {
    expect(after.json[field]).toEqual(before.json[field])
  }
  expect(original.clips).toEqual(['Walk'])
  expect(original.parts.find((p) => p.key === key)?.name).toBe('shade.001')
  expect(describe(saved)).toEqual({
    ...original,
    parts: original.parts.map((p) => (p.key === key ? { ...p, color: '#8d77d4', roughness: 1 } : p))
  })
})

test('한 메시를 두 번 쓸 때 선택한 쪽만 분리하고 투명도와 추가 속성을 지킨다', () => {
  const { json, bin } = readGlb(lantern)
  asRecord(asArray(json.nodes, '노드')[1], '두 번째 노드').mesh = 0
  const material = asRecord(asArray(json.materials, '재질')[0], '첫 번째 재질')
  const pbr = asRecord(material.pbrMetallicRoughness, 'PBR')
  asArray(pbr.baseColorFactor, '색')[3] = 0.4
  material.extras = { note: '원본' }
  const input = writeGlb(json, bin)
  const original = describe(input)
  const saved = exportModel(input, { '1:0': { color: '#0102fe', roughness: 0 } })
  expect(describe(saved)).toEqual({
    ...original,
    parts: original.parts.map((p) => (p.key === '1:0' ? { ...p, color: '#0102fe', roughness: 0 } : p))
  })
  const materials = asArray(readGlb(saved).json.materials, '재질')
  expect(materials[0]).toEqual(material)
  const copy = asRecord(materials.at(-1), '분리한 재질')
  expect(copy.extras).toEqual(material.extras)
  expect(asArray(asRecord(copy.pbrMetallicRoughness, 'PBR').baseColorFactor, '색')[3]).toBe(0.4)
})

test('외부 파일을 요구하는 GLB와 범위를 벗어난 재질 입력을 거부한다', () => {
  const { json, bin } = readGlb(lantern)
  json.images = [{ uri: 'extra.png' }]
  expect(() => describe(writeGlb(json, bin))).toThrow(/외부 URI/)
  for (const value of [{ roughness: 1.1 }, { color: 'red' }, { label: '  ' }]) {
    expect(command.safeParse({ op: 'edit', id: 1, key: '1:0', value }).success).toBe(false)
  }
})

test('화면에 못 띄우거나 고친 색이 닿지 않는 확장을 거부한다', () => {
  const { json, bin } = readGlb(lantern)
  json.extensionsUsed = ['KHR_materials_variants']
  expect(() => checkEditable(writeGlb(json, bin))).toThrow(/KHR_materials_variants/)
  expect(() => checkEditable(lantern)).not.toThrow()
})
