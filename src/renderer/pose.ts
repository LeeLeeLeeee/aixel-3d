import { coatMotion, coatWeights } from '../shared/coat'
import { preset } from '../shared/presets'
import { solve, poseAt, type endpoints } from '../shared/solve'
import type { Clip, Item } from '../shared/gesture'
import { Box3, Mesh, Vector3, Matrix3, Matrix4 } from 'three'
import { fixedFlare, frames, hemWeight, sample, paws, stance, type Walk, type Joint } from '../shared/walk'
import { inside, surface, transformedSurface } from './inspect'

// Try the widest measured step first, with the least fabric expansion that clears all 24 poses.
export function firstWalk(w: Walk, check: (candidate: Walk, fit: 'stride') => Issue[]) {
  if (w.quadruped) return w
  const skirt = Object.values(w.links).includes('Hem')
  for (const stride of [1.16, 1.08, 1, 0.88, w.stride]) {
    for (const flare of skirt ? [w.flare, 0.42, 0.56] : [w.flare]) {
      const candidate = { ...w, stride, flare }
      if (!check(candidate, 'stride').length) return candidate
    }
  }
  return w
}

// A single unnamed torso can be a closed raincoat. Look for a broad rim near
// the knees enclosing both hips, not a round belly or an open cape.
function wrapsLegs(w: Walk, shell: ReturnType<typeof surface>) {
  const { box, vertices } = shell
  const size = box.getSize(new Vector3())
  const bottom = box.min.y
  if (w.quadruped || w.hop || bottom > Math.min(w.rest.KneeL[1], w.rest.KneeR[1]) + size.y * 0.1) return false
  const rim = new Box3().setFromPoints(vertices.filter(p => p.y <= bottom + size.y * 0.05)).getSize(new Vector3())
  return rim.x >= size.x * 0.85 && rim.z >= size.z * 0.85 &&
    inside(new Vector3(...w.rest.HipL), shell) && inside(new Vector3(...w.rest.HipR), shell)
}

