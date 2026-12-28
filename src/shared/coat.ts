import { MathUtils, Matrix4, Vector3 } from 'three'
import type { Walk } from './walk'

// The same skin covers the shell, pockets, buttons and bag straps. Fade the
// two ankle influences to zero above the lower half of the coat.
export function coatWeights(w: Walk, p: Vector3) {
  const [x, y] = w.rest.Hem
  const h = w.rest.Body[1] - y
  const depth = h > 0 ? 1 - MathUtils.smoothstep((p.y - y) / h, 0.06, 0.52) : 0
  const span = Math.max(0.001, Math.abs(w.rest.HipR[0] - w.rest.HipL[0]) * 0.56)
  const right = MathUtils.smoothstep(p.x, x - span, x + span)
  return [depth * (1 - right), depth * right]
}

export function coatMotion(w: Walk, amount: number, body: Matrix4, left: Matrix4, right: Matrix4, fixed = 0) {
  const inverse = body.clone().invert()
  const centre = new Vector3(...w.rest.Hem)
  const offsets = [left, right].map((matrix, i) => {
    const rest = new Vector3(...(i ? w.rest.KneeR : w.rest.KneeL))
    return rest.clone().applyMatrix4(matrix).applyMatrix4(inverse).sub(rest).setY(0)
  })
  // Leave clearance for boot tips even at the start and end of the step.
  const height = Math.max(0.001, w.rest.Body[1] - centre.y)
  const motion = MathUtils.smoothstep(Math.max(...offsets.map((v) => v.length())) / height, 0, 0.16)
  const power = amount * (0.35 + 0.65 * motion)
  const scale = new Vector3(0.19, 0, 0.26).multiplyScalar(power)
  // Never narrower than the walk's fixed flare, or boots it already hides would show.
  scale.max(new Vector3(fixed * 0.36, 0, fixed))
  const shift = offsets.map((v) => v.multiplyScalar(0.22 * power).multiply(scale.clone().addScalar(1)))
  return { centre, scale, shift }
}
