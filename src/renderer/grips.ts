import * as T from 'three'

export type Grips = { handle?: [number, number, number]; ends: { name: string; grip: [number, number, number] }[] }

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
  return centre.setComponent(axis, at)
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
  const ends = long
    ? labels.map((label, i) => {
        const v = section(model, axis, i ? 0.36 : -0.36)
        const named = grip && v.getComponent(axis) * grip.getComponent(axis) > 0.04
        return { name: label + (named ? ' 손잡이' : ' 끝'), grip: (named ? grip! : v).toArray() }
      })
    : []
  return { handle: grip?.toArray(), ends }
}
