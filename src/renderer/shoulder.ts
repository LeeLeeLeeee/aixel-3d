import { Box3, Mesh, Ray, Vector3 } from 'three'
import { frames, type Joint, type Walk } from '../shared/walk'
import { newClip } from '../shared/gesture'
import { endpoints, poseAt, solve } from '../shared/solve'
import type { Model } from '../shared/studio'
import { surface, touches } from './inspect'
import { firstWalk, fitPreset, rig, type Issue } from './pose'

export const arms = ['ArmR', 'ArmL'] as const satisfies readonly Joint[]
export type Arm = (typeof arms)[number]
export type Request = Pick<Model, 'bytes' | 'parts'> & { edits: Model['draft']['edits']; walk: Walk; placed: Arm[] }
export type Result = { walk: Walk; affected: Arm[]; reason?: string }

type Shell = ReturnType<typeof surface>
// Integrate shared lengths along X. Only the overlapping YZ rectangle needs sampling.
function overlapCenter(a: Shell, b: Shell, steps = 32): Vector3 | undefined {
  const span = a.box.clone().intersect(b.box)
  if (span.isEmpty()) return
  const size = span.getSize(new Vector3())
  if (!size.x || !size.y || !size.z) return
  const ray = new Ray(new Vector3(), new Vector3(1, 0, 0))
  const point = new Vector3()
  function crossings(faces: Shell['faces'], z: number) {
    const xs: number[] = []
    for (const { box, tri } of faces) {
      if (z < box.min.z || z > box.max.z) continue
      if (ray.intersectTriangle(tri.a, tri.b, tri.c, false, point)) xs.push(point.x)
    }
    // Adjacent triangles can share the same crossing on their diagonal.
    return xs.sort((x, y) => x - y).filter((x, i) => !i || x !== xs[i - 1])
  }
  const center = new Vector3()
  let weight = 0
  for (let j = 0; j < steps; j++) {
    const y = span.min.y + ((j + 0.5) * size.y) / steps
    const row = (s: Shell) => s.faces.filter(({ box }) => box.min.y <= y && y <= box.max.y)
    const left = row(a),
      right = row(b)
    for (let k = 0; k < steps; k++) {
      const z = span.min.z + ((k + 0.5) * size.z) / steps
      ray.origin.set(Math.min(a.box.min.x, b.box.min.x) - 1, y, z)
      const l = crossings(left, z),
        r = crossings(right, z)
      for (let i = 0; i + 1 < l.length; i += 2) {
        for (let t = 0; t + 1 < r.length; t += 2) {
          const lo = Math.max(l[i], r[t]),
            hi = Math.min(l[i + 1], r[t + 1])
          if (hi <= lo) continue
          center.addScaledVector(point.set((lo + hi) / 2, y, z), hi - lo)
          weight += hi - lo
        }
      }
    }
  }
  if (weight) return center.divideScalar(weight)
  // A sleeve that barely touches can slip between the samples.
  if (steps === 32 && touches(a, b)) return overlapCenter(a, b, 256)
}

