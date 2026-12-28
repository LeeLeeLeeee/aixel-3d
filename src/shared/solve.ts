import { Box3, Euler, Matrix4, Quaternion, Vector3 } from 'three'
import { jointTip, stretchScale, type Joint, type Walk } from './walk'
import { ownPose, rowKeys, samplePose } from './tracks'
import { hands, type Clip, type Hand, type HandHold, type Handle, type Keyframe } from './gesture'

const limbs = [
  ['ArmL', 'ElbowL'],
  ['ArmR', 'ElbowR'],
  ['HipL', 'KneeL'],
  ['HipR', 'KneeR']
] as const
export const foot = (w: Walk, j: Handle) => j.startsWith('Knee') || (!!w.quadruped && j.startsWith('Elbow'))
function transform(origin: Vector3, target: Vector3, rotation: Quaternion) {
  return new Matrix4()
    .makeRotationFromQuaternion(rotation)
    .setPosition(target)
    .multiply(new Matrix4().makeTranslation(-origin.x, -origin.y, -origin.z))
}
export function endpoints(parts: { name: string; box: Box3 }[]) {
  return parts
    .map(({ name, box }) => {
      const point = box.getCenter(new Vector3())
      return { key: name, point, left: box.min.x, back: box.min.z, base: point.clone().setY(box.min.y), top: box.max.y }
    })
    .sort((a, b) => a.point.y - b.point.y)
}
// Keep the delayed response separate from the authored poses, including copy and paste.
function freePose(w: Walk, c: Clip, frame: number) {
  const key = samplePose(c, frame)
  if (!c.follow || w.quadruped) return key
  const turn = { ...key.turn }
  const height = Math.max(0.01, Math.abs(w.rest.Body[1]))
  function raised(at: number) {
    const { move } = samplePose(c, at)
    // A hidden hand key must not keep pulling the torso. Use the local lift to avoid feedback.
    const lift = (h: Hand) => {
      const y = move[h]?.[1] ?? 0
      const hold = c.handHolds?.[h]
      const actual = hold ? y + (hold.offset[1] - y) * holdWeight(c, h, hold, at) : y
      return Math.min(1, Math.max(0, actual / height))
    }
    return ((lift('ElbowR') - lift('ElbowL')) * c.follow) / 100
  }
  // Catch up with the hands by the last cut, wherever they end.
  function lean(delay: number) {
    if (c.loop) return raised((frame + 24 - delay) % 24)
    const lag = Math.min(1, (23 - frame) / delay)
    return raised(Math.max(0, frame - delay)) * lag + raised(23) * (1 - lag)
  }
  for (const [id, delay, amount] of [
    ['Body', 1, 0.17],
    ['Head', 2, -0.31]
  ] as const) {
    // An authored pose wins at its own cut. Fade towards it instead of dropping the lean in one cut.
    const own = ownPose(c, frame, id)
    if (own === 1) continue
    const [x, y, z] = turn[id] ?? [0, 0, 0]
    turn[id] = [x, y, z + amount * lean(delay) * (1 - own)]
  }
  return { ...key, turn }
}
export function setHold(c: Clip, hand: Hand, hold?: HandHold): Clip {
  const { handHolds, ...free } = c
  if (hold) return { ...free, handHolds: { ...handHolds, [hand]: hold } }
  const rest = { ...handHolds }
  delete rest[hand]
  return Object.keys(rest).length ? { ...free, handHolds: rest } : free
}

export function heldAt(c: Clip, hand: Hand, frame: number) {
  const hold = c.handHolds?.[hand]
  return hold && hold.start <= frame && frame <= hold.last ? hold : undefined
}

// Use the displayed fingertip, including reach limits. solve adds moves in world space
// after carrying the arm with the torso, so store the difference in torso axes.
export function handOffset(w: Walk, ends: ReturnType<typeof endpoints>, key: Keyframe, hand: Hand, point: Vector3) {
  const neutral = solve(w, ends, { ...key, stretch: 1, move: { ...key.move, [hand]: undefined } })
  const rotation = new Quaternion().setFromEuler(new Euler(...(key.turn.Body ?? [0, 0, 0])))
  return point.clone().sub(neutral.points[hand]!).applyQuaternion(rotation.invert()).toArray()
}

