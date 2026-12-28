import * as T from 'three'

type Point = [number, number, number]
export type Grips = {
  handle?: Point
  weapon?: { grip: Point; turn: Point }
  ends: { name: string; grip: Point }[]
}

// The middle of the model where a plane cuts it. The end of a cane or a sickle is off the centre line.
function section(model: T.Object3D, axis: number, at: number) {
  const box = new T.Box3()
  model.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    const { index, attributes } = o.geometry as T.BufferGeometry
    const points = Array.from({ length: attributes.position.count }, (_, i) =>
      new T.Vector3().fromBufferAttribute(attributes.position, i).applyMatrix4(o.matrixWorld)
    )
    const count = index?.count ?? points.length
    for (let i = 0; i < count; i++) {
      const next = i % 3 === 2 ? i - 2 : i + 1
      const a = points[index ? index.getX(i) : i],
        b = points[index ? index.getX(next) : next]
      const from = a.getComponent(axis) - at,
        to = b.getComponent(axis) - at
      if (from * to < 0) box.expandByPoint(a.clone().lerp(b, from / (from - to)))
    }
  })
  const centre = box.isEmpty() ? new T.Vector3() : box.getCenter(new T.Vector3())
  const width = Math.max(...box.getSize(new T.Vector3()).toArray())
  return { centre: centre.setComponent(axis, at), width }
}

// Use two cuts near the same end. A pointy tip or a gap between pieces isn't a handle.
function weaponGrip(model: T.Object3D, axis: number, ends: ReturnType<typeof section>[]) {
  const inner = [-0.24, 0.24].map((at) => section(model, axis, at))
  for (const i of [0, 1]) {
    const end = ends[i],
      shaft = inner[i]
    const width = Math.max(end.width, shaft.width)
    if (!end.width || !shaft.width || width > 0.22 || Math.min(end.width, shaft.width) < width * 0.65)
      continue
    // Thin again past the wide part means a sword's guard. The blade would pass for the handle.
    if (ends[1 - i].width < width * 1.6) continue
    const along = shaft.centre.clone().sub(end.centre).normalize()
    const forward = new T.Vector3(0.22, 0.72, 0.66).normalize()
    const turn = new T.Euler().setFromQuaternion(new T.Quaternion().setFromUnitVectors(along, forward))
    return { grip: end.centre.toArray(), turn: [turn.x, turn.y, turn.z] as Point }
  }
}

export function measureGrips(model: T.Object3D, handle?: T.Object3D): Grips {
  const box = new T.Box3().setFromObject(model, true)
  const size = box.getSize(new T.Vector3()).toArray()
  const axis = size.indexOf(Math.max(...size))
  const long = size[axis] > 1.6 * Math.max(...size.filter((_, i) => i !== axis))
  const grip = handle && new T.Box3().setFromObject(handle, true).getCenter(new T.Vector3())
  const labels = [
    ['왼쪽', '오른쪽'],
    ['아래쪽', '위쪽'],
    ['뒤쪽', '앞쪽']
  ][axis]
  const cuts = [-0.36, 0.36].map((at) => section(model, axis, at))
  const ends = long
    ? labels.map((label, i) => {
        const v = cuts[i].centre
        const named = grip && v.getComponent(axis) * grip.getComponent(axis) > 0.04
        return { name: label + (named ? ' 손잡이' : ' 끝'), grip: (named ? grip! : v).toArray() }
      })
    : []
  return { handle: grip?.toArray(), ends, weapon: weaponGrip(model, axis, cuts) }
}
