import { Color, Euler, Quaternion, MathUtils } from 'three'
import type { Design, Pose } from '../shared/shapes'
import type { Edits, Part } from '../shared/studio'
import { inspectGlb, readGlb } from './glb'

// Fields we use after inspectGlb validates indices. Keep every other property intact.
interface Material {
  name?: string
  pbrMetallicRoughness?: { baseColorFactor?: number[]; roughnessFactor?: number; metallicFactor?: number }
}
interface Document {
  scenes: { nodes?: number[] }[]
  nodes: { name?: string; mesh?: number; children?: number[] }[]
  meshes: { primitives: { material?: number; mode?: number }[] }[]
  materials?: Material[]
}

// Three.js cannot decode Draco here. The other two hold colors that an edit would not reach.
const BLOCKED = ['KHR_draco_mesh_compression', 'KHR_materials_pbrSpecularGlossiness', 'KHR_materials_variants']

export function checkEditable(bytes: Buffer) {
  const used = readGlb(bytes).json.extensionsUsed
  const found = Array.isArray(used) && BLOCKED.find((ext) => used.includes(ext))
  if (found) throw new Error('아직 고칠 수 없는 GLB 확장입니다: ' + found + '.')
}

export function describe(bytes: Buffer) {
  const info = inspectGlb(bytes, { decodeTextures: true })
  const doc = readGlb(bytes).json as unknown as Document
  const parts: Part[] = []
  const queue = [...(doc.scenes[info.defaultScene].nodes ?? [])]
  for (const index of queue) {
    const node = doc.nodes[index]
    for (const child of node.children ?? []) queue.push(child)
    if (node.mesh === undefined) continue
    const primitives = doc.meshes[node.mesh].primitives
    primitives.forEach((p, i) => {
      if ((p.mode ?? 4) < 4) return
      const mat = p.material === undefined ? undefined : info.materials[p.material]
      const name = node.name || '부위 ' + (index + 1)
      parts.push({
        key: index + ':' + i,
        name: primitives.length > 1 ? name + ' · ' + (i + 1) : name,
        color: mat ? '#' + new Color().fromArray(mat.baseColor).getHexString() : '#ffffff',
        roughness: mat?.roughness ?? 1,
        unlit: mat?.unlit ?? false
      })
    })
  }
  if (!parts.length) throw new Error('기본 장면에 고칠 수 있는 면이 없습니다.')
  return { parts, triangles: info.scenes[info.defaultScene].triangles, clips: info.clips.map((c) => c.name) }
}

export function writeGlb(json: object, bin: Buffer) {
  const text = Buffer.from(JSON.stringify(json))
  const length = Math.ceil(text.length / 4) * 4
  const bytes = Buffer.alloc(28 + length + bin.length, 0x20)
  ;[0x46546c67, 2, bytes.length, length, 0x4e4f534a].forEach((v, i) => bytes.writeUInt32LE(v, i * 4))
  text.copy(bytes, 20)
  bytes.writeUInt32LE(bin.length, 20 + length)
  bytes.writeUInt32LE(0x004e4942, 24 + length)
  bin.copy(bytes, 28 + length)
  return bytes
}

export function exportModel(source: Buffer, edits: Edits) {
  const changes = Object.entries(edits).filter(([, e]) => e.pose || e.color || e.roughness !== undefined)
  if (!changes.length) return source
  const { json, bin } = readGlb(source)
  const doc = json as unknown as Document
  const materials = (doc.materials ??= [])
  const meshUses = doc.meshes.map(() => 0)
  const uses = materials.map(() => 0)
  for (const n of doc.nodes) if (n.mesh !== undefined) meshUses[n.mesh]++
  doc.meshes.forEach((mesh, i) => {
    for (const p of mesh.primitives) if (p.material !== undefined) uses[p.material] += Math.max(1, meshUses[i])
  })
  for (const [key, edit] of changes) {
    const [index, part] = key.startsWith('Part_')
      ? [doc.nodes.findIndex((n) => n.name === key), 0]
      : key.split(':').map(Number)
    const node = doc.nodes[index]
    if (node?.mesh === undefined) throw new Error('원본에서 고친 부위를 찾을 수 없습니다.')
    if (edit.pose) Object.assign(node, transform(edit.pose))
    if (!edit.color && edit.roughness === undefined) continue
    const mesh = doc.meshes[node.mesh]
    if (meshUses[node.mesh] > 1) node.mesh = doc.meshes.push(structuredClone(mesh)) - 1
    const p = doc.meshes[node.mesh].primitives[part]
    if (p.material === undefined) p.material = materials.push({}) - 1
    if (uses[p.material] > 1) {
      const copy = structuredClone(materials[p.material])
      copy.name = (copy.name || '재질') + '_' + index + '_' + part
      p.material = materials.push(copy) - 1
    }
    const pbr = (materials[p.material].pbrMetallicRoughness ??= {})
    if (edit.color) pbr.baseColorFactor = [...new Color(edit.color).toArray(), pbr.baseColorFactor?.[3] ?? 1]
    if (edit.roughness !== undefined) pbr.roughnessFactor = edit.roughness
  }
  return writeGlb(doc, bin)
}

export function finish(bytes: Buffer, design: Design) {
  const { json, bin } = readGlb(bytes)
  const doc = json as unknown as Document
  if (doc.nodes.length !== design.parts.length) throw new Error('만든 부위 수가 맞지 않습니다.')
  for (const shape of design.parts) {
    const node = doc.nodes.find((n) => n.name === 'Part_' + shape.id)
    if (node?.mesh === undefined) throw new Error(shape.name + ' 부위가 없습니다.')
    const primitive = doc.meshes[node.mesh].primitives[0]
    const material = doc.materials![primitive.material!]
    material.pbrMetallicRoughness = {
      baseColorFactor: [...new Color(shape.color).toArray(), 1],
      roughnessFactor: shape.roughness,
      metallicFactor: 0
    }
    Object.assign(node, transform(shape))
  }
  const result = writeGlb(doc, bin)
  describe(result)
  return result
}

function transform(pose: Pose) {
  const [x, y, z] = pose.turn.map(MathUtils.degToRad)
  return {
    translation: pose.at,
    scale: pose.size,
    rotation: new Quaternion().setFromEuler(new Euler(x, y, z)).toArray()
  }
}
