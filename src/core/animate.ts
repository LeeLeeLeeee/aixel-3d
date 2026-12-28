import { Box3, Matrix3, Matrix4, Quaternion, Vector3 } from 'three'
import { coatMotion, coatWeights } from '../shared/coat'
import { endpoints, poseAt, solve } from '../shared/solve'
import { gestureCuts, type Clip } from '../shared/gesture'
import { readGlb } from './glb'
import { writeGlb } from './materials'
import type { Generated } from './compare'
import { joints, hemWeight, parent, offset, fixedFlare, frames, sample, type Walk } from '../shared/walk'

// Only our generated meshes reach here. Each has its own packed POSITION and NORMAL.
export function animate(bytes: Buffer, w: Walk, clips: Clip[] = []) {
  const { json, bin } = readGlb(Buffer.from(bytes))
  const doc = json as unknown as Generated
  const chunks = [bin]
  let length = bin.length
  const views = json.bufferViews as object[],
    accessors = json.accessors as object[]
  function add(type: string, width: number, values: number[], extra: object = {}, byte = false) {
    const data = byte ? Buffer.from(values) : Buffer.from(new Float32Array(values).buffer)
    const bufferView = views.push({ buffer: 0, byteLength: data.length, byteOffset: length }) - 1
    chunks.push(data)
    length += data.length
    return (
      accessors.push({ bufferView, componentType: byte ? 5121 : 5126, count: values.length / width, type, ...extra }) -
      1
    )
  }
  const parts: { name: string; box: Box3 }[] = []
  // Only a clip with actual squash needs a separate, scaled child of the rigid torso.
  const stretch = clips.some((c) => c.keys.some((k) => (k.stretch ?? 1) !== 1))
  const bones = stretch ? [...joints, 'Body' as const] : joints
  // Split only the lower torso and hem weights between two children of each.
  // Identity child tracks keep the original walk flare on clips without the correction.
  const extra = w.hemFollow || clips.some((c) => c.hemFollow) ? (['Body', 'Body', 'Hem', 'Hem'] as const) : []
  const skin = [...bones, ...extra]
  const shape = stretch ? joints.length : 0
  const nodes = json.nodes as object[]
  // Every clip moves toward +Z. Turn the chosen front there, as the game pictures do.
  const front = new Matrix4().makeRotationY((-(w.hop?.front ?? 0) * Math.PI) / 2)
  for (const [n, node] of doc.nodes.entries()) {
    const index = joints.indexOf(w.links[node.name])
    if (index < 0) throw new Error('관절이 연결되지 않은 부위가 있습니다.')
    const { translation, rotation, scale, name, mesh } = node as typeof node & {
      translation: number[]
      rotation: number[]
      scale: number[]
    }
    const world = new Matrix4().compose(
      new Vector3().fromArray(translation),
      new Quaternion().fromArray(rotation),
      new Vector3().fromArray(scale)
    ).premultiply(front)
    const normal = new Matrix3().getNormalMatrix(world)
    const attributes = doc.meshes[mesh].primitives[0].attributes
    const count = doc.accessors[attributes.POSITION].count
    const weights = Array(count * 4).fill(0),
      ids = Array(count * 4).fill(0)
    for (const key of ['POSITION', 'NORMAL']) {
      const acc = doc.accessors[attributes[key]],
        view = doc.bufferViews[acc.bufferView]
      const start = (acc.byteOffset ?? 0) + (view.byteOffset ?? 0)
      const bounds = new Box3()
      for (let v = 0; v < acc.count; v++) {
        const at = start + v * (view.byteStride ?? 12)
        const p = new Vector3(bin.readFloatLE(at), bin.readFloatLE(at + 4), bin.readFloatLE(at + 8))
        if (key === 'POSITION') {
          p.applyMatrix4(world)
          const hem = w.links[name] === 'Hem' ? hemWeight(w, p.y) : 1
          // With a separate shape joint, the top of a coat hangs from it alone. No joint may be listed at zero weight.
          const weight = stretch && !hem ? 1 : hem
          ids[v * 4] = hem && index ? index : shape
          if (weight !== 1) ids[v * 4 + 1] = shape
          weights[v * 4] = weight
          weights[v * 4 + 1] = 1 - weight
          if (extra.length && (w.links[name] === 'Body' || w.links[name] === 'Hem')) {
            const [l, r] = coatWeights(w, p)
            const child = bones.length + (w.links[name] === 'Hem' ? 2 : 0)
            const shares = [
              [index || shape, hem - l - r],
              [shape, 1 - hem],
              [child, l],
              [child + 1, r]
            ].filter(([, f]) => f > 0)
            for (let k = 0; k < 4; k++) {
              ids[v * 4 + k] = shares[k]?.[0] ?? 0
              weights[v * 4 + k] = shares[k]?.[1] ?? 0
            }
          }
        } else p.applyNormalMatrix(normal)
        p.toArray().forEach((x, i) => bin.writeFloatLE(x, at + i * 4))
        bounds.expandByPoint(p)
      }
      if (key !== 'POSITION') continue
      Object.assign(acc, { min: bounds.min.toArray(), max: bounds.max.toArray() })
      if (clips.length) parts.push({ name, box: bounds })
    }
    attributes.WEIGHTS_0 = add('VEC4', 4, weights)
    attributes.JOINTS_0 = add('VEC4', 4, ids, {}, true)
    nodes[n] = { name, mesh, skin: 0 }
  }
  const start = doc.nodes.length
  const tracks = Array.from({ length: frames + 1 }, (_, i) => sample(w, i / frames))
  const times = tracks.map((_, i) => (2 * i) / (frames * w.rate))
  const input = add('SCALAR', 1, times, { min: [0], max: [2 / w.rate] })
  const samplers: object[] = [],
    channels: object[] = []
  for (const [i, j] of joints.entries()) {
    const children = joints.filter((k) => parent[k] === j).map((k) => start + joints.indexOf(k))
    if (stretch && j === 'Body') children.push(start + shape)
    if (extra.length && j === 'Hem') children.push(start + bones.length + 2, start + bones.length + 3)
    if (extra.length && j === 'Body' && !stretch) children.push(start + bones.length, start + bones.length + 1)
    nodes.push({ name: j, translation: offset(w, j).toArray(), children: children.length ? children : undefined })
    for (const path of ['translation', 'rotation', 'scale'] as const) {
      if (path === 'scale' && j !== 'Hem' && !(w.hop && j === 'Body')) continue
      const data = tracks.flatMap((t) => t[j][path === 'translation' ? 'position' : path].toArray())
      const output = path === 'rotation' ? add('VEC4', 4, data) : add('VEC3', 3, data)
      const sampler = samplers.push({ input, output, interpolation: 'LINEAR' }) - 1
      channels.push({ sampler, target: { node: start + i, path } })
    }
  }
  if (stretch) {
    nodes.push({
      name: 'BodyShape',
      children: extra.length ? [start + bones.length, start + bones.length + 1] : undefined
    })
    for (const path of ['translation', 'scale']) {
      const output = add(
        'VEC3',
        3,
        times.flatMap(() => (path === 'scale' ? [1, 1, 1] : [0, 0, 0]))
      )
      const sampler = samplers.push({ input, output, interpolation: 'LINEAR' }) - 1
      channels.push({ sampler, target: { node: start + shape, path } })
    }
  }
  for (const [i, j] of extra.entries()) nodes.push({ name: j + 'Cloth' + (i % 2 ? 'R' : 'L') })
  type Change = ReturnType<typeof coatMotion> | undefined
  function clothTracks(
    changes: Change[],
    time: number,
    samplers: object[],
    channels: object[],
    interpolation: string
  ) {
    for (const [i, j] of extra.entries()) {
      for (const path of ['scale', 'translation']) {
        const data = changes.flatMap((m) => {
          if (path === 'scale') return m ? m.scale.clone().addScalar(1).toArray() : [1, 1, 1]
          if (!m) return [0, 0, 0]
          return new Vector3(...w.rest[j])
            .sub(m.centre)
            .multiply(m.scale)
            .add(m.shift[i % 2])
            .toArray()
        })
        const sampler = samplers.push({ input: time, output: add('VEC3', 3, data), interpolation }) - 1
        channels.push({ sampler, target: { node: start + bones.length + i, path } })
      }
    }
  }
  if (extra.length)
    clothTracks(
      tracks.map((t, i) =>
        w.hemFollow
          ? coatMotion(w, w.hemFollow, t.Body.matrix, t.KneeL.matrix, t.KneeR.matrix, fixedFlare(w, i / frames))
          : undefined
      ),
      input,
      samplers,
      channels,
      'LINEAR'
    )
  const inverseBindMatrices = add(
    'MAT4',
    16,
    skin.flatMap((j) => new Matrix4().makeTranslation(...w.rest[j]).invert().elements)
  )
  const scene = (json.scenes as { nodes: number[] }[])[0]
  scene.nodes.push(start)
  json.skins = [{ joints: skin.map((_, i) => start + i), inverseBindMatrices, skeleton: start }]
  const animations = [{ name: 'Walk-loop', samplers, channels }]
  const ends = endpoints(parts)
  // Godot drops '-loop' on import, so a clip called Walk would take the walk's name.
  const taken = new Set(['walk', ...clips.map((c) => c.name.toLowerCase())])
  function title(name: string) {
    if (name.toLowerCase() !== 'walk') return name
    let n = 2
    while (taken.has(`walk ${n}`)) n++
    return `${name} ${n}`
  }
  for (const clip of clips) {
    const times = [0]
    const changes: Change[] = []
    const tracks = gestureCuts(clip).map(({ ms, frame: i }, cut) => {
      times.push(times[cut] + ms / 1000)
      const { matrices, body, scale } = solve(w, ends, poseAt(w, clip, i, ends))
      if (extra.length)
        changes.push(
          clip.hemFollow
            ? coatMotion(w, clip.hemFollow, matrices.Body, matrices.KneeL, matrices.KneeR)
            : undefined
        )
      // Undo inverse bind, then express each joint relative to its animated parent.
      const world = (j: (typeof joints)[number]) =>
        (j === 'Body' ? body : matrices[j]).clone().multiply(new Matrix4().makeTranslation(...w.rest[j]))
      return bones.map((j, i) => {
        if (stretch && i === shape) {
          const origin = new Vector3(...w.rest.Body)
          const translation = origin.clone().applyMatrix4(matrices.Body).applyMatrix4(body.clone().invert()).sub(origin)
          return { translation, rotation: new Quaternion(), scale }
        }
        const p = parent[j]
        const local = p ? world(p).invert().multiply(world(j)) : world(j)
        return {
          translation: new Vector3().setFromMatrixPosition(local),
          rotation: new Quaternion()
            .setFromRotationMatrix(j === 'Hem' && scale.y !== 1 ? new Matrix4().extractRotation(local) : local)
            .normalize(),
          scale
        }
      })
    })
    tracks.push(tracks[tracks.length - 1])
    const input = add('SCALAR', 1, times, { min: [0], max: times.slice(-1) })
    const samplers: object[] = [],
      channels: object[] = []
    for (const i of bones.keys()) {
      for (const path of ['translation', 'rotation'] as const) {
        if (stretch && i === shape && path === 'rotation') continue
        const data = tracks.flatMap((t) => t[i][path].toArray())
        const output = path === 'rotation' ? add('VEC4', 4, data) : add('VEC3', 3, data)
        const sampler = samplers.push({ input, output, interpolation: 'STEP' }) - 1
        channels.push({ sampler, target: { node: start + i, path } })
      }
    }
    // The walk widens the hem. Players that keep the last value of a missing track need it reset.
    const scale = add(
      'VEC3',
      3,
      tracks.flatMap((t) => t[0].scale.toArray())
    )
    const sampler = samplers.push({ input, output: scale, interpolation: 'STEP' }) - 1
    channels.push({ sampler, target: { node: start + joints.indexOf('Hem'), path: 'scale' } })
    if (stretch) channels.push({ sampler, target: { node: start + shape, path: 'scale' } })
    if (extra.length)
      clothTracks([...changes, changes[changes.length - 1]], input, samplers, channels, 'STEP')
    animations.push({ name: title(clip.name), samplers, channels })
  }
  json.animations = animations
  json.buffers = [{ byteLength: length }]
  return writeGlb(json, Buffer.concat(chunks))
}