// Leave the shoulders the user has already placed.
export function buildWalk(
  meshes: Mesh[],
  parts: Model['parts'],
  initial: Walk,
  edits: Model['draft']['edits'] = {},
  placed: Arm[] = []
): Result {
  const skeleton = rig(meshes)
  const ends = endpoints(meshes.map((m) => ({ name: m.name, box: new Box3().setFromObject(m, true) })))
  const walk = firstWalk(initial, skeleton.check)
  const original: Result = { walk, affected: [] }
  const roots = parts.filter((p) => p.shape?.parent === 0)
  const body = roots.find((p) => /몸|우비|코트|상의|옷/.test(p.shape?.group || p.name))
  const torso = meshes.find((m) => m.name === body?.key)
  if (!torso || !['Body', 'Hem'].includes(walk.links[torso.name])) return original
  const shells = [torso, ...meshes.filter((m) => m !== torso && ['Body', 'Hem'].includes(walk.links[m.name]))]
  const sleeves = arms.map((arm) => ({ arm, pieces: meshes.filter((m) => walk.links[m.name] === arm) }))
  function test(w: Walk, kind: '손 흔들기' | '휘두르기' | '걷기') {
    const fit =
      kind === '걷기'
        ? undefined
        : fitPreset(w, ends, skeleton, kind, newClip(kind === '휘두르기' ? '공격' : kind))
    const issues = fit?.issues ?? skeleton.check(w)
    const gaps = new Set<Arm>()
    skeleton.pose(w)
    for (let n = 0; n < frames; n++) {
      const matrices = fit && solve(w, ends, poseAt(w, fit.best, n, ends)).matrices
      if (!fit) skeleton.pose(w, n / frames)
      const cache = new Map<Mesh, Shell>()
      function at(m: Mesh) {
        const cached = cache.get(m)
        if (cached) return cached
        if (matrices) m.matrixWorld.copy(matrices[w.links[m.name]])
        else m.updateMatrixWorld(true)
        const s = surface(m)
        cache.set(m, s)
        return s
      }
      for (const { arm, pieces } of sleeves) {
        if (gaps.has(arm) || !pieces.length) continue
        if (!pieces.some((m) => shells.some((s) => touches(at(m), at(s))))) gaps.add(arm)
      }
    }
    return { gaps, issues, power: fit?.amount ?? 1 }
  }
  const kinds = ['손 흔들기', '휘두르기', '걷기'] as const
  const before = [test(walk, kinds[0]), test(walk, kinds[1])]
  const separated = arms.filter((arm) => !placed.includes(arm) && before.some((t) => t.gaps.has(arm)))
  if (!separated.length) return original
  skeleton.pose(walk)
  for (const m of meshes) m.updateMatrixWorld(true)
  const centers = new Map<Arm, Vector3>()
  for (const arm of separated) {
    const root = roots.find((p) => walk.links[p.key] === arm)
    const sleeve = meshes.find((m) => m.name === root?.key)
    const center = sleeve && overlapCenter(surface(sleeve), surface(torso))
    if (center) centers.set(arm, center)
  }
  // An arm that is already apart at rest has nowhere to move. The other one can still be fixed.
  const affected = [...centers.keys()]
  if (!affected.length) return original
  before.push(test(walk, '걷기'))
  const same = (a: Issue, b: Issue) => a.frame === b.frame && a.text === b.text && a.key === b.key
  function rejection(candidate: Walk) {
    for (const [i, kind] of kinds.entries()) {
      const { gaps, issues, power } = test(candidate, kind)
      const alarm = issues.find((a) => !before[i].issues.some((b) => same(a, b)))
      const part = parts.find((p) => p.key === alarm?.key)
      const name = part ? '‘' + (edits[part.key]?.label ?? part.name) + '’ 부위가 ' : ''
      if (alarm?.text === '머리 뚫림') return '옮기면 ' + name + '머리에 닿아 그대로 뒀어요'
      if (alarm?.text === '몸 뚫림') return '옮기면 ' + name + '몸에 닿아 그대로 뒀어요'
      if (alarm?.text === '옷 뚫림') return '옮기면 ' + name + '옷을 뚫어 그대로 뒀어요'
      if (alarm) return '옮기면 ‘' + alarm.text + '’ 경고가 생겨 그대로 뒀어요'
      if (power < before[i].power) return '옮기면 동작이 작아져 그대로 뒀어요'
      if (affected.some((arm) => gaps.has(arm))) return '옮겨도 틈이 남아 그대로 뒀어요'
    }
    return ''
  }
  let reason = ''
  for (const fraction of [0.25, 1]) {
    const rest = { ...walk.rest }
    for (const [arm, center] of centers) {
      const old = walk.rest[arm]
      rest[arm] = new Vector3(...old).lerp(center, fraction).toArray()
      if (fraction === 1) rest[arm][1] = (old[1] + center.y) / 2
    }
    const candidate = { ...walk, rest }
    reason = rejection(candidate)
    if (!reason) return { walk: candidate, affected }
  }
  return { walk, affected, reason }
}