function holdWeight(c: Clip, hand: Hand, hold: HandHold, frame: number) {
  const { start, last } = hold
  if (frame >= start && frame <= last) return 1
  // Ease into and out of the hold, reaching the neighbouring authored pose unchanged.
  const keys = rowKeys(c, hand)
  const before = keys.findLast(k => k.frame < start)?.frame ?? 0
  const after = keys.find(k => k.frame > last)?.frame ?? 23
  let gap = frame < start ? (start - frame) / Math.min(4, start - before) : (frame - last) / Math.min(4, after - last)
  if (c.loop && start === 0 && last < 23) {
    const prev = keys.findLast(k => k.frame < 23)?.frame ?? 0
    gap = Math.min(gap, (24 - frame) / Math.min(4, 24 - prev))
  }
  if (c.loop && last === 23 && start > 0) {
    const next = keys.find(k => k.frame > 0)?.frame ?? 23
    gap = Math.min(gap, (frame + 1) / Math.min(4, next + 1))
  }
  if (gap >= 1) return 0
  return 1 - gap * gap * (3 - 2 * gap)
}

// Stretch carries the shoulder with the skin. Counter that shift for a point fixed to the rigid torso.
function shoulderShift(w: Walk, hand: Hand, height: number) {
  const arm = new Vector3(...w.rest[hand === 'ElbowL' ? 'ArmL' : 'ArmR'])
  arm.y -= (w.rest.HipL[1] + w.rest.HipR[1]) / 2
  return arm.clone().multiply(stretchScale(height)).sub(arm)
}

