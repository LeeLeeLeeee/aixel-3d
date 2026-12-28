import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import { z } from 'zod'
import { family } from './shapes'
import type { Part, Edits } from './studio'

export const joints = [
  'Body',
  'Head',
  'Tail',
  'Hem',
  'ArmL',
  'ElbowL',
  'ArmR',
  'ElbowR',
  'HipL',
  'KneeL',
  'HipR',
  'KneeR'
] as const
export type Joint = (typeof joints)[number]
export const parent: Partial<Record<Joint, Joint>> = {
  Head: 'Body',
  Tail: 'Body',
  Hem: 'Body',
  ArmL: 'Body',
  ArmR: 'Body',
  ElbowL: 'ArmL',
  ElbowR: 'ArmR',
  HipL: 'Body',
  HipR: 'Body',
  KneeL: 'HipL',
  KneeR: 'HipR'
}
const point = z.tuple([z.number(), z.number(), z.number()])
const partKey = z.string().regex(/^Part_\d+$/)
export const walk = z.object({
  quadruped: z.literal(true).optional(),
  hop: z.object({
    size: z.number().positive(),
    height: z.number().min(0.05).max(0.45),
    squash: z.number().min(0).max(0.25),
    front: z.int().min(0).max(3)
  }).optional(),
  rest: z.record(z.enum(joints), point),
  links: z.record(partKey, z.enum(joints)),
  handTips: z.object({ ElbowL: partKey.optional(), ElbowR: partKey.optional() }).optional(),
  stride: z.number().min(0.1).max(2),
  rate: z.number().min(1).max(4),
  armSpread: z.number().min(0).max(0.3).optional(),
  swing: z.number().min(0).max(1.2),
  rise: z.number().min(0).max(0.3),
  sway: z.number().min(0).max(0.22),
  follow: z.number().min(0).max(1.5),
  hemFollow: z.number().positive().max(1).optional(),
  flare: z.number().min(0).max(0.6)
})
export type Walk = z.infer<typeof walk>
export const frames = 24
export const sides = ['L', 'R'] as const
const paw = /발(?!톱|가락)|다리/
// Offer this only after joint inference failed. A missing arm or head alone isn't a reason to replace legs.
export function suggestHop(parts: Part[], edits: Edits): Walk | undefined {
  if (!parts.length || parts.some((p) => !p.shape || /다리|장화|신발|구두|부츠|[왼오앞뒷뒤].*발$/.test(p.shape.group || p.name))) return
  const poses = parts.map((p) => edits[p.key]?.pose ?? p.shape!)
  // A toe or a ring often lies on its side, so take the height it has after turning.
  const spans = poses.map(({ at, size, turn = [0, 0, 0] }) => {
    const [x, y, z] = turn.map((a) => (a * Math.PI) / 180)
    const m = new Matrix4().makeRotationFromEuler(new Euler(x, y, z)).elements
    const half = (Math.abs(m[1]) * size[0] + Math.abs(m[5]) * size[1] + Math.abs(m[9]) * size[2]) / 2
    return [at[1] - half, at[1] + half]
  })
  const bottom = Math.min(...spans.map((s) => s[0]))
  const top = Math.max(...spans.map((s) => s[1]))
  return walk.parse({
    hop: { size: top - bottom, height: 0.25, squash: 0.16, front: 0 },
    rest: Object.fromEntries(joints.map((j) => [j, [0, 0, 0]])),
    links: Object.fromEntries(parts.map((p) => [p.key, 'Body'])),
    stride: 1, rate: 4, swing: 0, rise: 0, sway: 0, follow: 0, flare: 0
  })
}

export function allowsProp(w: Walk) {
  return !!(w.quadruped || w.hop)
}

type Ends = readonly { key: string; point: Vector3 }[]

// Older rigs use the lowest linked part. Only pin the previous tip when a prop would move it.
function tipPart(w: Walk, ends: Ends, joint: Joint) {
  const key = joint === 'ElbowL' || joint === 'ElbowR' ? w.handTips?.[joint] : undefined
  return (key && w.links[key] === joint && ends.find(p => p.key === key)) || ends.find(p => w.links[p.key] === joint)
}