// Generated parts have no child meshes. Bake the rest transform once as on export.
export function rig(meshes: Mesh[]) {
  const parts = meshes.map((mesh) => {
    mesh.geometry = mesh.geometry.applyMatrix4(mesh.matrixWorld)
    mesh.matrixAutoUpdate = false
    mesh.matrix.identity()
    mesh.matrixWorld.identity()
    const position = mesh.geometry.getAttribute('position')
    const rest = Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i))
    const normal = mesh.geometry.getAttribute('normal')
    return { mesh, rest, position, normal, original: normal.clone() }
  })
  const height = new Box3().setFromPoints(parts.flatMap(p => p.rest)).getSize(new Vector3()).y
  const pixel = height / 72
  const point = new Vector3(),
    body = new Vector3()
  const identity = new Matrix4()
  function dress(w: Walk, amount: number, torso: Matrix4, left: Matrix4, right: Matrix4, fixed = 0) {
    const { centre, scale, shift } = coatMotion(w, amount, torso, left, right, fixed)
    for (const { mesh, rest, position, normal, original } of parts) {
      const joint = w.links[mesh.name]
      if (joint !== 'Hem' && joint !== 'Body') continue
      mesh.userData.deformed = true
      for (const [i, p] of rest.entries()) {
        const [l, r] = coatWeights(w, p)
        point.copy(p).sub(centre).multiply(scale).multiplyScalar(l + r)
        point.add(p).addScaledVector(shift[0], l).addScaledVector(shift[1], r)
        position.setXYZ(i, point.x, point.y, point.z)
        point.fromBufferAttribute(original, i)
        point.multiply(body.copy(scale).multiplyScalar(l + r).addScalar(1)).normalize()
        normal.setXYZ(i, point.x, point.y, point.z)
      }
      position.needsUpdate = normal.needsUpdate = true
    }
  }
  function pose(w: Walk, phase?: number) {
    const tracks = phase === undefined ? undefined : sample(w, phase)
    const torso = new Matrix3().setFromMatrix4(tracks?.Body.matrix ?? identity)
    const skirt = new Matrix3().setFromMatrix4(tracks?.Hem.matrix ?? identity)
    for (const { mesh, rest, position, normal, original } of parts) {
      const j = w.links[mesh.name]
      mesh.matrix.copy(tracks?.[j].matrix ?? identity)
      mesh.matrixWorldNeedsUpdate = true
      if (tracks && w.hemFollow && (j === 'Hem' || j === 'Body')) continue
      if (j !== 'Hem' && !mesh.userData.deformed) continue
      // A reassigned piece must also go back to its original vertices.
      const hem = j === 'Hem' && tracks
      mesh.userData.deformed = !!hem
      if (hem) mesh.matrix.identity()
      for (const [i, p] of rest.entries()) {
        point.copy(p)
        const weight = hemWeight(w, p.y)
        if (hem) point.applyMatrix4(hem.Body.matrix).lerp(body.copy(p).applyMatrix4(hem.Hem.matrix), weight)
        position.setXYZ(i, point.x, point.y, point.z)
        point.fromBufferAttribute(original, i)
        if (hem)
          point.applyMatrix3(torso).lerp(body.fromBufferAttribute(original, i).applyMatrix3(skirt), weight).normalize()
        normal.setXYZ(i, point.x, point.y, point.z)
      }
      position.needsUpdate = normal.needsUpdate = true
    }
    if (tracks && phase !== undefined && w.hemFollow)
      dress(w, w.hemFollow, tracks.Body.matrix, tracks.KneeL.matrix, tracks.KneeR.matrix, fixedFlare(w, phase))
    return tracks
  }
  // What the coat covers at rest depends only on the links, so every stride and flare shares it.
  let known: { links: string; coat?: ReturnType<typeof surface>; probes: Probe[] } | undefined
  function probing(w: Walk) {
    const links = JSON.stringify([w.links,w.rest])
    if (known?.links === links) return known
    pose(w)
    for (const { mesh } of parts) mesh.updateMatrixWorld(true)
    const cloth = parts.filter((p) => w.links[p.mesh.name] === 'Hem')
    if (!cloth.length) cloth.push(...parts.filter((p) => w.links[p.mesh.name] === 'Body'))
    const shells = cloth.map((p) => surface(p.mesh))
    shells.sort((a, b) => b.box.getSize(body).length() - a.box.getSize(point).length())
    // A cape or backpack can be larger than the coat under it.
    const coat = shells.find((s) => w.links[s.key] === 'Hem' || wrapsLegs(w, s))
    const limb = coat && w.links[coat.key] === 'Body' ? /^(Hip|Knee)/ : /^(Hip|Knee|Arm|Elbow)/
    const limbs = parts.filter((p) => limb.test(w.links[p.mesh.name]))
    const probes = coat
      ? limbs.map(({ mesh, rest }) => {
          // Flat faces repeat every corner. Test each place once.
          const limbIsArm = /^(Arm|Elbow)/.test(w.links[mesh.name])
          if (limbIsArm) rest = [surface(mesh).box.getCenter(new Vector3())]
          else rest = [...new Map(rest.map((p) => [p.toArray().join(), p])).values()]
          // A separately rigged hem still needs the original seam coverage for fitting.
          const covered = limbIsArm || w.links[coat.key] === 'Hem' ? rest.map((p) => inside(p, coat)) : []
          return { mesh, rest, covered, attached: covered.some(Boolean) }
        })
      : []
    known = { links, coat, probes }
    return known
  }
  // Fit with the original seam and body checks. Visible boot area is a warning
  // for the finished motion, never a reason to shorten a step or a preset.
  function check(w: Walk, fit: false | 'stride' | 'preset' = false, custom?: (frame: number) => Record<Joint, Matrix4>, sideJump = false, hemFollow?: number) {
    const first = fit === 'stride'
    const { coat: detected, probes } = probing(w)
    const coat = fit && detected && w.links[detected.key] !== 'Hem' ? undefined : detected
    // Authored poses move rigid parts. Test limb centres in the rest space of the head and torso.
    const collisions: { shell: ReturnType<typeof surface>; joint: Joint; centres: { key: string; at: Vector3 }[] }[] =
      []
    if (custom) {
      pose(w)
      for (const mesh of meshes) mesh.updateMatrixWorld(true)
      const centres = parts
        .filter(({ mesh }) => /^(Arm|Elbow|Hip|Knee)/.test(w.links[mesh.name]))
        .map(({ mesh, rest }) => ({ key: mesh.name, at: new Box3().setFromPoints(rest).getCenter(new Vector3()) }))
      for (const joint of ['Body', 'Head'] as const) {
        const shell = meshes
          .filter((m) => w.links[m.name] === joint)
          .map(surface)
          .sort((a, b) => b.box.getSize(body).length() - a.box.getSize(point).length())[0]
        if (!shell) continue
        const exposed = centres.filter(({ key, at }) => {
          if (shell.key === coat?.key && /^(Hip|Knee)/.test(w.links[key])) return false
          return !inside(at, shell)
        })
        collisions.push({ shell, joint, centres: exposed })
      }
    }
    const margin = Math.abs(w.rest.Body[1]) * 0.005
    const issues: Issue[] = []
    const largest = (list: typeof parts) =>
      list
        .map((p) => ({ joint: w.links[p.mesh.name], box: new Box3().setFromPoints(p.rest) }))
        .sort((a, b) => b.box.getSize(body).length() - a.box.getSize(point).length())[0]
    const feet = (w.quadruped ? paws : [paws[0], paws[2]]).map(({ upper, lower, name }, i) => {
      const pieces = parts.filter(({ mesh }) => w.links[mesh.name] === upper || w.links[mesh.name] === lower)
      const label = w.quadruped ? name : name.replace('뒷', '')
      if (!pieces.length)
        issues.push({ frame: 0, at: new Vector3(...w.rest[lower]), text: label + '에 연결한 부위 없음' })
      // Where the top of the boot sits inside the leg or coat. A planted foot does not stop the body from rising.
      const lowers = pieces.filter((p) => w.links[p.mesh.name] === lower)
      const holder =
        custom &&
        (largest(parts.filter((p) => w.links[p.mesh.name] === upper)) ??
          largest(parts.filter((p) => /^(Body|Hem)$/.test(w.links[p.mesh.name]))))
      const cuff = new Box3().setFromPoints(lowers.flatMap((p) => p.rest))
      const top = cuff.getCenter(new Vector3()).setY(cuff.max.y)
      const joined = holder && lowers.length && holder.box.containsPoint(top) ? { ...holder, top, lower } : undefined
      return { pieces, label, joined, lower, start: i * (w.quadruped ? 6 : 12) }
    })
    for (let frame = 0; frame < frames; frame++) {
      if (first && issues.length) break
      const authored = custom?.(frame)
      const tracks = authored ? undefined : pose(w, frame / frames)
      const matrix = (j: Joint) => (authored ? authored[j] : tracks![j].matrix)
      for (const { shell, joint, centres } of collisions) {
        const inverse = matrix(joint).clone().invert()
        for (const { key, at } of centres) {
          point.copy(at).applyMatrix4(matrix(w.links[key]))
          if (inside(body.copy(point).applyMatrix4(inverse), shell))
            issues.push({ frame, key, at: point.clone(), text: joint === 'Head' ? '머리 뚫림' : '몸 뚫림' })
        }
      }
      const feetStart = issues.length
      const onSide =
        custom &&
        w.quadruped &&
        Math.abs(matrix('Body').elements[1]) > 0.03 &&
        feet.every(({ lower }) => Math.abs(matrix(lower).elements[1]) > 0.03)
      for (const { pieces, label, start } of feet) {
        if (sideJump && frame > 0 && frame < frames - 1) break
        const low = new Vector3(0, Infinity, 0)
        for (const { mesh, rest } of pieces) {
          const joint = w.links[mesh.name]
          for (const p of rest) {
            point.copy(p).applyMatrix4(matrix(joint))
            if (point.y < low.y) low.copy(point)
          }
        }
        const planted = !!custom || (frame + frames - start) % frames <= frames * (w.quadruped ? stance : 0.5)
        if (low.y < -margin || (planted && !onSide && low.y > margin && isFinite(low.y)))
          issues.push({ frame, at: low, text: label + (low.y < 0 ? ' 바닥 아래' : ' 뜸') })
      }
      if (
        custom &&
        issues.length - feetStart === feet.length &&
        issues.slice(feetStart).every((i) => i.text.endsWith(' 뜸'))
      ) {
        issues.splice(feetStart, feet.length, { frame, at: issues[feetStart].at, text: '뛰는 중', jump: true })
      }
      for (const { joined, label } of feet) {
        if (!joined) continue
        const at = joined.top.clone().applyMatrix4(matrix(joined.lower))
        if (!joined.box.containsPoint(body.copy(at).applyMatrix4(matrix(joined.joint).clone().invert())))
          issues.push({ frame, at, text: label + ' 떨어짐' })
      }
      if (!coat || (first && issues.length)) continue
      const follow = authored ? hemFollow : w.hemFollow
      if (authored && follow) dress(w, follow, authored.Body, authored.KneeL, authored.KneeR)
      const worldSpace = !follow && !custom && w.links[coat.key] === 'Hem'
      const shell = follow || worldSpace ? transformedSurface(meshes.find(m => m.name === coat.key)!, identity) : coat
      const inv = matrix('Body').clone().invert()
      const warned = new Set<string>()
      for (const { mesh, rest, covered, attached } of probes) {
        if (first && issues.length) break
        const joint = w.links[mesh.name]
        const leg = /^(Hip|Knee)/.test(joint)
        const measure = !fit && leg
        if (measure && warned.has(joint.slice(-1))) continue
        const outside = new Box3()
        let tip: Vector3 | undefined
        for (const [i, p] of rest.entries()) {
          const below = p.y < coat.box.min.y
          const rising = fit && custom && below && leg
          if (!measure && !rising && (attached ? !covered[i] : below)) continue
          point.copy(p).applyMatrix4(matrix(joint))
          body.copy(point).applyMatrix4(inv)
          if (body.y < coat.box.min.y + margin || (measure && body.y > coat.box.max.y)) continue
          const expectInside = measure || rising || attached
          if (inside(worldSpace ? point : body, shell) === expectInside) continue
          if (!measure) {
            issues.push({ frame, at: point.clone(), text: '옷 뚫림', key: mesh.name })
            break
          }
          if (body.y > outside.max.y) tip = point.clone()
          outside.expandByPoint(body)
        }
        if (!tip) continue
        // Estimate the exposed side silhouette, including a cuff with only one ring of vertices.
        const size = outside.getSize(body)
        const width = Math.max(size.x, size.z)
        // A small patch high above the hem need not extend down to it. Allow
        // one pixel for sampling and at least a cuff width for a single ring.
        const depth = Math.min(outside.max.y - coat.box.min.y, Math.max(size.y + pixel, width))
        const area = width * depth
        if (area < 2.5 * pixel * pixel) continue
        warned.add(joint.slice(-1))
        issues.push({ frame, at: tip, text: '옷 뚫림', key: mesh.name })
      }
    }
    return issues
  }
  // Keep the same anchor through the cycle. Following the lifted paw would undo the stride.
  function ground(w: Walk) {
    const center = new Vector3()
    if (!w.quadruped) return center
    for (const { lower, upper } of paws) {
      const sole = parts
        .filter(({ mesh }) => [lower, upper].some((j) => w.links[mesh.name] === j))
        .flatMap((p) => p.rest)
      if (!sole.length) return new Vector3()
      const y = sole.reduce((h, v) => Math.min(h, v.y), Infinity)
      const bottom = sole.filter((v) => v.y - y < 1e-6)
      const box = new Box3().setFromPoints(bottom)
      center.add(box.getCenter(new Vector3()))
    }
    return center.divideScalar(paws.length).setY(0)
  }
  function lowest(w: Walk, matrices: Record<Joint, Matrix4>) {
    let low = Infinity
    for (const { mesh, rest } of parts) {
      const m = matrices[w.links[mesh.name]] ?? identity
      for (const p of rest) low = Math.min(low, point.copy(p).applyMatrix4(m).y)
    }
    return low
  }
  return { pose, dress, check, ground, lowest, coat: (w: Walk) => probing(w).coat?.key }
}
export type Issue = { frame: number; at: Vector3; text: string; key?: string; jump?: boolean }
type Probe = { mesh: Mesh; rest: Vector3[]; covered: boolean[]; attached: boolean }

