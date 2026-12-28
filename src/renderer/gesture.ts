import type { rig } from './pose'
import * as T from 'three'
import { expressionPose } from './expression'
import { endpoints, gripRotation, poseAt, solve } from '../shared/solve'
import { custom, attached, expressionOf, type Face, type Gesture } from '../shared/gesture'
import type { Part } from '../shared/studio'
import { jointTip, type Walk } from '../shared/walk'

function pivot([x, y, z]: number[], rx: number, ry = 0, rz = 0) {
  return new T.Matrix4()
    .makeTranslation(x, y, z)
    .multiply(new T.Matrix4().makeRotationFromEuler(new T.Euler(rx, ry, rz, 'YXZ')))
    .multiply(new T.Matrix4().makeTranslation(-x, -y, -z))
}

// The same frame transforms drive the editor, release guide and game photographs.
export function performancePose(scene: T.Scene, meshes: T.Mesh[], parts: Part[], walk: Walk, dress?: ReturnType<typeof rig>['dress']) {
  const holder = new T.Group()
  holder.visible = false
  scene.add(holder)
  const grip = new T.Vector3(),
    releasePoint = new T.Vector3(),
    end = new T.Vector3()
  const ends = endpoints(meshes.map((m) => ({ name: m.name, box: new T.Box3().setFromObject(m, true) })))
  const oval = new T.Mesh(new T.SphereGeometry(1, 32, 20), meshes[0].material)
  oval.visible = oval.matrixAutoUpdate = false
  scene.add(oval)
  let lastFace: Face | undefined
  let expressionRig = expressionPose(oval, meshes, parts, !!walk.quadruped)
  function act(w: Walk, g?: Gesture, i = 0, cameraRight = false, face?: Face, carrying?: Gesture, body?: T.Matrix4) {
    if (lastFace !== face) {
      expressionRig.apply()
      lastFace = face
      expressionRig = expressionPose(oval, meshes, parts, !!w.quadruped, face)
    }
    const { apply, mouth } = expressionRig
    const expression = expressionOf(g, w.quadruped)
    const item = attached(g ?? carrying, w.quadruped)
    const anchor = item?.hand === 'mouth' ? 'Head' : item?.hand === 'neck' ? 'Body' : undefined
    const right = item && !anchor ? (item.hand === 'auto' ? cameraRight : item.hand === 'right') : !!w.quadruped
    holder.visible = false
    if (!g && (!carrying || !item?.carry)) return apply()
    const action = g ?? carrying!
    if (!g) i = 0
    const side = right ? 1 : -1
    function posture(frame: number, action: Gesture) {
      const amount = (1 - Math.cos((Math.PI * Math.min(frame, 23 - frame, 8)) / 8)) / 2
      const wave = Math.sin((4 * Math.PI * frame) / 23)
      const tilt = (amount * action.tilt * Math.PI) / 180
      const lean = !g
        ? // A coat can be the whole torso. Its walk bends the vertices and leaves the matrix alone.
          (body ?? meshes.find((m) => /^(Body|Hem)$/.test(w.links[m.name]))?.matrix ?? new T.Matrix4()).clone()
        : w.quadruped
          ? new T.Matrix4()
          : pivot(w.rest.Hem, 0.11 * amount)
      const head = pivot(w.rest.Head, w.quadruped ? -tilt : tilt - 0.11 * amount, 0, w.quadruped ? 0.08 * amount : 0)
      const tail = pivot(w.rest.Tail, 0.16 * amount, (w.quadruped ? 0.68 : 0.15) * wave * amount)
      const paw = amount * action.reach
      const lift = item?.carry && !anchor && frame < 8 ? 1 - amount : 0
      const arm = w.quadruped
        ? pivot(right ? w.rest.ArmR : w.rest.ArmL, -(0.98 + 0.115 * wave) * paw, 0, side * 0.32 * paw)
        : pivot(
            right ? w.rest.ArmR : w.rest.ArmL,
            -1.49 * paw - 0.98 * lift,
            side * 0.09 * paw,
            side * (0.28 * lift - 0.12 * paw)
          )
      return { lean, head, tail, arm }
    }
    const pose = custom(g) ? solve(w, ends, poseAt(w, g, i, ends)) : undefined
    const stance = posture(i, action)
    const { lean, head, tail, arm } = stance
    const elbow = right ? 'ElbowR' : 'ElbowL'
    const shoulder = right ? 'ArmR' : 'ArmL'
    if (item) {
      const hand =
        jointTip(w, ends, elbow) ??
        ends.find(({ key }) => w.links[key] === shoulder)?.base ??
        new T.Vector3(...w.rest[elbow])
      const release = posture(item.release, action)
      const autoFlip = item.hand === 'auto' && right ? -1 : 1
      const [x, y, z] = item.turn
      holder.rotation.set(x, y * autoFlip, z * autoFlip)
      const size = w.rest.Body[1]
      const width = size * item.size
      const offset = new T.Vector3(...item.grip)
      offset.x *= autoFlip
      offset.applyEuler(holder.rotation).multiplyScalar(width)
      if (anchor) {
        // Grip is measured in the moving joint's local frame, including the release frame.
        const origin = (anchor === 'Head' && mouth) || new T.Vector3(...w.rest.Head)
        const follow = (at: typeof pose, stance: typeof release) => {
          if (at && anchor === 'Body' && at.scale.y !== 1) {
            const position = origin.clone().applyMatrix4(at.matrices.Body)
            const rotation = new T.Matrix4().extractRotation(at.body)
            return rotation.setPosition(position.sub(origin.clone().applyMatrix4(rotation)))
          }
          if (at) return at.matrices[anchor]
          if (!g) return anchor === 'Body' ? lean : (meshes.find((m) => w.links[m.name] === 'Head')?.matrix ?? lean)
          return anchor === 'Body' ? stance.lean : stance.lean.clone().multiply(stance.head)
        }
        const current = follow(pose, stance)
        const released =
          !g || i === item.release
            ? current
            : follow(custom(g) ? solve(w, ends, poseAt(w, g, item.release, ends)) : undefined, release)
        grip.copy(origin).applyMatrix4(current)
        releasePoint.copy(origin).sub(offset).applyMatrix4(released)
        const rotation = new T.Quaternion().setFromRotationMatrix(i > item.release ? released : current)
        holder.quaternion.premultiply(rotation)
        offset.applyQuaternion(rotation)
      } else if (pose && custom(g)) {
        grip.copy(pose.points[elbow]!)
        releasePoint.copy(solve(w, ends, poseAt(w, g, item.release, ends)).points[elbow]!)
        if (g.strike !== undefined || g.handHolds?.[elbow]) {
          const wrist = (frame: number) => gripRotation(w, g, elbow, frame)
          const rotation = wrist(g.handHolds?.[elbow] ? Math.min(i, item.release) : i)
          holder.quaternion.premultiply(rotation)
          releasePoint.sub(offset.clone().applyQuaternion(wrist(item.release)))
          offset.applyQuaternion(rotation)
        } else releasePoint.sub(offset)
      } else {
        grip.copy(hand).applyMatrix4(arm).applyMatrix4(lean)
        releasePoint.copy(hand).applyMatrix4(release.arm).applyMatrix4(release.lean).sub(offset)
      }
      end.copy(releasePoint)
      end.z += size * item.distance
      const fraction = Math.max(0, (i - item.release) / (item.tail + 1))
      holder.visible = !g || (i >= item.start && i <= item.release + item.tail)
      holder.scale.setScalar(width * (1 - Math.min(1, fraction)))
      if (fraction) holder.position.lerpVectors(releasePoint, end, fraction)
      else holder.position.copy(grip).sub(offset)
    }
    if (pose) {
      if (custom(g) && g.hemFollow)
        dress?.(w, g.hemFollow, pose.matrices.Body, pose.matrices.KneeL, pose.matrices.KneeR)
      for (const mesh of meshes) mesh.matrix.copy(pose.matrices[w.links[mesh.name]])
      return apply(expression, i)
    }
    if (!i && !item?.carry) return apply(expression, i)
    for (const mesh of meshes) {
      const joint = w.links[mesh.name]
      if (!g) {
        if (!anchor && (joint === elbow || joint === shoulder)) mesh.matrix.copy(lean).multiply(arm)
        continue
      }
      if (!w.quadruped && !/^(Hip|Knee)/.test(joint)) mesh.matrix.copy(lean)
      if (joint === 'Head') mesh.matrix.multiply(head)
      if (joint === 'Tail') mesh.matrix.multiply(tail)
      if (joint === elbow || joint === shoulder) mesh.matrix.multiply(arm)
    }
    apply(expression, i)
  }
  return { act, ends, oval, holder, grip, releasePoint, end }
}
