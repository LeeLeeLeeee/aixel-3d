import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import { z } from 'zod'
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
export const walk = z.object({
  rest: z.record(z.enum(joints), point),
  links: z.record(z.string().regex(/^Part_\d+$/), z.enum(joints)),
  stride: z.number().min(0.1).max(2),
  rate: z.number().min(1).max(4),
  armSpread: z.number().min(0).max(0.3).optional(),
  swing: z.number().min(0).max(1.2),
  rise: z.number().min(0).max(0.3),
  sway: z.number().min(0).max(0.22),
  follow: z.number().min(0).max(1.5),
  flare: z.number().min(0).max(0.6)
})
export type Walk = z.infer<typeof walk>
export const frames = 24
export const sides = ['L', 'R'] as const
export function suggest(parts: Part[], edits: Edits): Walk | undefined {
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
  for (const side of sides) {
    const which = roots.filter((p) => (side === 'L' ? /왼/ : /오른/).test(label(p)))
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
  return bind(
    {
      rest,
      links,
      armSpread: links[body.key] === 'Hem' ? 0.3 : 0,
      stride: 0.78,
      rate: 2.5,
      swing: 0.56,
      rise: 0.14,
      sway: 0.11,
      follow: 1,
      flare: 0.28
    },
    parts
  )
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
    return inherited
  }
  for (const p of parts) links[p.key] = joint(p)
  return { ...w, links }
}

// Keep the offset the user gave each joint from its suggested position.
export function reposition(w: Walk, before: { parts: Part[]; draft: { edits: Edits } }, parts: Part[], edits: Edits) {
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
export function stepSize(w: Walk) {
  return (w.stride * (w.rest.HipL[1] + w.rest.HipR[1])) / 2
}
export function offset(w: Walk, j: Joint) {
  const p = parent[j]
  const v = new Vector3(...w.rest[j])
  return p ? v.sub(new Vector3(...w.rest[p])) : v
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
  const lean = w.sway * Math.sin(angle) * 0.55
  pose('Body', offset(w, 'Body').add(new Vector3(sway, bounce, 0)), 0, 0, lean)
  const lag = angle - 0.85
  pose(
    'Head',
    offset(w, 'Head'),
    0.078 * w.follow * Math.sin(2 * lag),
    0.12 * w.follow * Math.cos(lag),
    0.09 * w.follow * Math.sin(lag)
  )
  pose('Tail', offset(w, 'Tail'), w.follow * (0.12 + 0.12 * Math.cos(2 * lag)), 0.33 * w.follow * Math.sin(lag), 0)
  const flare = w.flare * (0.68 + 0.32 * Math.cos(angle) ** 2)
  pose('Hem', offset(w, 'Hem'), 0, 0, 0, new Vector3(1 + flare * 0.36, 1, 1 + flare))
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