// Use the same strength and warnings for the template picker and the first walk.
export function fitPreset(
  w: Walk,
  ends: ReturnType<typeof endpoints>,
  ready: Pick<ReturnType<typeof rig>, 'check' | 'lowest'>,
  basis: NonNullable<Clip['basis']>,
  base: Clip,
  item?: Item
) {
  let best = base,
    issues: Issue[] = [],
    amount = 1
  for (const power of [1, 0.75, 0.5, 0.25, 0]) {
    const c = preset(basis, base, w, ends, item, power)
    if (basis === '옆뷰 쓰러지기') {
      // The side camera shows the floor line. Support the whole model, including a pack or tail.
      for (const key of c.keys) {
        if (!key.move.Body) continue
        const low = ready.lowest(w, solve(w, ends, key).matrices)
        for (const id of ['Body', 'KneeL', 'KneeR'] as const) {
          const move = key.move[id]
          if (move) move[1] -= low
        }
      }
    }
    const alarms = ready
      .check(
        w,
        'preset',
        (n) => solve(w, ends, poseAt(w, c, n, ends)).matrices,
        basis === '옆뷰 점프',
        c.hemFollow
      )
      .filter((i) => !i.jump)
    if (power === 1 || alarms.length < issues.length) {
      issues = alarms
      best = c
      amount = power
    }
    if (!alarms.length) break
  }
  return { best, amount, issues }
}
