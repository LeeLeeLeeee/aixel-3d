import { Box3, Matrix4, Quaternion, Vector3 } from 'three'
import { asArray, asInt, asRecord, asString } from './json'
import { PNG } from 'pngjs'
type SceneVec3 = { x: number; y: number; z: number }

export const MAX_GLB_BYTES = 64 * 1024 * 1024
const MAX_TEXTURE_EDGE = 4096
const MAX_TEXELS = 32_000_000
const MAX_TRIANGLES = 1_000_000
const COMPONENTS = new Map([[5120, 1], [5121, 1], [5122, 2], [5123, 2], [5125, 4], [5126, 4]])
const JPEG_SIZE = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])
type Entry = Record<string, unknown>

export interface SceneBounds { min: SceneVec3; max: SceneVec3 }

export interface SceneModelInfo {
  defaultScene: number
  scenes: { name: string; triangles: number; bounds: SceneBounds | null }[]
  materials: { name: string; unlit: boolean; baseColor: [number, number, number, number]; roughness: number; metalness: number }[]
  clips: { name: string; durationMs: number }[]
}

export function inspectGlb(bytes: Buffer, options: { decodeTextures?: boolean } = {}): SceneModelInfo {
  const { json, bin } = readGlb(bytes)
  const asset = asRecord(json.asset, 'glTF asset')
  if (asset.version !== '2.0' || (asset.minVersion !== undefined && asset.minVersion !== '2.0')) {
    throw new Error('glTF 2.0 GLB만 가져올 수 있습니다.')
  }
  for (const ext of entries(json.extensionsRequired, '필수 확장')) {
    if (ext !== 'KHR_materials_unlit') throw new Error(`지원하지 않는 GLB 필수 확장입니다: ${String(ext)}.`)
  }

  const buffers = records(json.buffers, '버퍼')
  const bufferLength = buffers.length ? asInt(buffers[0].byteLength, '버퍼 길이', 1) : 0
  if (buffers.length !== 1 || buffers[0].uri !== undefined || bufferLength > bin.length || bin.length - bufferLength > 3) {
    throw new Error('GLB 안의 BIN 청크에 버퍼 하나를 넣고 길이를 맞춰 주세요.')
  }
  const views = records(json.bufferViews, '버퍼 뷰').map((row) => {
    if (row.buffer !== 0) throw new Error('버퍼 뷰가 GLB 안의 버퍼를 가리키지 않습니다.')
    const offset = asInt(row.byteOffset ?? 0, '버퍼 뷰 시작', 0)
    const length = asInt(row.byteLength, '버퍼 뷰 길이', 1)
    if (offset > bufferLength - length) throw new Error('버퍼 뷰가 BIN 길이를 벗어납니다.')
    const stride = row.byteStride === undefined ? undefined : asInt(row.byteStride, '버퍼 뷰 stride', 4)
    if (stride !== undefined && (stride > 252 || stride % 4)) throw new Error('버퍼 뷰 stride가 올바르지 않습니다.')
    return { bytes: bin.subarray(offset, offset + length), offset, stride }
  })

  function range(ref: unknown, offset: unknown, count: number, size: number, alignment: number, label: string, packed = false) {
    const view = views[index(ref, views, label)]
    const start = asInt(offset ?? 0, `${label} 시작`, 0)
    const stride = view.stride ?? size
    if ((packed && view.stride !== undefined) || stride < size || stride % alignment ||
        start % alignment || (view.offset + start) % alignment || start + (count - 1) * stride + size > view.bytes.length) {
      throw new Error(`${label}: 버퍼 뷰 길이 또는 정렬을 확인해 주세요.`)
    }
    return { bytes: view.bytes, start, stride }
  }

  const accessors = records(json.accessors, '접근자').map((row) => {
    const component = asInt(row.componentType, '접근자 자료형')
    const bytes = COMPONENTS.get(component)
    const type = asString(row.type, '접근자 성분')
    const vector = /^(?:SCALAR|VEC[234])$/.test(type) ? Number(type.at(-1)) || 1 : 0
    const matrix = /^MAT[234]$/.test(type) ? Number(type.at(-1)) : 0
    if (!bytes || !(vector || matrix)) throw new Error('GLB 접근자의 자료형을 읽을 수 없습니다.')
    const size = matrix ? Math.ceil(matrix * bytes / 4) * 4 * matrix : bytes * vector
    const count = asInt(row.count, '접근자 자료 수', 1)
    const sparse = row.sparse === undefined ? null : asRecord(row.sparse, '희소 접근자')
    const view = row.bufferView === undefined ? null : range(row.bufferView, row.byteOffset, count, size, bytes, '접근자')
    if (!view && !sparse) throw new Error('GLB 접근자에 버퍼 뷰 또는 희소 자료가 필요합니다.')
    let patches: { amount: number; locations: ReturnType<typeof range>; values: ReturnType<typeof range>; unsigned: number } | null = null
    if (sparse) {
      const amount = asInt(sparse.count, '희소 자료 수', 1)
      const indices = asRecord(sparse.indices, '희소 자료 인덱스')
      const origin = asRecord(sparse.values, '희소 자료 값')
      const unsigned = sparseIndexSize(indices.componentType)
      if (amount > count) throw new Error('희소 자료 수가 접근자의 자료 수를 넘습니다.')
      const locations = range(indices.bufferView, indices.byteOffset, amount, unsigned, unsigned, '희소 자료 인덱스', true)
      const values = range(origin.bufferView, origin.byteOffset, amount, size, bytes, '희소 자료 값', true)
      // Animation inputs need the actual key times. Other accessors only need valid sparse indices.
      let previous = -1
      patches = { amount, locations, values, unsigned }
      for (let i = 0; i < amount; i++) {
        const at = locations.bytes.readUIntLE(locations.start + i * unsigned, unsigned)
        if (at <= previous || at >= count) throw new Error('희소 자료 인덱스가 중복되거나 접근자 범위를 벗어납니다.')
        previous = at
      }
    }
    return { count, type, component, view, patches, min: row.min, max: row.max }
  })

  let texels = 0
  const images = records(json.images, '이미지')
  for (const image of images) {
    if (image.uri !== undefined) throw new Error('텍스처를 외부 URI 대신 GLB 버퍼 뷰에 넣어 주세요.')
    const view = views[index(image.bufferView, views, '텍스처 버퍼 뷰')]
    const { width, height } = imageSize(view.bytes, image.mimeType)
    if (!width || !height || width > MAX_TEXTURE_EDGE || height > MAX_TEXTURE_EDGE) throw new Error('텍스처 한 변은 1–4096px이어야 합니다.')
    texels += width * height
    if (texels > MAX_TEXELS) throw new Error('모든 텍스처의 픽셀 합은 3200만까지입니다.')
    if (options.decodeTextures && image.mimeType === 'image/png') {
      try {
        PNG.sync.read(view.bytes)
      } catch {
        throw new Error('GLB의 PNG 텍스처를 열 수 없습니다.')
      }
    }
  }
  const samplers = records(json.samplers, '텍스처 샘플러')
  const textures = records(json.textures, '텍스처')
  for (const row of textures) {
    index(row.source, images, '텍스처 이미지')
    if (row.sampler !== undefined) index(row.sampler, samplers, '텍스처 샘플러')
  }
  const materials = records(json.materials, '재질').map((row, i) => {
    const pbr = row.pbrMetallicRoughness === undefined ? {} : asRecord(row.pbrMetallicRoughness, '기본 재질')
    for (const ref of [pbr.baseColorTexture, pbr.metallicRoughnessTexture, row.normalTexture, row.occlusionTexture, row.emissiveTexture]) {
      if (ref !== undefined) index(asRecord(ref, '재질 텍스처').index, textures, '재질 텍스처')
    }
    const extensions = row.extensions === undefined ? {} : asRecord(row.extensions, '재질 확장')
    const factor = Array.isArray(pbr.baseColorFactor) && pbr.baseColorFactor.length === 4 && pbr.baseColorFactor.every((v) => typeof v === 'number' && Number.isFinite(v))
      ? pbr.baseColorFactor as [number, number, number, number] : [1, 1, 1, 1] as [number, number, number, number]
    return {
      name: name(row, '재질', i), unlit: extensions.KHR_materials_unlit !== undefined, baseColor: factor,
      roughness: typeof pbr.roughnessFactor === 'number' && Number.isFinite(pbr.roughnessFactor) ? pbr.roughnessFactor : 1,
      metalness: typeof pbr.metallicFactor === 'number' && Number.isFinite(pbr.metallicFactor) ? pbr.metallicFactor : 1
    }
  })

  const positionBounds = new Map<number, Box3>()
  function boundsForPosition(ref: number): Box3 {
    const cached = positionBounds.get(ref)
    if (cached) return cached
    const { min, max, count, view, patches } = accessors[ref]
    const bounds = new Box3()
    if (min !== undefined || max !== undefined) {
      bounds.set(new Vector3().fromArray(numericTuple(min, 3, '도형 위치 최솟값')), new Vector3().fromArray(numericTuple(max, 3, '도형 위치 최댓값')))
      if (bounds.isEmpty()) throw new Error('도형 위치의 최솟값이 최댓값보다 큽니다.')
    } else {
      // Some older exports omit required bounds. Read only this accessor to recover them.
      if (count > 3 * MAX_TRIANGLES) throw new Error('도형 위치 자료가 너무 많습니다.')
      const point = new Vector3()
      let nextPatch = 0
      for (let i = 0; i < count; i++) {
        const patch = patches && nextPatch < patches.amount && sparseIndex(patches, nextPatch) === i
        const source = patch ? patches.values : view
        const offset = source ? source.start + (patch ? nextPatch : i) * source.stride : 0
        if (patch) nextPatch++
        if (source) {
          point.set(source.bytes.readFloatLE(offset), source.bytes.readFloatLE(offset + 4), source.bytes.readFloatLE(offset + 8))
          if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)) throw new Error('도형 위치는 유한한 수여야 합니다.')
        } else point.set(0, 0, 0)
        bounds.expandByPoint(point)
      }
    }
    positionBounds.set(ref, bounds)
    return bounds
  }

  const meshes = records(json.meshes, '메시').map((row) => {
    let triangles = 0
    const bounds = new Box3()
    const primitives = records(row.primitives, '메시 도형')
    if (!primitives.length) throw new Error('메시에 도형이 없습니다.')
    for (const primitive of primitives) {
      const attributes = asRecord(primitive.attributes, '도형 속성')
      const positionRef = index(attributes.POSITION, accessors, '도형 위치')
      const position = accessors[positionRef]
      if (position.type !== 'VEC3' || position.component !== 5126) throw new Error('도형 위치에 3축 실수 좌표가 필요합니다.')
      for (const ref of Object.values(attributes)) {
        if (accessors[index(ref, accessors, '도형 속성')].count !== position.count) throw new Error('도형의 위치와 속성 자료 수가 다릅니다.')
      }
      for (const target of records(primitive.targets, '모프 대상')) {
        for (const ref of Object.values(target)) {
          if (accessors[index(ref, accessors, '모프 대상')].count !== position.count) throw new Error('모프 대상과 정점 자료 수가 다릅니다.')
        }
      }
      if (primitive.material !== undefined) index(primitive.material, materials, '도형 재질')
      const indices = primitive.indices === undefined ? null : accessors[index(primitive.indices, accessors, '도형 인덱스')]
      if (indices && (indices.type !== 'SCALAR' || ![5121, 5123, 5125].includes(indices.component))) throw new Error('도형 인덱스의 자료형이 다릅니다.')
      const count = indices?.count ?? position.count
      const mode = asInt(primitive.mode ?? 4, '도형 그리기 방식', 0)
      if (mode > 6 || (mode === 4 && (count < 3 || count % 3)) || ((mode === 5 || mode === 6) && count < 3)) {
        throw new Error('도형 그리기 방식과 정점 수가 맞지 않습니다.')
      }
      triangles += mode === 4 ? count / 3 : mode >= 5 ? count - 2 : 0
      checkTriangles(triangles)
      if (mode >= 4) bounds.union(boundsForPosition(positionRef))
    }
    return { triangles, bounds }
  })

  const nodes = records(json.nodes, '노드')
  const skins = records(json.skins, '스킨')
  for (const skin of skins) {
    const joints = entries(skin.joints, '스킨 관절').map((ref) => index(ref, nodes, '스킨 관절'))
    if (!joints.length || new Set(joints).size !== joints.length) throw new Error('스킨 관절을 한 개 이상 중복 없이 넣어 주세요.')
    if (skin.skeleton !== undefined) index(skin.skeleton, nodes, '스킨 뼈대')
    if (skin.inverseBindMatrices !== undefined) {
      const matrices = accessors[index(skin.inverseBindMatrices, accessors, '스킨 역행렬')]
      if (matrices.type !== 'MAT4' || matrices.component !== 5126 || matrices.count < joints.length) {
        throw new Error('스킨의 관절 수 또는 역행렬 자료형이 다릅니다.')
      }
    }
  }
  const parents = new Array<number | undefined>(nodes.length)
  const children = nodes.map((node, i) => {
    if (node.mesh !== undefined) index(node.mesh, meshes, '노드 메시')
    if (node.skin !== undefined) {
      index(node.skin, skins, '노드 스킨')
      index(node.mesh, meshes, '스킨이 있는 노드 메시')
    }
    return entries(node.children, '자식 노드').map((ref) => {
      const child = index(ref, nodes, '자식 노드')
      if (parents[child] !== undefined) throw new Error('같은 노드에 부모가 둘 이상 있습니다.')
      parents[child] = i
      return child
    })
  })
  const worldMatrices: (Matrix4 | undefined)[] = new Array(nodes.length)
  let visited = 0
  for (let i = 0; i < nodes.length; i++) {
    if (parents[i] !== undefined) continue
    walk([i], children, (node) => {
      const local = nodeMatrix(nodes[node])
      const parent = parents[node]
      worldMatrices[node] = parent === undefined ? local : local.premultiply(worldMatrices[parent]!)
      visited++
    })
  }
  if (visited !== nodes.length) throw new Error('장면 노드에 순환 참조가 있습니다.')

  const scenes = records(json.scenes, '장면').map((row, i) => {
    const roots = entries(row.nodes, '장면 뿌리 노드').map((ref) => index(ref, nodes, '장면 뿌리 노드'))
    if (roots.some((root) => parents[root] !== undefined) || new Set(roots).size !== roots.length) throw new Error('장면 뿌리 노드가 중복되거나 부모가 있습니다.')
    let triangles = 0
    const bounds = new Box3()
    const box = new Box3()
    walk(roots, children, (node) => {
      const mesh = nodes[node].mesh
      if (typeof mesh !== 'number') return
      triangles += meshes[mesh].triangles
      checkTriangles(triangles)
      bounds.union(box.copy(meshes[mesh].bounds).applyMatrix4(worldMatrices[node]!))
    })
    return { name: name(row, '장면', i), triangles, bounds: bounds.isEmpty() ? null : { min: bounds.min, max: bounds.max } }
  })
  const defaultScene = index(json.scene ?? 0, scenes, '기본 장면')
  const clips = records(json.animations, '클립').map((row, i) => {
    const samplers = records(row.samplers, '클립 샘플러')
    let duration = 0
    const durations = samplers.map((sampler) => {
      const input = accessors[index(sampler.input, accessors, '클립 입력')]
      const output = accessors[index(sampler.output, accessors, '클립 출력')]
      const { view, patches } = input
      if (input.type !== 'SCALAR' || input.component !== 5126 || !(view || patches) || input.count > 1_000_000) {
        throw new Error('클립의 시각은 100만 개 이하의 실수 SCALAR 접근자여야 합니다.')
      }
      const interpolation = sampler.interpolation ?? 'LINEAR'
      if (interpolation !== 'LINEAR' && interpolation !== 'STEP' && interpolation !== 'CUBICSPLINE') {
        throw new Error('클립 보간 방식이 올바르지 않습니다.')
      }
      const samples = input.count * (interpolation === 'CUBICSPLINE' ? 3 : 1)
      if (output.component !== 5126 || output.count < samples || output.count % samples) throw new Error('클립 출력 자료 수가 시각 목록과 맞지 않습니다.')
      let previous = -Infinity
      let patch = 0
      for (let at = 0; at < input.count; at++) {
        const override = patches && patch < patches.amount && sparseIndex(patches, patch) === at
        const now = patches && override ? patches.values.bytes.readFloatLE(patches.values.start + patch++ * 4) :
          view ? view.bytes.readFloatLE(view.start + at * view.stride) : 0
        if (!Number.isFinite(now) || now < 0 || now <= previous) throw new Error('클립의 시각이 오름차순이 아니거나 범위를 벗어납니다.')
        previous = now
      }
      return { duration: previous, output, samples }
    })
    const channels = records(row.channels, '클립 채널')
    if (!channels.length) throw new Error('클립에 채널이 없습니다.')
    for (const channel of channels) {
      const target = asRecord(channel.target, '클립 대상')
      index(target.node, nodes, '클립 대상 노드')
      const sampler = durations[index(channel.sampler, samplers, '클립 샘플러')]
      const expected = target.path === 'rotation' ? 'VEC4' : target.path === 'weights' ? 'SCALAR' : 'VEC3'
      if ((target.path !== 'rotation' && target.path !== 'weights' && target.path !== 'translation' && target.path !== 'scale') ||
          sampler.output.type !== expected || (target.path !== 'weights' && sampler.output.count !== sampler.samples)) {
        throw new Error('클립 대상과 출력 자료형이 다릅니다.')
      }
      duration = Math.max(duration, sampler.duration)
    }
    return { name: name(row, '클립', i), durationMs: Math.floor(duration * 1000) }
  })
  return { defaultScene, scenes, materials, clips }
}

