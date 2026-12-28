import { preset } from '../shared/presets'
import { solve, poseAt, type endpoints } from '../shared/solve'
import type { Clip, Item } from '../shared/gesture'
import { Box3, Mesh, Vector3, Matrix3, Matrix4 } from 'three'
import { frames, hemWeight, sample, paws, stance, type Walk, type Joint } from '../shared/walk'
import { inside, surface } from './inspect'

// Try the widest measured step first, with the least fabric expansion that clears all 24 poses.
export function firstWalk(w: Walk, check: (candidate: Walk, first: boolean) => Issue[]) {
  if (w.quadruped) return w
  const skirt = Object.values(w.links).includes('Hem')
  for (const stride of [1.16, 1.08, 1, 0.88, w.stride]) {
    for (const flare of skirt ? [w.flare, 0.42, 0.56] : [w.flare]) {
      const candidate = { ...w, stride, flare }
      if (!check(candidate, true).length) return candidate
    }
  }
  return w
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
  const point = new Vector3(),
    body = new Vector3()
  const identity = new Matrix4()
  function pose(w: Walk, phase?: number) {
    const tracks = phase === undefined ? undefined : sample(w, phase)
    const torso = new Matrix3().setFromMatrix4(tracks?.Body.matrix ?? identity)
    const skirt = new Matrix3().setFromMatrix4(tracks?.Hem.matrix ?? identity)
    for (const { mesh, rest, position, normal, original } of parts) {
      const j = w.links[mesh.name]
      mesh.matrix.copy(tracks?.[j].matrix ?? identity)
      mesh.matrixWorldNeedsUpdate = true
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
    return tracks
  }
  // What the coat covers at rest depends only on the links, so every stride and flare shares it.
  let known: { links: string; coat?: ReturnType<typeof surface>; probes: Probe[] } | undefined
  function probing(w: Walk) {
    const links = JSON.stringify(w.links)
    if (known?.links === links) return known
    pose(w)
    for (const { mesh } of parts) mesh.updateMatrixWorld(true)
    const cloth = parts.filter((p) => w.links[p.mesh.name] === 'Hem')
    const shells = cloth.map((p) => surface(p.mesh))
    const coat = shells.sort((a, b) => b.box.getSize(body).length() - a.box.getSize(point).length())[0]
    const limbs = parts.filter((p) => /^(Hip|Knee|Arm|Elbow)/.test(w.links[p.mesh.name]))
    const probes = coat
      ? limbs.map(({ mesh, rest }) => {
          // Flat faces repeat every corner. Test each place once.
          if (/^(Arm|Elbow)/.test(w.links[mesh.name])) rest = [surface(mesh).box.getCenter(new Vector3())]
          else rest = [...new Map(rest.map((p) => [p.toArray().join(), p])).values()]
          const covered = rest.map((p) => inside(p, coat))
          return { mesh, rest, covered, attached: covered.some(Boolean) }
        })
      : []
    known = { links, coat, probes }
    return known
  }
  // Trying a candidate only needs to know whether anything is wrong. Stop at the first issue.
  function check(w: Walk, first = false, custom?: (frame: number) => Record<Joint, Matrix4>, sideJump = false) {
    const { coat, probes } = probing(w)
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
        if (shell) collisions.push({ shell, joint, centres: centres.filter((p) => !inside(p.at, shell)) })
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
      const shell = custom ? coat : surface(meshes.find((m) => m.name === coat.key)!)
      const inv = matrix('Body').clone().invert()
      for (const { mesh, rest, covered, attached } of probes) {
        if (first && issues.length) break
        const joint = w.links[mesh.name]
        // Exclude the open bottom and the seams already present in the rest pose.
        for (const [i, p] of rest.entries()) {
          const below = p.y < coat.box.min.y
          const rising = custom && below && /^(Hip|Knee)/.test(joint)
          if (!rising && attached && !covered[i]) continue
          if (!rising && !attached && below) continue
          point.copy(p).applyMatrix4(matrix(joint))
          if (body.copy(point).applyMatrix4(inv).y < coat.box.min.y + margin) continue
          if (inside(custom ? body : point, shell) === (rising || attached)) continue
          issues.push({ frame, at: point.clone(), text: '옷 뚫림', key: mesh.name })
          break
        }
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
  return { pose, check, ground, lowest }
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
        false,
        (n) => solve(w, ends, poseAt(w, c, n, ends)).matrices,
        basis === '옆뷰 점프'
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