export function poseAt(w: Walk, c: Clip, frame: number) {
  const key = freePose(w, c, frame)
  if (!c.handHolds || w.quadruped) return key
  const move = { ...key.move }
  for (const hand of hands) {
    const hold = c.handHolds[hand]
    if (!hold) continue
    const weight = holdWeight(c, hand, hold, frame)
    if (!weight) continue
    const target = new Vector3(...hold.offset)
    if (key.stretch && key.stretch !== 1) target.sub(shoulderShift(w, hand, key.stretch))
    target.applyEuler(new Euler(...(key.turn.Body ?? [0, 0, 0])))
    move[hand] = weight === 1 ? target.toArray() : new Vector3(...(move[hand] ?? [0, 0, 0])).lerp(target, weight).toArray()
  }
  return { ...key, move }
}
// The pose to edit at this cut. Between two poses it keeps the lean that is on screen.
export function editable(w: Walk, c: Clip, frame: number, grabbed?: Handle) {
  const key = samplePose(c, frame)
  const shown = poseAt(w, c, frame)
  const turn = { ...key.turn }
  for (const id of ['Body', 'Head'] as const)
    if (shown.turn[id] && (id === grabbed || key.move[id] || key.turn[id])) turn[id] = shown.turn[id]
  if (!c.handHolds || w.quadruped) return { ...key, turn }
  // A new pose here ends the easing around a hold, so it has to keep the hand where it is on screen.
  // Inside the hold the authored position stays hidden.
  const move = { ...key.move }
  for (const hand of hands) if (!heldAt(c, hand, frame) && shown.move[hand]) move[hand] = shown.move[hand]
  return { ...key, move, turn }
}
export function solve(w: Walk, ends: ReturnType<typeof endpoints>, key: Keyframe) {
  const rest = (j: Joint) => new Vector3(...w.rest[j])
  const move = (id: Handle) => new Vector3(...(key.move[id] ?? [0, 0, 0]))
  const turn = (id: Handle) => new Quaternion().setFromEuler(new Euler(...(key.turn[id] ?? [0, 0, 0])))
  const body = transform(rest('Body'), rest('Body').add(move('Body')), turn('Body'))
  // Compress around the hips so the wider torso clears the boots. Neck and shoulders move with the surface,
  // but the head, hands and feet keep their size.
  const height = key.stretch ?? 1
  const scale = stretchScale(height)
  const pivot = rest('Body').setY((w.rest.HipL[1] + w.rest.HipR[1]) / 2)
  const shift = pivot.clone().sub(pivot.multiply(scale))
  const deform = new Matrix4().makeScale(scale.x, height, scale.z).setPosition(shift)
  const shape = height === 1 ? body : body.clone().multiply(deform)
  const neck = rest('Head').applyMatrix4(deform).add(move('Head'))
  // Tail and arms keep their size and pose, and move with the point where they join the torso.
  const carried = (j: Joint) => {
    const d = rest(j).applyMatrix4(deform).sub(rest(j))
    return body.clone().multiply(new Matrix4().makeTranslation(d.x, d.y, d.z))
  }
  const head = body.clone().multiply(transform(rest('Head'), neck, turn('Head')))
  const matrices: Record<Joint, Matrix4> = {
    ...Object.fromEntries(
      limbs.flatMap(([a, b]) => [
        [a, body],
        [b, body]
      ])
    ),
    Body: shape,
    Tail: height === 1 ? body : carried('Tail'),
    Hem: shape,
    Head: head
  } as Record<Joint, Matrix4>
  if (key.tailBehind && key.turn.Body) {
    // Counter the swing at the hips. Turning at the tail joint alone would still carry its base in front.
    const undo = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -key.turn.Body[1])
    matrices.Tail = matrices.Tail.clone().multiply(transform(rest('Body'), rest('Body'), undo))
  }
  if (key.tailTurn || key.tailLift) {
    // Multiply before dividing. The other order rounds differently and changes the bytes of older exports.
    const rad = (degrees = 0) => (degrees * Math.PI) / 180
    const rotate = new Quaternion().setFromEuler(new Euler(rad(key.tailLift), rad(key.tailTurn), 0))
    matrices.Tail = matrices.Tail.clone().multiply(transform(rest('Tail'), rest('Tail'), rotate))
  }
  const crown = Math.max(rest('Head').y, ...ends.filter((o) => w.links[o.key] === 'Head').map((o) => o.top))
  const points: Partial<Record<Joint, Vector3>> = {
    Body: rest('Body').applyMatrix4(shape),
    Head: rest('Head').setY(crown).applyMatrix4(head)
  }
  for (const [upper, id] of limbs) {
    const leg = foot(w, id)
    const root = rest(upper),
      elbow = rest(id),
      torso = leg || height === 1 ? body : carried(upper),
      base = root.clone().applyMatrix4(torso)
    const tip = jointTip(w, ends, id)?.clone() ?? elbow.clone().lerp(root, -0.6)
    if (leg) tip.setY(Math.max(0.01, tip.y * 0.5))
    const target = leg ? tip.clone() : tip.clone().applyMatrix4(torso)
    target.add(move(id))
    const a = root.distanceTo(elbow),
      b = elbow.distanceTo(tip)
    const line = target.clone().sub(base)
    const d = Math.max(1e-6, Math.abs(a - b), Math.min(a + b, line.length()))
    if (!line.lengthSq()) line.set(0, -1, 0)
    line.normalize()
    const along = (a * a - b * b + d * d) / (2 * d)
    const bend = Math.sqrt(Math.max(0, a * a - along * along))
    const side = id.endsWith('L') ? -1 : 1
    // Bend knees forward and elbows away from the ribs. The boot stays flat on the floor.
    const pole = new Vector3(leg ? 0 : side * 0.8, 0, id.startsWith('Knee') ? 1 : -1).projectOnPlane(line).normalize()
    const middle = base.clone().addScaledVector(line, along).addScaledVector(pole, bend)
    const end = leg ? target : base.clone().addScaledVector(line, d)
    const align = (a: Vector3, b: Vector3) => new Quaternion().setFromUnitVectors(a.normalize(), b.normalize())
    const unchanged = tip.clone().applyMatrix4(torso).distanceToSquared(target) < 1e-12
    const rotation = unchanged ? turn('Body') : align(elbow.clone().sub(root), middle.clone().sub(base))
    matrices[upper] = transform(root, base, rotation)
    const lower = leg
      ? new Quaternion()
      : unchanged
        ? turn('Body')
        : align(tip.clone().sub(elbow), end.clone().sub(middle))
    matrices[id] = transform(tip, end, turn(id).multiply(lower))
    points[upper] = base
    points[id] = end
  }
  return { matrices, points, body, scale }
}