export function readGlb(bytes: Buffer): { json: Entry; bin: Buffer } {
  if (bytes.length > MAX_GLB_BYTES) throw new Error('GLB 크기는 64 MiB까지입니다.')
  if (bytes.length < 20 || bytes.readUInt32LE(0) !== 0x46546c67 || bytes.readUInt32LE(4) !== 2) throw new Error('glTF 2.0 GLB 파일 머리가 없습니다.')
  if (bytes.readUInt32LE(8) !== bytes.length) throw new Error('GLB 파일 길이가 머리와 다릅니다.')
  let json: Entry | undefined
  let bin: Buffer | undefined
  let offset = 12
  while (offset < bytes.length) {
    if (offset + 8 > bytes.length) throw new Error('GLB 청크 머리가 잘렸습니다.')
    const length = bytes.readUInt32LE(offset)
    const type = bytes.readUInt32LE(offset + 4)
    const end = offset + 8 + length
    if (length % 4 || end > bytes.length) throw new Error('GLB 청크 길이 또는 정렬이 올바르지 않습니다.')
    const chunk = bytes.subarray(offset + 8, end)
    if (type === 0x4e4f534a && offset === 12) {
      try {
        json = asRecord(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(chunk)), 'GLB JSON')
      } catch {
        throw new Error('GLB의 JSON 청크를 읽을 수 없습니다.')
      }
    } else if (type === 0x004e4942 && json && !bin) {
      bin = chunk
    } else {
      throw new Error('GLB 청크는 JSON, BIN 순서여야 합니다.')
    }
    offset = end
  }
  if (!json || !bin) throw new Error('GLB에 JSON과 BIN 청크가 필요합니다.')
  return { json, bin }
}

