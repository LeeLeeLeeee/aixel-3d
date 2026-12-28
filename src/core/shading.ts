import { Vector3 } from 'three'
import { readGlb } from './glb'
import type { Design } from '../shared/shapes'
import type { Generated } from './compare'

// The fixed Blender exporter writes separate float triples for each flat face.
// Average coincident corners across gentle bends only. Never weld vertices or change indices.
export function shade(source: Buffer, plan: Design, smooth: boolean | null) {
  const bytes = Buffer.from(source)
  const { json, bin } = readGlb(bytes)
  const doc = json as unknown as Generated
  function triples(index: number) {
    const a = doc.accessors[index]
    const view = doc.bufferViews[a.bufferView]
    const start = (view.byteOffset ?? 0) + (a.byteOffset ?? 0)
    const stride = view.byteStride ?? 12
    return (i: number) => start + i * stride
  }
  for (const { mesh, name } of doc.nodes) {
    const shape = plan.parts.find((p) => 'Part_' + p.id === name)
    if (!(smooth ?? shape?.smooth)) continue
    const { POSITION, NORMAL } = doc.meshes[mesh].primitives[0].attributes
    const pos = triples(POSITION),
      normal = triples(NORMAL)
    const corners = new Map<string, { offset: number; n: Vector3 }[]>()
    for (let i = 0; i < doc.accessors[POSITION].count; i++) {
      const key = bin.toString('hex', pos(i), pos(i) + 12)
      const offset = normal(i)
      const n = new Vector3(bin.readFloatLE(offset), bin.readFloatLE(offset + 4), bin.readFloatLE(offset + 8))
      const group = corners.get(key) ?? []
      group.push({ offset, n })
      corners.set(key, group)
    }
    for (const group of corners.values())
      for (const { n, offset } of group) {
        const sum = new Vector3()
        for (const other of group) if (n.dot(other.n) > 0.5) sum.add(other.n)
        sum.normalize()
        bin.writeFloatLE(sum.x, offset)
        bin.writeFloatLE(sum.y, offset + 4)
        bin.writeFloatLE(sum.z, offset + 8)
      }
  }
  return bytes
}
