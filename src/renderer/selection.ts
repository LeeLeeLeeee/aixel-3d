import { Euler, MathUtils, Quaternion, Vector3 } from 'three'
import type { Change, Edits, Model } from '../shared/studio'
import type { Pose } from '../shared/shapes'

function rotation(pose: Pose) {
  const [x, y, z] = pose.turn.map(MathUtils.degToRad)
  return new Quaternion().setFromEuler(new Euler(x, y, z))
}

// The last picked part is the pivot. Always start from the saved poses, even during a drag.
export function together(model: Model, key: string, others: string[], change: Change): Edits {
  const values: Edits = { [key]: change }
  if (!others.length) return values
  const next = change.pose
  if (!next) {
    for (const k of others) values[k] = change
    return values
  }
  const pose = (k: string) => model.draft.edits[k]?.pose ?? model.parts.find((p) => p.key === k)!.shape!
  const base = pose(key)
  const ratio = new Vector3(...next.size).divide(new Vector3(...base.size))
  const inverse = rotation(base).invert()
  const orientation = rotation(next)
  const delta = orientation.clone().multiply(inverse)
  const rotating = next.turn.some((n, i) => n !== base.turn[i])
  for (const k of others) {
    const part = pose(k)
    const offset = new Vector3(...part.at).sub(new Vector3(...base.at))
    offset.applyQuaternion(inverse).multiply(ratio).applyQuaternion(orientation)
    const at = offset
      .add(new Vector3(...next.at))
      .clampScalar(-20, 20)
      .toArray()
    // Stretch each of the part's own axes by how much the pivot stretches that direction.
    const own = inverse.clone().multiply(rotation(part))
    const [x, y, z] = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)].map((axis) =>
      axis.applyQuaternion(own).multiply(ratio).length()
    )
    const size = new Vector3(...part.size).multiply(new Vector3(x, y, z)).clampScalar(0.001, 20).toArray()
    let turn = part.turn
    if (rotating) {
      const { x, y, z } = new Euler().setFromQuaternion(rotation(part).premultiply(delta))
      turn = [MathUtils.radToDeg(x), MathUtils.radToDeg(y), MathUtils.radToDeg(z)]
    }
    values[k] = { pose: { at, size, turn } }
  }
  return values
}