function imageSize(bytes: Buffer, mime: unknown): { width: number; height: number } {
  if (mime === 'image/png' && bytes.length >= 33 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
      bytes.readUInt32BE(8) === 13 && bytes.toString('ascii', 12, 16) === 'IHDR') {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
  }
  if (mime === 'image/jpeg' && bytes.length >= 4 && bytes.readUInt16BE(0) === 0xffd8 &&
      bytes.readUInt16BE(bytes.length - 2) === 0xffd9) {
    let offset = 2
    let size: { width: number; height: number } | undefined
    while (offset + 3 < bytes.length && bytes[offset++] === 0xff) {
      while (bytes[offset] === 0xff) offset++
      const marker = bytes[offset++]
      if (offset + 2 > bytes.length || marker === 0xd9) break
      const length = bytes.readUInt16BE(offset)
      if (length < 2 || offset + length > bytes.length) break
      if (marker === 0xda) {
        const components = bytes[offset + 2]
        if (size && components > 0 && length === 6 + 2 * components && offset + length < bytes.length - 2) return size
        break
      }
      if (JPEG_SIZE.has(marker) && length >= 8) {
        size = { width: bytes.readUInt16BE(offset + 5), height: bytes.readUInt16BE(offset + 3) }
      }
      offset += length
    }
  }
  throw new Error('GLB 텍스처의 PNG 또는 JPEG 머리를 읽을 수 없습니다.')
}

