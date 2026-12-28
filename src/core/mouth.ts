import { Box3, Euler, Matrix4, Quaternion, Vector3 } from 'three'
import type { Clip, Face, Gesture } from '../shared/gesture'
import { mouthParts } from '../shared/mouth'
import type { Model } from '../shared/studio'
import type { Walk } from '../shared/walk'
import type { Generated } from './compare'
import { readGlb } from './glb'
import { exportModel } from './materials'

function centre(model: Model, w: Walk, face?: Face) {
  const keys = new Set(mouthParts(model.parts, !!w.quadruped, face).map((p) => p.key))
  if (!keys.size) return
  const { json, bin } = readGlb(exportModel(Buffer.from(model.bytes), model.draft.edits))
  const doc = json as unknown as Generated
  const box = new Box3()
  for (const node of doc.nodes) {
    if (!keys.has(node.name)) continue
    const { translation, rotation, scale } = node as typeof node & Record<'translation' | 'rotation' | 'scale', number[]>
    const world = new Matrix4().compose(
      new Vector3().fromArray(translation),
      new Quaternion().fromArray(rotation),
      new Vector3().fromArray(scale)
    )
    const acc = doc.accessors[doc.meshes[node.mesh].primitives[0].attributes.POSITION]
    const view = doc.bufferViews[acc.bufferView]
    const start = (acc.byteOffset ?? 0) + (view.byteOffset ?? 0)
    for (let v = 0; v < acc.count; v++) {
      const at = start + v * (view.byteStride ?? 12)
      box.expandByPoint(
        new Vector3(bin.readFloatLE(at), bin.readFloatLE(at + 4), bin.readFloatLE(at + 8)).applyMatrix4(world)
      )
    }
  }
  return box.getCenter(new Vector3())
}

// An item hangs from the mouth, or from the head while no mouth is assigned.
// Gaining or losing the mouth changes that origin, not where the user put the item.
export function keepAtMouth(
  before: { model: Model; face?: Face },
  after: { model: Model; face?: Face },
  gesture?: Gesture,
  clips?: Clip[]
) {
  const old = before.model.draft.walk,
    w = after.model.draft.walk
  if (!old || !w || ![gesture, ...(clips ?? [])].some((g) => g?.item?.hand === 'mouth')) return { gesture, clips }
  const from = centre(before.model, old, before.face),
    to = centre(after.model, w, after.face)
  if (!from === !to) return { gesture, clips }
  const shift = (to ?? new Vector3(...w.rest.Head)).clone().sub(from ?? new Vector3(...old.rest.Head))
  function moved<G extends Gesture>(g: G): G {
    if (g.item?.hand !== 'mouth') return g
    const turn = new Quaternion().setFromEuler(new Euler(...g.item.turn)).invert()
    const grip = shift
      .clone()
      .applyQuaternion(turn)
      .divideScalar(w!.rest.Body[1] * g.item.size)
      .add(new Vector3(...g.item.grip))
    return { ...g, item: { ...g.item, grip: grip.toArray() } }
  }
  return { gesture: gesture && moved(gesture), clips: clips?.map(moved) }
}
