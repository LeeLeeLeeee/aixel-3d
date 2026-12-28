import * as T from 'three'

export type Grips = { handle?: [number, number, number]; ends: { name: string; grip: [number, number, number] }[] }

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
        const v = new T.Vector3().setComponent(axis, i ? 0.36 : -0.36)
        const named = grip && v.getComponent(axis) * grip.getComponent(axis) > 0.04
        return { name: label + (named ? ' 손잡이' : ' 끝'), grip: (named ? grip! : v).toArray() }
      })
    : []
  return { handle: grip?.toArray(), ends }
}