export function jointTip(w: Walk, ends: Ends, joint: Joint) {
  return tipPart(w, ends, joint)?.point
}

export function linkParts(w: Walk, keys: string[], joint: Joint, ends: Ends): Walk {
  const { handTips, ...base } = w
  const links = { ...w.links }
  for (const key of keys) links[key] = joint
  const tips: Walk['handTips'] = {}
  for (const hand of ['ElbowL', 'ElbowR'] as const) {
    // Keep a pinned hand while it is linked elsewhere, so linking it back restores the tip.
    const pinned = handTips?.[hand]
    if (pinned && links[pinned] !== hand) tips[hand] = pinned
    const before = tipPart(pinned && links[pinned] === hand ? { ...w, links } : w, ends, hand)
    if (!before || links[before.key] !== hand) continue
    // A piece coming from the same arm is a misplaced hand, not a prop.
    const arm = hand === 'ElbowL' ? 'ArmL' : 'ArmR'
    const attaching = joint === hand && !w.quadruped && keys.every(key => w.links[key] !== arm)
    if (!attaching && !pinned) continue
    const after = ends.find(p => links[p.key] === hand)
    if (after && !after.point.equals(before.point)) tips[hand] = before.key
  }
  return { ...base, links, ...(Object.keys(tips).length && { handTips: tips }) }
}

// A revision can renumber the hand, and a later one can give its old number to another part.
export function renewTips({ handTips, ...w }: Walk, parts: Part[], edits: Edits): Walk {
  const tips: Walk['handTips'] = {}
  const height = (p: Part) => (edits[p.key]?.pose ?? p.shape!).at[1]
  for (const hand of ['ElbowL', 'ElbowR'] as const) {
    const pinned = handTips?.[hand]
    if (!pinned) continue
    const key = parts.some(p => p.key === pinned)
      ? pinned
      : parts
          .filter(p => w.links[p.key] === hand && /손(?!잡이)|장갑|앞발|엄지/.test(p.shape?.group || p.name))
          .sort((a, b) => height(a) - height(b))[0]?.key
    if (key) tips[hand] = key
  }
  return { ...w, ...(Object.keys(tips).length && { handTips: tips }) }
}

