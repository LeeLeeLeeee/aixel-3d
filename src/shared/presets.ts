import { Euler, Vector3 } from 'three'
import { standingKey, type Clip, type Item } from './gesture'
import type { endpoints } from './solve'
import type { Walk } from './walk'

function swing(clip: Clip, w: Walk, ends: ReturnType<typeof endpoints>, item?: Item, amount = 1): Clip {
  const hasTail = Object.values(w.links).includes('Tail')
  const right = item?.hand !== 'left'
  const side = right ? 1 : -1
  const arm = right ? 'ElbowR' : 'ElbowL'
  const shoulder = new Vector3(...w.rest[right ? 'ArmR' : 'ArmL'])
  const elbow = new Vector3(...w.rest[arm])
  const tip = ends.find((o) => w.links[o.key] === arm)?.point ?? elbow.clone().lerp(shoulder, -0.6)
  const length = shoulder.distanceTo(elbow) + elbow.distanceTo(tip)
  const up = item && item.grip[1] > 0 ? -1 : 1
  const step = w.rest.Body[1] * (0.4 + 0.6 * amount)
  const reach = (up * Math.PI) / 2 - (item?.turn[0] ?? Math.PI / 2)
  function key(
    frame: number,
    x: number,
    y: number,
    z: number,
    pitch: number,
    twist: number,
    wrist: number,
    stretch: number,
    forward: number,
    foot: number,
    quarterTurn = 0
  ) {
    const k = standingKey(frame)
    k.turn.Body = [pitch * amount, twist * side * (0.9 + 0.1 * amount), 0]
    if (hasTail) k.tailBehind = true
    k.turn.Head = [-pitch * amount * 0.65, -twist * side * (0.9 + 0.1 * amount) * 0.93, 0]
    k.move.Body = [0, 0.024 * w.rest.Body[1] * Math.abs(twist), step * forward]
    k.move[right ? 'KneeR' : 'KneeL'] = [0, 0, step * foot]
    k.move[arm] = shoulder
      .clone()
      .sub(tip)
      .applyEuler(new Euler(...k.turn.Body))
      .addScaledVector(new Vector3(x * side, y, z).normalize(), length * 1.02)
      .toArray()
    k.turn[arm] = [wrist, 0, frame === 7 ? -up * side * 0.64 : frame === 9 ? -up * side * 0.32 : 0]
    k.quarterTurn = quarterTurn
    k.stretch = 1 + (stretch - 1) * amount
    return k
  }
  const hit = key(11, -0.085, 0.01, 1, 0.06, -1.43, reach, 1.05, 0.3, 0.59, 28)
  return {
    ...clip,
    prepare: 320,
    peak: 160,
    recover: 440,
    strike: hit.frame,
    pace: 'normal',
    item: item
      ? { ...item, hand: right ? 'right' : 'left', start: 0, release: 23, tail: 0, carry: false, pair: false }
      : null,
    keys: [
      standingKey(0),
      key(7, 1, 0.64, -0.08, -0.1, 0.34, up === 1 ? -0.77 : -2.93, 0.96, -0.15, 0),
      key(9, 0.92, 0.4, 0.62, 0, -0.26, up === 1 ? -0.37 : -2.45, 1.03, 0.015, 0.13, 13),
      hit,
      { ...hit, frame: 13 },
      key(16, -0.55, -0.31, 0.95, 0.1, -1.5, reach + 0.28, 1.02, 0.21, 0.48, 14),
      key(19, 0.38, -0.54, 0.82, 0.04, -0.66, reach * 0.62, 1, 0.12, 0.33, 6),
      standingKey(23)
    ]
  }
}

export { templates } from './gesture'
export type Template = NonNullable<Clip['basis']>

