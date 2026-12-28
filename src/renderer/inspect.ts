import { Box3, Mesh, Ray, Raycaster, Triangle, Vector2, Vector3, type Camera } from 'three'
import { endpoints } from '../shared/solve'
import type { Part } from '../shared/studio'

export function surface(mesh: Mesh) {
  return transformedSurface(mesh, mesh.matrixWorld)
}
export function transformedSurface(mesh: Mesh, matrix: Mesh['matrixWorld']) {
  const { index, attributes } = mesh.geometry
  const vertices = Array.from({ length: attributes.position.count }, (_, i) =>
    new Vector3().fromBufferAttribute(attributes.position, i).applyMatrix4(matrix)
  )
  const point = (i: number) => vertices[index ? index.getX(i) : i]
  const faces = []
  for (let i = 0; i < (index?.count ?? vertices.length); i += 3) {
    const tri = new Triangle(point(i), point(i + 1), point(i + 2))
    faces.push({ tri, box: new Box3().setFromPoints([tri.a, tri.b, tri.c]) })
  }
  return { key: mesh.name, vertices, faces, box: new Box3().setFromPoints(vertices) }
}
type Surface = ReturnType<typeof surface>
const ray = new Ray()
const hit = new Vector3()
function crosses(a: Vector3, b: Vector3, t: Triangle) {
  ray.origin.copy(a)
  ray.direction.subVectors(b, a).normalize()
  return (
    ray.intersectTriangle(t.a, t.b, t.c, false, hit) !== null &&
    a.distanceToSquared(hit) <= a.distanceToSquared(b) + 1e-12
  )
}
function intersects(a: Triangle, b: Triangle) {
  return crosses(a.a, a.b, b) || crosses(a.b, a.c, b) || crosses(a.c, a.a, b)
}
export function inside(point: Vector3, s: Surface) {
  if (!s.box.containsPoint(point)) return false
  ray.origin.copy(point)
  ray.direction.set(1, 0.387, 0.647).normalize()
  let hits = 0
  // The ray only travels towards larger coordinates. Skip faces entirely behind it.
  for (const { tri: t, box } of s.faces) {
    if (box.max.x < point.x || box.max.y < point.y || box.max.z < point.z) continue
    if (ray.intersectTriangle(t.a, t.b, t.c, false, hit)) hits++
  }
  return hits % 2 === 1
}
export function touches(a: Surface, b: Surface) {
  if (!a.box.intersectsBox(b.box)) return false
  for (const f of a.faces) {
    if (!f.box.intersectsBox(b.box)) continue
    for (const g of b.faces) {
      if (!f.box.intersectsBox(g.box)) continue
      if (intersects(f.tri, g.tri) || intersects(g.tri, f.tri)) return true
    }
  }
  return inside(a.faces[0].tri.a, b) || inside(b.faces[0].tri.a, a)
}

// A detached ornament can itself have several touching pieces. Walk the contact
// graph from the largest piece instead of counting only isolated triangles.
export function inspect(meshes: Mesh[], eyes: string[], camera: Camera) {
  const parts = meshes.map(surface)
  const contacts = new Map<string, string[]>(parts.map((p) => [p.key, []]))
  const volume = (p: Surface) => {
    const v = p.box.getSize(new Vector3())
    return v.x * v.y * v.z
  }
  const largest = parts.reduce((a, b) => (volume(a) > volume(b) ? a : b))
  for (let i = 0; i < parts.length; i++)
    for (let j = 0; j < i; j++) {
      const a = parts[i],
        b = parts[j]
      if (!touches(a, b)) continue
      contacts.get(a.key)!.push(b.key)
      contacts.get(b.key)!.push(a.key)
    }
  const attached = new Set([largest.key])
  for (const id of attached) for (const other of contacts.get(id)!) attached.add(other)
  const detached = parts.map((p) => p.key).filter((k) => !attached.has(k))
  const ends = endpoints(parts.map(({ key, box }) => ({ name: key, box })))
  return { detached, contacts, ends, blockers: eyeBlockers(meshes, eyes, camera) }
}

export function ancestors(parts: Part[], key: string) {
  const keys: string[] = []
  let part = parts.find((p) => p.key === key)
  while (part?.shape?.parent) {
    const id = part.shape.parent
    part = parts.find((p) => p.shape?.id === id)
    if (part) keys.push(part.key)
  }
  return keys
}

export function eyeBlockers(meshes: Mesh[], eyes: string[], camera: Camera, checkUpper = false) {
  const caster = new Raycaster()
  caster.layers.enableAll() // Inspect every supplied part, including ones hidden only while editing.
  return eyes.flatMap((key) => {
    const eye = meshes.find((mesh) => mesh.name === key)!
    const center = new Box3().setFromObject(eye, true).getCenter(new Vector3()).project(camera)
    const at = (y: number) => {
      caster.setFromCamera(new Vector2(center.x, y), camera)
      const first = caster.intersectObjects(meshes, false)[0]?.object.name
      return first && first !== key ? first : undefined
    }
    const middle = at(center.y)
    if (middle || !checkUpper) return middle ? [middle] : []
    const point = new Vector3()
    let top = center.y
    for (let i = 0; i < eye.geometry.attributes.position.count; i++) {
      eye.getVertexPosition(i, point).applyMatrix4(eye.matrixWorld).project(camera)
      top = Math.max(top, point.y)
    }
    const upper = at(center.y + (top - center.y) * 0.65)
    return upper ? [upper] : []
  })
}
export type Inspection = ReturnType<typeof inspect>