function numericTuple(value: unknown, count: number, label: string): number[] {
  const values = asArray(value, label)
  if (values.length !== count || !values.every((number) => typeof number === 'number' && Number.isFinite(number))) {
    throw new Error(`${label}: 유한한 수 ${count}개가 필요합니다.`)
  }
  return values as number[]
}

function nodeMatrix(node: Entry): Matrix4 {
  const matrix = new Matrix4()
  if (node.matrix !== undefined) return matrix.fromArray(numericTuple(node.matrix, 16, '노드 행렬'))
  return matrix.compose(
    new Vector3().fromArray(numericTuple(node.translation ?? [0, 0, 0], 3, '노드 위치')),
    new Quaternion().fromArray(numericTuple(node.rotation ?? [0, 0, 0, 1], 4, '노드 회전')),
    new Vector3().fromArray(numericTuple(node.scale ?? [1, 1, 1], 3, '노드 크기'))
  )
}

function entries(value: unknown, label: string): unknown[] {
  return value === undefined ? [] : asArray(value, label)
}

function records(value: unknown, label: string): Entry[] {
  return entries(value, label).map((entry) => asRecord(entry, label))
}

function index(value: unknown, list: readonly unknown[], label: string): number {
  const i = asInt(value, label, 0)
  if (i >= list.length) throw new Error(`${label}: 번호 ${i}에 해당하는 항목이 없습니다.`)
  return i
}

function name(row: Entry, label: string, index: number): string {
  return typeof row.name === 'string' && row.name.trim() ? row.name : `${label} ${index + 1}`
}

function walk(roots: readonly number[], children: readonly number[][], visit: (node: number) => void): void {
  const stack = [...roots]
  while (stack.length) {
    const node = stack.pop()!
    visit(node)
    for (const child of children[node]) stack.push(child)
  }
}

function sparseIndex(patch: { locations: { bytes: Buffer; start: number }; unsigned: number }, i: number): number {
  return patch.locations.bytes.readUIntLE(patch.locations.start + i * patch.unsigned, patch.unsigned)
}

function sparseIndexSize(type: unknown): number {
  if (type === 5121) return 1
  if (type === 5123) return 2
  if (type === 5125) return 4
  throw new Error('희소 자료 인덱스의 자료형이 올바르지 않습니다.')
}

function checkTriangles(count: number): void {
  if (count > MAX_TRIANGLES) throw new Error('GLB 삼각형은 장면마다 100만 개까지입니다.')
}