export function suggest(
  parts: Part[],
  edits: Edits,
  contacts?: ReadonlyMap<string, string[]>,
  ends?: Ends
): Walk | undefined {
  const roots = parts.filter((p) => p.shape?.parent === 0)
  const label = (p: Part) => p.shape?.group || p.name
  const body = roots.find((p) => /몸|우비|코트|상의|옷/.test(label(p)))
  const head = roots.find((p) => /얼굴|머리/.test(label(p)))
  if (!body || !head) return
  const pose = (p: Part) => edits[p.key]?.pose ?? p.shape!
  const mid = pose(body)
  const tail = roots.find((p) => /꼬리/.test(label(p)))
  const rest: Walk['rest'] = {
    Tail: tail ? (pose(tail).at.map((v, i) => v * 0.58 + mid.at[i] * 0.42) as [number, number, number]) : [...mid.at],
    Hem: [mid.at[0], mid.at[1] - mid.size[1] * 0.5, mid.at[2]],
    Body: [...mid.at],
    Head: [pose(head).at[0], pose(head).at[1] - pose(head).size[1] * 0.4, pose(head).at[2]],
    ArmL: [0, 0, 0],
    ElbowL: [0, 0, 0],
    ArmR: [0, 0, 0],
    ElbowR: [0, 0, 0],
    HipL: [0, 0, 0],
    KneeL: [0, 0, 0],
    HipR: [0, 0, 0],
    KneeR: [0, 0, 0]
  }
  const links: Walk['links'] = {}
  for (const root of roots) {
    links[root.key] =
      root === tail
        ? 'Tail'
        : root === body && /우비|코트|옷|치마/.test(label(root) + root.name)
          ? 'Hem'
          : /얼굴|머리|모자|갓|귀|눈|코$|주둥이/.test(label(root))
            ? 'Head'
            : 'Body'
  }
  // A character standing on its hind paws has arms, and its front paws are hands.
  const four =
    !roots.some((p) => /팔|소매/.test(label(p))) &&
    roots.some((p) => /앞발|앞다리/.test(label(p))) &&
    roots.some((p) => /뒷발|뒷다리|뒤다리/.test(label(p)))
  for (const side of sides) {
    const which = roots.filter((p) => (side === 'L' ? /왼/ : /오른/).test(label(p)))
    if (four) {
      for (const front of [false, true]) {
        const leg = which.find((p) => (front ? /앞발|앞다리/ : /뒷발|뒷다리|뒤다리/).test(label(p)))
        if (!leg) return
        const upper = front ? (`Arm${side}` as const) : (`Hip${side}` as const)
        const lower = front ? (`Elbow${side}` as const) : (`Knee${side}` as const)
        const {
          at: [x, y, z],
          size
        } = pose(leg)
        rest[upper] = [x, y + size[1] * 0.37, z]
        const ankle = parts.find((p) => p.shape?.parent === leg.shape?.id && paw.test(p.name))
        rest[lower] = ankle ? [...pose(ankle).at] : [x, y * 0.55, z]
        links[leg.key] = ankle ? upper : lower
        if (ankle) links[ankle.key] = lower
      }
      continue
    }
    const foot =
      which.find((p) => /장화|신발|구두|(?<!앞)발$|부츠/.test(label(p))) ?? which.find((p) => /다리/.test(label(p)))
    const arm = which.find((p) => /팔|소매/.test(label(p)))
    if (!foot || !arm) return
    const a = pose(arm),
      f = pose(foot)
    rest[`Arm${side}`] = [a.at[0] * 0.88, a.at[1] + a.size[1] * 0.37, a.at[2]]
    rest[`Elbow${side}`] = [a.at[0], a.at[1] - a.size[1] * 0.12, a.at[2]]
    const height = Math.max(f.at[1] + f.size[1] * 0.75, mid.at[1] - mid.size[1] * 0.25)
    rest[`Hip${side}`] = [f.at[0], height, f.at[2]]
    rest[`Knee${side}`] = [f.at[0], height * 0.62, f.at[2]]
    for (const p of which) {
      const n = label(p)
      if (/팔|소매/.test(n)) links[p.key] = `Arm${side}`
      if (/손|장갑|앞발/.test(n)) links[p.key] = `Elbow${side}`
      if (/다리|바지/.test(n)) links[p.key] = `Hip${side}`
      if (p === foot || /장화|신발|구두|(?<!앞)발$|부츠/.test(n)) links[p.key] = `Knee${side}`
    }
  }
  // A leg left on the body would slide. Six-legged models stay props.
  if (four && roots.some((p) => links[p.key] === 'Body' && /(발|다리)$/.test(label(p)))) return
  let w = bind(
    {
      rest,
      links,
      armSpread: links[body.key] === 'Hem' ? 0.3 : 0,
      ...(four ? { quadruped: true as const } : {}),
      stride: four ? 0.55 : 0.78,
      rate: 2.5,
      swing: 0.56,
      rise: four ? 0.075 : 0.14,
      sway: four ? 0.06 : 0.11,
      follow: 1,
      flare: 0.28
    },
    parts
  )
  if (!contacts) return w
  const centers = ends ?? parts.map(p => ({ key: p.key, point: new Vector3(...pose(p).at) }))
    .sort((a, b) => a.point.y - b.point.y)
  for (const item of handOptions(w, parts, edits, contacts))
    if (item.isolated) w = linkParts(w, item.keys, item.hand, centers)
  // A whole sprout follows its stem.
  const shapes = parts.map((p) => p.shape!)
  const heads = new Set(parts.filter((p) => w.links[p.key] === 'Head').map((p) => p.key))
  let loose = roots
    .filter((r) => r !== body && w.links[r.key] === 'Body' && pose(r).at[1] > rest.Head[1])
    .map((r) => {
      const ids = family(shapes, r.shape!.id)
      return parts.filter((p) => ids.has(p.shape!.id)).map((p) => p.key)
    })
  const touching = (group: string[]) => group.flatMap((key) => contacts.get(key) ?? [])
  // A scarf or a strap also touches the head. Anything resting on the torso or a limb stays there.
  for (let count = -1; count !== loose.length; ) {
    count = loose.length
    const free = new Set([...heads, ...loose.flat()])
    loose = loose.filter((group) => touching(group).every((key) => free.has(key)))
  }
  for (const group of loose)
    if (touching(group).some((key) => heads.has(key))) for (const key of group) w.links[key] = 'Head'
  return w
}

