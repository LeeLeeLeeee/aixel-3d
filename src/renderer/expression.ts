import * as T from 'three'
import type { Face, Expression } from '../shared/gesture'
import type { Part } from '../shared/studio'
import { eyelids } from './idle'
import { ancestors } from './inspect'

export function expressionPose(oval: T.Mesh, meshes: T.Mesh[], parts: Part[], four: boolean, face?: Face) {
  const eyes = face ? [face.left, face.right] : []
  const blink = eyelids(meshes, parts, eyes)
  const lips = meshes.filter((m) => {
    if (face) return [m.name, ...ancestors(parts, m.name)].some((k) => face.mouth.includes(k))
    // Only old saved performances have a smile without assigned parts.
    const name = parts.find((p) => p.key === m.name)?.name ?? ''
    return four ? /미소|입꼬리/.test(name) : /(웃는 입|혀)$/.test(name)
  })
  const split = face ? face.mouth.length > 1 : four
  const bounds = new T.Box3()
  const shapes = lips.map((mesh) => {
    const open = mesh.geometry.getAttribute('position')
    const box = new T.Box3().setFromBufferAttribute(open as T.BufferAttribute)
    bounds.union(box)
    const centre = box.getCenter(new T.Vector3())
    const size = box.getSize(new T.Vector3())
    const smile = open.clone()
    for (let i = 0; i < open.count; i++) {
      const x = open.getX(i) - centre.x
      smile.setX(i, centre.x + x * 1.12)
      smile.setY(
        i,
        centre.y + (open.getY(i) - centre.y) * 0.36 + size.y * 0.34 * ((2 * x) / Math.max(size.x, 1e-6)) ** 2
      )
    }
    return { mesh, centre, open, smile }
  })
  const origin = bounds.getCenter(new T.Vector3())
  const width = bounds.max.x - bounds.min.x
  // Probe along the face normal in the baked rest pose. The lip centre can sit just inside the muzzle.
  const place = new T.Matrix4()
  if (face && lips.length) {
    const probe = new T.Mesh()
    const ray = new T.Raycaster(
      origin.clone().add(new T.Vector3(0, 0, width * 0.25)),
      new T.Vector3(0, 0, -1),
      0,
      width * 0.5
    )
    let nearest = width * 0.25
    let depth = origin.z
    for (const mesh of meshes) {
      if (lips.includes(mesh)) continue
      probe.geometry = mesh.geometry
      probe.material = mesh.material
      const hit = ray.intersectObject(probe, false)[0]
      if (!hit || Math.abs(hit.point.z - origin.z) >= nearest) continue
      nearest = Math.abs(hit.point.z - origin.z)
      depth = hit.point.z
    }
    place.makeScale(0.2 * width, 0.248 * width, 0.09 * width).setPosition(origin.x, origin.y, depth)
    oval.material = lips[0].material
  }
  const shine = meshes.flatMap((m) =>
    eyes.includes(m.name) && m.material instanceof T.MeshStandardMaterial
      ? [{ material: m.material, roughness: m.material.roughness }]
      : []
  )
  const wide = meshes.flatMap((mesh) => {
    const eye = [mesh.name, ...ancestors(parts, mesh.name)].find((k) => eyes.includes(k))
    if (!eye) return []
    const lid = meshes.find((m) => m.name === eye)!
    const c = new T.Box3()
      .setFromBufferAttribute(lid.geometry.getAttribute('position') as T.BufferAttribute)
      .getCenter(new T.Vector3())
    return [
      {
        mesh,
        scale: new T.Matrix4()
          .makeTranslation(c.x, c.y, c.z)
          .scale(new T.Vector3(1.16, 1.16, 1.05))
          .multiply(new T.Matrix4().makeTranslation(-c.x, -c.y, -c.z))
      }
    ]
  })
  function apply(e?: Expression, i = 0) {
    const active = e && i >= e.start && i <= e.last ? e : undefined
    blink(!!active?.closed)
    for (const { material, roughness } of shine) material.roughness = active?.closed ? 1 : roughness
    oval.visible = !!active?.surprise && !!face && !!lips.length
    if (oval.visible) {
      oval.matrix.multiplyMatrices(lips[0].matrix, place)
      oval.matrixWorldNeedsUpdate = true
    }
    if (active?.surprise) for (const { mesh, scale } of wide) mesh.matrix.multiply(scale)
    for (const { mesh, open, smile, centre: c } of shapes) {
      mesh.visible = !oval.visible
      mesh.geometry.setAttribute('position', active?.smile && !split ? smile : open)
      if (!active?.smile || !split) continue
      const angle = Math.sign(c.x - (face ? origin.x : 0)) * 0.72 * Math.min(1, (i - active.start + 1) / 8)
      mesh.matrix.multiply(
        new T.Matrix4()
          .makeTranslation(c.x, c.y, c.z)
          .multiply(new T.Matrix4().makeRotationZ(angle))
          .multiply(new T.Matrix4().makeTranslation(-c.x, -c.y, -c.z))
      )
    }
  }
  return { apply, mouth: lips.length ? origin : undefined }
}