export function preset(
  kind: Template,
  base: Clip,
  w: Walk,
  ends: ReturnType<typeof endpoints>,
  item?: Item,
  power = 1
): Clip {
  const clip = { ...base, basis: kind }
  if (kind === '휘두르기') return swing(clip, w, ends, item, power)
  const h = w.rest.Body[1]
  const still = standingKey(0)
  const last = standingKey(23)
  const closed = { start: 2, last: 13, closed: true, smile: false, surprise: false }
  function raise(frame: number, out: number, up: number, front: number, turn: [number, number, number] = [0, 0, 0]) {
    const key = standingKey(frame)
    key.turn.Body = turn
    if (w.quadruped) return key
    for (const side of ['L', 'R'] as const) {
      const hand = ('Elbow' + side) as 'ElbowL' | 'ElbowR'
      const shoulder = new Vector3(...w.rest[side === 'L' ? 'ArmL' : 'ArmR'])
      const elbow = new Vector3(...w.rest[hand])
      const tip = ends.find((o) => w.links[o.key] === hand)?.point ?? elbow.clone().lerp(shoulder, -0.6)
      const length = shoulder.distanceTo(elbow) + elbow.distanceTo(tip)
      key.move[hand] = shoulder
        .sub(tip)
        .applyEuler(new Euler(...turn))
        .addScaledVector(new Vector3(side === 'L' ? -out : out, up, front).normalize(), length)
        .toArray()
    }
    return key
  }
  if (kind === '손 흔들기') {
    const right = item ? item.hand === 'left' : w.rest.Tail[0] <= 0
    const side = right ? 1 : -1
    const behind = ends.some((o) => w.links[o.key] === 'Tail' && side * o.point.x > h * 0.8 && o.point.y > h)
    function wave(n: number, out: number) {
      const key = raise(n, out, 1, 0.18, [0, 0, side * 0.405 * power])
      key.turn.Head = [0, 0, side * (0.46 - 0.28 * power)]
      if (behind) key.tailTurn = side * 116
      key.quarterTurn = -12
      key.move.Head = [-side * 0.2 * h, -0.085 * h, 0]
      key.move.Body = [0, 0.036 * h * power, 0]
      delete key.move[right ? 'ElbowL' : 'ElbowR']
      return key
    }
    return {
      ...clip,
      prepare: 340,
      peak: 360,
      recover: 420,
      expression: { ...closed, start: 1, last: 23, closed: false, smile: true },
      keys: [still, wave(5, 0.94), wave(8, 0.28), wave(11, 0.74), wave(13, 0.74), wave(16, 0.28), wave(19, 0.94), last]
    }
  }
  if (kind === '폴짝' || kind === '옆뷰 점프') {
    function crouch(n: number) {
      const c = raise(n, 0.48, -1, -0.12)
      c.stretch = 1 - 0.22 * power
      c.turn.Body = [0.09 * power, 0, 0]
      c.turn.Head = [-0.21 * power, 0, 0]
      c.move.Body = [0, -0.015 * h * power, 0]
      return c
    }
    if (kind === '옆뷰 점프' && !w.quadruped) {
      // Travel height and timing belong to the game. Only tuck the legs relative to the hips.
      const step = h * 0.84 * power
      const rise = raise(4, 1, 0.65, 0.7, [0.13 * power, 0, 0])
      rise.stretch = 1 + 0.09 * power
      rise.move.KneeL = [0, 0.17 * step, -0.4 * step]
      rise.move.KneeR = [0, 0.22 * step, 0.3 * step]
      rise.turn.KneeL = [0.32 * power, 0, 0]
      rise.turn.Head = [-0.3, 0, 0]
      rise.tailLift = -16
      const tuck = raise(10, 1, 0.55, 0.25)
      tuck.stretch = 0.94
      tuck.move.KneeL = [0, 0.155 * step, -0.32 * step]
      tuck.move.KneeR = [0, 0.25 * step, 0.46 * step]
      tuck.turn.KneeR = [-0.24 * power, 0, 0]
      const reach = raise(19, 0.8, -0.3, -0.6, [-0.15, 0, 0])
      reach.move.KneeL = [0, 0.175 * step, 0.47 * step]
      reach.move.KneeR = [0, 0.065 * step, -0.22 * step]
      reach.turn.KneeL = [-0.3 * power, 0, 0]
      reach.turn.Head = [0.26, 0, 0]
      reach.tailLift = 18
      const land = raise(22, 0.48, -1, -0.12)
      land.turn.Head = [-0.21 * power, 0, 0]
      land.stretch = 0.97
      land.turn.Body = [0, 0, 0]
      return {
        ...clip,
        prepare: 300,
        peak: 280,
        recover: 380,
        expression: { ...closed, start: 6, last: 17, closed: false, surprise: true },
        keys: [still, rise, tuck, { ...tuck, frame: 13 }, reach, { ...reach, frame: 21 }, land, last]
      }
    }
    const high = raise(10, 1.1, 0.58, 0.26)
    const lift = kind === '옆뷰 점프' ? 0 : h * 0.65
    high.move.Body = [0, lift, 0]
    high.move.KneeL = high.move.KneeR = [0, lift, 0]
    if (w.quadruped) high.move.ElbowL = high.move.ElbowR = [0, lift, 0]
    high.turn.Head = [-0.13, 0, 0]
    high.stretch = 1 + 0.1 * power
    high.ease = 'slow'
    const launch = crouch(5)
    launch.ease = 'quick'
    return {
      ...clip,
      prepare: 300,
      peak: 280,
      recover: 380,
      expression: { ...closed, start: 6, last: 17, closed: false, surprise: true },
      keys: [still, launch, high, { ...high, frame: 13 }, crouch(18), last]
    }
  }
  if (kind === '맞기') {
    const hit = raise(4, 1, 0.27, 0.12, [-0.67 * power, 0.25 * power, -0.13 * power])
    hit.turn.Head = [-0.12, 0, 0.17]
    hit.move.Body = [0, h * 0.055 * power, -h * 0.08 * power]
    hit.move.Head = [0, 0, -0.16 * h * (1 - power)]
    hit.stretch = 1 + 0.03 * power
    const recover = standingKey(18)
    recover.turn.Body = [0.1 * power, 0, 0]
    recover.turn.Head = [0.15, 0, 0]
    return {
      ...clip,
      prepare: 190,
      peak: 240,
      recover: 300,
      expression: closed,
      keys: [{ ...still, ease: 'quick' }, hit, { ...hit, frame: 10 }, recover, last]
    }
  }

  const stagger = standingKey(5)
  stagger.turn.Head = [0.22, 0, 0]
  stagger.stretch = 1 - 0.12 * power
  const keys = [still, stagger]
  if (w.quadruped) {
    // Roll the torso, head and all four foot targets together onto the left flank.
    const pivot = new Vector3(...w.rest.Body)
    const legs = ['ElbowL', 'ElbowR', 'KneeL', 'KneeR'] as const
    const support = ends.filter((o) => legs.some((id) => w.links[o.key] === id))
    for (const [frame, angle] of [
      [9, 0.33],
      [10, 0.65],
      [11, 1.03],
      [12, 1.4],
      [13, Math.PI / 2],
      [23, Math.PI / 2]
    ]) {
      const k = standingKey(frame)
      const sin = Math.sin(angle)
      const pitch = -0.2 * sin
      const rotation = new Euler(pitch, 0, angle)
      const low = Math.min(
        ...support.map((o) => new Vector3(o.left, o.base.y, o.back).sub(pivot).applyEuler(rotation).y),
        -h * 0.7
      )
      const offset = new Vector3(-0.45 * h * sin, -pivot.y - low, 0)
      k.turn.Body = [pitch, 0, angle]
      k.move.Body = offset.toArray()
      for (const leg of legs) {
        const tip = support.find((o) => w.links[o.key] === leg)?.point.clone() ?? new Vector3(...w.rest[leg])
        tip.y = Math.max(0.01, tip.y * 0.5)
        k.move[leg] = tip.clone().sub(pivot).applyEuler(rotation).add(pivot).add(offset).sub(tip).toArray()
        k.turn[leg] = [pitch, 0, angle]
      }
      keys.push(k)
    }
    return {
      ...clip,
      prepare: 350,
      peak: 300,
      recover: 240,
      expression: { ...closed, last: 23, openMouth: true },
      keys
    }
  }
  // Tip back around the heels. The boots use world coordinates, so rotate their targets too.
  const feet = ends.filter((o) => w.links[o.key] === 'KneeL' || w.links[o.key] === 'KneeR')
  for (const frame of [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 23]) {
    const a = {
      7: 0.08,
      8: 0.19,
      9: 0.35,
      10: 0.56,
      11: 0.84,
      12: 1.15,
      13: 1.43,
      14: 1.36,
      15: 1.32,
      16: 1.38,
      17: 1.43,
      23: 1.43
    }[frame]!
    const key = raise(frame, 0.86, -0.46, 0.15)
    const sin = Math.sin(a),
      cos = Math.cos(a)
    const lift = -Math.min(0, ...feet.map((o) => o.base.y * cos + o.back * sin))
    key.move.Body = [0, h * (cos - 1) + lift, -h * sin]
    key.turn.Body = [-a, 0, 0]
    key.turn.Head = [a * 0.22, 0.22, 0]
    if (kind === '옆뷰 쓰러지기') {
      key.tailTurn = Math.min(1, a * 2) * (w.rest.Tail[0] > 0 ? -115 : 115)
      key.turn.Head = [a * 0.06, 0.22, 0]
    }
    for (const leg of ['KneeL', 'KneeR'] as const) {
      const tip = feet.find((o) => w.links[o.key] === leg)?.point.clone() ?? new Vector3(...w.rest[leg])
      tip.y = Math.max(0.01, tip.y * 0.5)
      key.move[leg] = [0, tip.y * (cos - 1) + tip.z * sin + lift, -tip.y * sin + tip.z * (cos - 1)]
      key.turn[leg] = [-a, 0, 0]
    }
    keys.push(key)
  }
  return { ...clip, prepare: 350, peak: 300, recover: 240, expression: { ...closed, last: 23, openMouth: true }, keys }
}