// Only a loose group touching one hand alone is safe to infer. A shoulder bag
// can be closer to a hand than the torso, but its strap also touches clothing.
// Leave worn items and anything reaching past the middle of the body to the user:
// a small gap can hide the torso or the other hand from the contacts.
const worn = /가방|주머니|단추|끈|벨트|허리|목걸이/
export function handOptions(w: Walk, parts: Part[], edits: Edits, contacts: ReadonlyMap<string, string[]>) {
  if (w.hop || w.quadruped || parts.some((p) => !p.shape)) return []
  const roots = parts.filter((p) => p.shape?.parent === 0)
  const body = roots.find((p) => /몸|우비|코트|상의|옷/.test(p.shape?.group || p.name))
  if (!body) return []
  const shapes = parts.map((p) => p.shape!)
  const center = (p: Part) => edits[p.key]?.pose?.at ?? p.shape!.at
  return roots.flatMap((root) => {
    if (root === body || w.links[root.key] !== 'Body') return []
    const ids = family(shapes, root.shape!.id)
    const keys = parts.filter((p) => ids.has(p.shape!.id)).map((p) => p.key)
    if (keys.some((key) => w.links[key] !== 'Body')) return []
    const touching = new Set(keys.flatMap((key) => contacts.get(key) ?? []))
    const outside = parts.filter((p) => touching.has(p.key) && !ids.has(p.shape!.id))
    const position = new Vector3(...center(root))
    const middle = center(body)[0]
    const crosses = parts.some((p) => {
      if (!ids.has(p.shape!.id)) return false
      const { at, size, turn = [0, 0, 0] } = edits[p.key]?.pose ?? p.shape!
      const [x, y, z] = turn.map((a) => (a * Math.PI) / 180)
      const m = new Matrix4().makeRotationFromEuler(new Euler(x, y, z)).elements
      const half = (Math.abs(m[0]) * size[0] + Math.abs(m[4]) * size[1] + Math.abs(m[8]) * size[2]) / 2
      return (at[0] - middle) * (position.x - middle) <= 0 || Math.abs(at[0] - middle) < half
    })
    const distance = (p: Part) => position.distanceToSquared(new Vector3(...center(p)))
    return sides.flatMap((side) => {
      const hand = `Elbow${side}` as const
      const onHand = (p: Part) => w.links[p.key] === hand && /손|장갑|앞발|엄지/.test(p.shape?.group || p.name)
      if (!outside.some((p) => onHand(p) && distance(p) < distance(body))) return []
      const isolated = !crosses && !worn.test(root.shape!.group || root.name) && outside.every(onHand)
      return [{ root, keys, hand, isolated }]
    })
  })
}

// Preserve explicit assignments by key. New details follow their parent.
export function bind(w: Walk, parts: Part[]): Walk {
  const links: Walk['links'] = {}
  function joint(p: Part): Joint {
    if (w.links[p.key]) return w.links[p.key]
    const above = parts.find((q) => q.shape?.id === p.shape?.parent)
    const inherited = above ? joint(above) : 'Body'
    if ((inherited === 'ArmL' || inherited === 'ArmR') && /손|장갑|앞발|아래팔|소매 끝/.test(p.name))
      return inherited === 'ArmL' ? 'ElbowL' : 'ElbowR'
    // A remade leg can bring a paw with a new key.
    if (w.quadruped && paw.test(p.name)) return paws.find((q) => q.upper === inherited)?.lower ?? inherited
    return inherited
  }
  for (const p of parts) links[p.key] = joint(p)
  return { ...w, links }
}

