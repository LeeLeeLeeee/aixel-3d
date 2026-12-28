import { Mesh, Vector3, Matrix3, Matrix4 } from 'three'
import { frames, hemWeight, sample, sides, type Walk } from '../shared/walk'
import { inside, surface } from './inspect'

// Try the widest measured step first, with the least fabric expansion that clears all 24 poses.
export function firstWalk(w: Walk, check: (candidate: Walk, first: boolean) => Issue[]) {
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
  function check(w: Walk, first = false) {
    const { coat, probes } = probing(w)
    const legs = parts.filter((p) => /^(Hip|Knee)/.test(w.links[p.mesh.name]))
    const margin = Math.abs(w.rest.Body[1]) * 0.005
    const issues: Issue[] = []
    // Without a foot there is nothing to measure. Do not let that pass.
    for (const side of sides)
      if (!legs.some((p) => w.links[p.mesh.name].endsWith(side)))
        issues.push({
          frame: 0,
          at: new Vector3(...w.rest[`Knee${side}`]),
          text: (side === 'L' ? '왼발' : '오른발') + '에 연결한 부위 없음'
        })
    for (let frame = 0; frame < frames; frame++) {
      if (first && issues.length) break
      const tracks = pose(w, frame / frames)!
      for (const side of sides) {
        const low = new Vector3(0, Infinity, 0)
        for (const { mesh, rest } of legs) {
          const joint = w.links[mesh.name]
          if (!joint.endsWith(side)) continue
          for (const p of rest) {
            point.copy(p).applyMatrix4(tracks[joint].matrix)
            if (point.y < low.y) low.copy(point)
          }
        }
        const planted = (frame + (side === 'L' ? 0 : frames / 2)) % frames <= frames / 2
        if (low.y < -margin || (planted && low.y > margin && isFinite(low.y)))
          issues.push({ frame, at: low, text: (side === 'L' ? '왼발' : '오른발') + (low.y < 0 ? ' 바닥 아래' : ' 뜸') })
      }
      if (!coat || (first && issues.length)) continue
      const shell = surface(meshes.find((m) => m.name === coat.key)!)
      const inv = tracks.Body.matrix.clone().invert()
      for (const { mesh, rest, covered, attached } of probes) {
        if (first && issues.length) break
        const joint = w.links[mesh.name]
        // Exclude the open bottom and the seams already present in the rest pose.
        for (const [i, p] of rest.entries()) {
          if (attached && !covered[i]) continue
          if (!attached && p.y < coat.box.min.y) continue
          point.copy(p).applyMatrix4(tracks[joint].matrix)
          if (body.copy(point).applyMatrix4(inv).y < coat.box.min.y + margin) continue
          if (inside(point, shell) === attached) continue
          issues.push({ frame, at: point.clone(), text: '옷 뚫림', key: mesh.name })
          break
        }
      }
    }
    return issues
  }
  return { pose, check }
}
export type Issue = { frame: number; at: Vector3; text: string; key?: string }
type Probe = { mesh: Mesh; rest: Vector3[]; covered: boolean[]; attached: boolean }
