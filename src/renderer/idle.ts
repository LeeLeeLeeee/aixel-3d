import { Box3, Matrix4, Mesh, Vector3 } from 'three'
import type { Walk } from '../shared/walk'
import type { Part } from '../shared/studio'
import { ancestors } from './inspect'

// One short blink per breath, even at six frames.
export function idleTimes(count: number) {
  const at = (n: number) => Math.round((n * 2900) / (count - 1))
  return Array.from({ length: count }, (_, i) => (i === count - 1 ? 100 : at(i + 1) - at(i)))
}

export function standing(meshes: Mesh[], parts: Part[], w: Walk) {
  const eyes = parts.filter((p) => p.shape?.eye).map((p) => p.key)
  const blink = eyelids(meshes, parts, eyes)
  function about([x, y, z]: number[], rotation: Matrix4) {
    return new Matrix4()
      .makeTranslation(x, y, z)
      .multiply(rotation)
      .multiply(new Matrix4().makeTranslation(-x, -y, -z))
  }
  function breathe(phase: number) {
    const angle = 2 * Math.PI * phase
    const breath = (1 - Math.cos(angle)) / 2
    const lift = Math.abs(w.rest.Body[1]) * 0.03 * breath
    const head = about(w.rest.Head, new Matrix4().makeRotationX(-0.022 * breath))
    const tail = about(w.rest.Tail, new Matrix4().makeRotationY(0.14 * Math.sin(angle)))
    for (const mesh of meshes) {
      const joint = w.links[mesh.name]
      if (/^(Hip|Knee)/.test(joint) || (w.quadruped && /^(Arm|Elbow)/.test(joint))) continue
      mesh.matrix.makeTranslation(0, lift, 0)
      if (joint === 'Head') mesh.matrix.multiply(head)
      if (joint === 'Tail') mesh.matrix.multiply(tail)
      mesh.matrixWorldNeedsUpdate = true
    }
  }
  return { breathe, blink }
}

export function eyelids(meshes: Mesh[], parts: Part[], eyes: string[]) {
  const highlights = meshes.filter(
    (m) => !eyes.includes(m.name) && ancestors(parts, m.name).some((k) => eyes.includes(k))
  )
  const lids = meshes
    .filter((m) => eyes.includes(m.name))
    .map((mesh) => {
      const open = mesh.geometry.getAttribute('position')
      const closed = open.clone()
      const bounds = new Box3().setFromBufferAttribute(open as import('three').BufferAttribute)
      const centre = bounds.getCenter(new Vector3())
      const size = bounds.getSize(new Vector3())
      // Bend the eye itself. Keep the original depth and colour on both sides of the face.
      for (let i = 0; i < open.count; i++) {
        const t = (2 * (open.getX(i) - centre.x)) / Math.max(size.x, 1e-6)
        closed.setY(i, centre.y + 0.18 * (open.getY(i) - centre.y) + size.y * (0.24 - 0.23 * t * t))
      }
      return { mesh, open, closed }
    })
  function blink(shut: boolean) {
    for (const m of highlights) m.visible = !shut
    for (const { mesh, open, closed } of lids) mesh.geometry.setAttribute('position', shut ? closed : open)
  }
  return blink
}