// Keep the offset the user gave each joint from its suggested position.
export function reposition(w: Walk, before: { parts: Part[]; draft: { edits: Edits } }, parts: Part[], edits: Edits) {
  if (w.hop) return w.rest
  const old = suggest(before.parts, before.draft.edits)
  const next = suggest(parts, edits)
  if (!old || !next) return w.rest
  const rest = structuredClone(w.rest)
  for (const j of joints) {
    for (const i of [0, 1, 2]) rest[j][i] += next.rest[j][i] - old.rest[j][i]
  }
  return rest
}

// Fade the hem into the rigid torso. Both preview and glTF use these weights.
export function hemWeight(w: Walk, y: number) {
  const h = w.rest.Body[1] - w.rest.Hem[1]
  return h > 0 ? Math.min(1, Math.max(0, 1.35 - (y - w.rest.Hem[1]) / h)) : 0
}
// The fixed flare breathes with the step.
function hemFlare(w: Walk, phase: number) {
  return w.flare * (0.68 + 0.32 * Math.cos((phase % 1) * Math.PI * 2) ** 2)
}
export function fixedFlare(w: Walk, phase: number) {
  return Object.values(w.links).includes('Hem') ? hemFlare(w, phase) : 0
}
export function stepSize(w: Walk) {
  if (w.hop) return 0.3 * w.hop.size
  return (w.stride * (w.rest.HipL[1] + w.rest.HipR[1])) / 2
}
export function offset(w: Walk, j: Joint) {
  const p = parent[j]
  const v = new Vector3(...w.rest[j])
  return p ? v.sub(new Vector3(...w.rest[p])) : v
}

// One cycle advances two strides. Start a new contact every six frames, with
// three frames of overlap so there are always at least two paws on the ground.
export const paws = [
  { upper: 'HipL', lower: 'KneeL', name: '왼뒷발' },
  { upper: 'ArmL', lower: 'ElbowL', name: '왼앞발' },
  { upper: 'HipR', lower: 'KneeR', name: '오른뒷발' },
  { upper: 'ArmR', lower: 'ElbowR', name: '오른앞발' }
] as const
export const stance = 15 / frames

export function stretchScale(height: number) {
  const width = 1 / Math.sqrt(height)
  return new Vector3(width, height, width)
}

