import { isDeepStrictEqual } from 'node:util'
import { readGlb } from './glb'
import { exportModel, writeGlb } from './materials'
import { family } from '../shared/shapes'
import type { Model } from '../shared/studio'

// Blender output uses tightly packed, non-sparse accessors. Indices in the document can
// change on export, so compare the actual geometry and material behind each reference.
export interface Generated {
  nodes: { name: string; mesh: number }[]
  meshes: { primitives: { attributes: Record<string, number>; indices: number; material: number }[] }[]
  materials: object[]
  accessors: { bufferView: number; count: number; byteOffset?: number }[]
  bufferViews: { byteOffset?: number; byteLength: number; byteStride?: number }[]
}

function surfaces(model: Model) {
  const { json, bin } = readGlb(exportModel(Buffer.from(model.bytes), model.draft.edits))
  const doc = json as unknown as Generated
  function data(index: number) {
    const { bufferView, ...layout } = doc.accessors[index]
    const view = doc.bufferViews[bufferView]
    const start = view.byteOffset ?? 0
    return { layout, bytes: bin.subarray(start, start + view.byteLength) }
  }
  const result = new Map<string, object>()
  for (const { mesh, ...node } of doc.nodes) {
    const primitive = doc.meshes[mesh].primitives[0]
    const attrs = Object.entries(primitive.attributes).map(([name, i]) => [name, data(i)])
    result.set(node.name, {
      node,
      geometry: Object.fromEntries(attrs),
      indices: data(primitive.indices),
      material: doc.materials[primitive.material]
    })
  }
  return result
}

export function compare(before: Model, after: Model, id: number) {
  const excluded = family(
    before.parts.map((p) => p.shape!),
    id
  )
  const left = surfaces(before),
    right = surfaces(after)
  let count = 0
  for (const part of before.parts) {
    const number = part.shape!.id
    if (excluded.has(number)) continue
    const name = 'Part_' + number
    if (!left.has(name) || !isDeepStrictEqual(left.get(name), right.get(name)))
      throw new Error(part.name + '도 달라져서 제안을 중단했습니다.')
    count++
  }
  return count
}

// Only a replacement subtree goes through Blender. Keep the original vertex data
// for everything else, even if the installed Blender version changes.
export function replaceParts(original: Buffer, replacement: Buffer, removed: Set<number>) {
  const out: Generated = { nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [] }
  const chunks: Buffer[] = []
  let offset = 0
  for (const source of [original, replacement]) {
    const { json, bin } = readGlb(source)
    const doc = json as unknown as Generated
    function copy(i: number) {
      const accessor = doc.accessors[i]
      const view = doc.bufferViews[accessor.bufferView]
      const start = view.byteOffset ?? 0
      const bufferView = out.bufferViews.push({ ...view, byteOffset: offset }) - 1
      const padding = (4 - (view.byteLength % 4)) % 4
      chunks.push(bin.subarray(start, start + view.byteLength), Buffer.alloc(padding))
      offset += view.byteLength + padding
      return out.accessors.push({ ...accessor, bufferView }) - 1
    }
    for (const node of doc.nodes) {
      if (source === original && removed.has(Number(node.name.slice(5)))) continue
      const mesh = doc.meshes[node.mesh]
      const p = mesh.primitives[0]
      const attributes = Object.fromEntries(Object.entries(p.attributes).map(([name, index]) => [name, copy(index)]))
      const material = out.materials.push(doc.materials[p.material]) - 1
      const primitive = { ...p, attributes, material, indices: copy(p.indices) }
      out.nodes.push({ ...node, mesh: out.meshes.push({ ...mesh, primitives: [primitive] }) - 1 })
    }
  }
  return writeGlb(
    {
      ...out,
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: out.nodes.map((_, i) => i) }],
      buffers: [{ byteLength: offset }]
    },
    Buffer.concat(chunks)
  )
}
