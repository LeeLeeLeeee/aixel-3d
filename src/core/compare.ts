import { isDeepStrictEqual } from 'node:util'
import { readGlb } from './glb'
import { exportModel } from './materials'
import { family } from '../shared/shapes'
import type { Model } from '../shared/studio'

// Blender output uses tightly packed, non-sparse accessors. Indices in the document can
// change on export, so compare the actual geometry and material behind each reference.
interface Generated {
  nodes: { name: string; mesh: number }[]
  meshes: { primitives: { attributes: Record<string, number>; indices: number; material: number }[] }[]
  materials: object[]
  accessors: { bufferView: number }[]
  bufferViews: { byteOffset?: number; byteLength: number }[]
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