// Sample the same local joint tracks for playback and for glTF. +Z is forward.
export function sample(w: Walk, phase: number) {
  const t = phase % 1,
    angle = t * Math.PI * 2,
    step = stepSize(w)
  const height = (w.rest.HipL[1] + w.rest.HipR[1]) / 2
  const bounce = height * w.rise * Math.sin(angle) ** 2
  const sway = -height * w.sway * Math.sin(angle)
  const tracks = {} as Record<Joint, { position: Vector3; rotation: Quaternion; scale: Vector3; matrix: Matrix4 }>
  function pose(j: Joint, position: Vector3, pitch = 0, yaw = 0, roll = 0, scale = new Vector3(1, 1, 1)) {
    const rotation = new Quaternion().setFromEuler(new Euler(pitch, yaw, roll))
    const matrix = new Matrix4().compose(position, rotation, scale)
    const par = parent[j]
    if (par) matrix.premultiply(tracks[par].matrix)
    tracks[j] = { position, rotation, scale, matrix }
  }
  if (w.hop) {
    // One arc per cycle, with a short rest on the ground across the loop boundary.
    const { size, height, squash } = w.hop
    const lift = size * height * Math.max(0, 1 - ((t - 0.5) / 0.42) ** 2)
    // Compress on landing, stretch as the body leaves the floor, relax at the apex.
    const land = Math.max(0, 1 - Math.min(t, 1 - t) * 8)
    const launch = Math.max(0, 1 - Math.abs(t - 1 / 6) * 6)
    const scale = stretchScale(1 + squash * (0.65 * launch - land))
    pose('Body', new Vector3(0, lift, 0), 0, 0, 0, scale)
    for (const j of joints) if (j !== 'Body') pose(j, offset(w, j))
    return tracks
  }
  const lean = w.sway * Math.sin(angle) * 0.55
  const nod = w.quadruped ? -0.65 * w.rise * Math.sin(2 * angle) : 0
  pose('Body', offset(w, 'Body').add(new Vector3(sway, bounce, 0)), nod, 0, lean)
  const lag = angle - 0.85
  pose(
    'Head',
    offset(w, 'Head'),
    0.078 * w.follow * Math.sin(2 * lag),
    0.12 * w.follow * Math.cos(lag),
    0.09 * w.follow * Math.sin(lag)
  )
  pose('Tail', offset(w, 'Tail'), w.follow * (0.12 + 0.12 * Math.cos(2 * lag)), 0.33 * w.follow * Math.sin(lag), 0)
  const flare = w.hemFollow ? 0 : hemFlare(w, t)
  pose('Hem', offset(w, 'Hem'), 0, 0, 0, new Vector3(1 + flare * 0.36, 1, 1 + flare))
  if (w.quadruped) {
    for (const [i, { upper, lower }] of paws.entries()) {
      const u = (t + 1 - i / 4) % 1
      const r = Math.max(0, (u - stance) / (1 - stance))
      const lift = Math.sin(Math.PI * r) ** 2
      const z = step * (stance - 2 * u + 2 * r - Math.sin(2 * Math.PI * r) / Math.PI)
      const length = w.rest[upper][1] - w.rest[lower][1]
      const pivot = new Vector3(...w.rest[lower]).add(new Vector3(0, height * 0.265 * lift, z))
      const local = pivot.applyMatrix4(tracks.Body.matrix.clone().invert())
      const pitch = -Math.atan2(z, Math.max(length, 0.01))
      // Lift the haunch with the ankle so the upper leg never sticks through the pad.
      const ankle = offset(w, lower)
      const socket = local.sub(ankle.clone().applyEuler(new Euler(pitch, 0, 0)))
      pose(upper, socket, pitch)
      pose(lower, ankle)
      const paw = tracks[lower]
      // Curl the toes on lift-off and extend them just before landing.
      const curl = lift * (0.08 + 0.42 * Math.cos(Math.PI * r))
      paw.rotation
        .setFromRotationMatrix(tracks[upper].matrix)
        .invert()
        .multiply(new Quaternion().setFromEuler(new Euler(curl, 0, 0)))
      paw.matrix.compose(paw.position, paw.rotation, paw.scale).premultiply(tracks[upper].matrix)
    }
  } else
    for (const s of sides) {
      const u = (t + (s === 'L' ? 0 : 0.5)) % 1
      const c = Math.cos(2 * Math.PI * u)
      const lift = Math.max(0, -Math.sin(2 * Math.PI * u)) ** 2
      const arm = `Arm${s}` as const,
        elbow = `Elbow${s}` as const
      // Leave saved walks unchanged. Bring the arms back to rest when swing is zero.
      const spread = Math.min(w.armSpread ?? 0, w.swing) * Math.sign(w.rest[arm][0] - w.rest.Body[0])
      pose(arm, offset(w, arm), w.swing * c, 0, spread)
      pose(elbow, offset(w, elbow), -w.swing * (0.36 - 0.3 * c))
      const hip = `Hip${s}` as const,
        knee = `Knee${s}` as const
      // The planted sole moves back at the exact grid speed. The returning foot
      // starts and ends with the same velocity, and clears the floor in between.
      const z = step * (0.5 - 2 * u + (u > 0.5 ? 2 * (u * 2 - 1) - Math.sin((u * 2 - 1) * 2 * Math.PI) / Math.PI : 0))
      const pitch = -0.37 * c * w.stride - 0.34 * lift
      pose(hip, offset(w, hip), pitch)
      const pivot = new Vector3(...w.rest[knee]).add(new Vector3(0, height * 0.21 * lift, z))
      pose(knee, pivot.applyMatrix4(tracks[hip].matrix.clone().invert()))
      const foot = tracks[knee]
      foot.rotation
        .copy(tracks[hip].rotation)
        .invert()
        .multiply(tracks.Body.rotation.clone().invert())
        .multiply(new Quaternion().setFromEuler(new Euler(0.22 * lift, 0, 0)))
      foot.matrix.compose(foot.position, foot.rotation, foot.scale).premultiply(tracks[hip].matrix)
    }
  for (const j of joints) tracks[j].matrix.multiply(new Matrix4().makeTranslation(...w.rest[j]).invert())
  return tracks
}
