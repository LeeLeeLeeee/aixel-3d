import * as T from 'three'
import type { Gesture } from '../shared/gesture'
import type { Part } from '../shared/studio'
import type { Walk } from '../shared/walk'

function pivot([x, y, z]: number[], rx: number, ry = 0, rz = 0) {
  return new T.Matrix4()
    .makeTranslation(x, y, z)
    .multiply(new T.Matrix4().makeRotationFromEuler(new T.Euler(rx, ry, rz, 'YXZ')))
    .multiply(new T.Matrix4().makeTranslation(-x, -y, -z))
}

function envelope() {
  const paper = new T.Mesh(new T.BoxGeometry(1, 0.66, 0.045), new T.MeshStandardMaterial({ color: 0xffe3aa }))
  const flap = new T.BufferGeometry()
  flap.setAttribute('position', new T.Float32BufferAttribute([-0.5, 0.33, 0, 0, -0.07, 0, 0.5, 0.33, 0], 3))
  flap.computeVertexNormals()
  const fold = new T.Mesh(flap, new T.MeshStandardMaterial({ color: 0xfffdf1 }))
  fold.position.z = 0.024
  const seal = new T.Mesh(new T.CircleGeometry(0.105, 24), new T.MeshStandardMaterial({ color: 0xcc3025 }))
  seal.position.set(0, -0.04, 0.026)
  paper.add(fold, seal)
  paper.visible = false
  return paper
}

// Call after restoring the standing pose. The transient letter only exists in the game action.
export function performancePose(scene: T.Scene, meshes: T.Mesh[], parts: Part[], walk: Walk) {
  const letter = walk.quadruped ? undefined : envelope()
  if (letter) scene.add(letter)
  const centres = meshes
    .map((mesh) => {
      const box = new T.Box3().setFromObject(mesh, true)
      const point = box.getCenter(new T.Vector3())
      return { key: mesh.name, point, base: point.clone().setY(box.min.y) }
    })
    .sort((a, b) => a.point.y - b.point.y)
  const mouths = new Map<string, T.Vector3>()
  const lips: {
    mesh: T.Mesh
    open: T.BufferAttribute | T.InterleavedBufferAttribute
    smile: T.BufferAttribute | T.InterleavedBufferAttribute
  }[] = []
  for (const mesh of meshes) {
    const name = parts.find((p) => p.key === mesh.name)?.name ?? ''
    if (walk.quadruped && /미소|입꼬리/.test(name))
      mouths.set(mesh.name, new T.Box3().setFromObject(mesh, true).getCenter(new T.Vector3()))
    if (walk.quadruped || !/(웃는 입|혀)$/.test(name)) continue
    const box = new T.Box3().setFromObject(mesh, true)
    const centre = box.getCenter(new T.Vector3())
    const size = box.getSize(new T.Vector3())
    const open = mesh.geometry.getAttribute('position')
    const smile = open.clone()
    for (let i = 0; i < open.count; i++) {
      const x = open.getX(i) - centre.x
      smile.setX(i, centre.x + x * 1.12)
      smile.setY(i, centre.y + (open.getY(i) - centre.y) * 0.36 + size.y * 0.34 * ((2 * x) / size.x) ** 2)
    }
    lips.push({ mesh, open, smile })
  }
  function act(w: Walk, g?: Gesture, i = 0, right = false) {
    if (letter) letter.visible = false
    for (const { mesh, open, smile } of lips) mesh.geometry.setAttribute('position', g && i >= 3 ? smile : open)
    if (!g || !i) return
    const t = i / 23
    const amount = (1 - Math.cos((Math.PI * Math.min(i, 23 - i, 8)) / 8)) / 2
    const smile = Math.min(1, i / 8)
    const size = w.rest.Body[1]
    const paw = amount * g.reach
    const wave = Math.sin(4 * Math.PI * t)
    const tilt = (amount * g.tilt * Math.PI) / 180
    const lean = pivot(w.rest.Hem, 0.11 * amount)
    const head = pivot(w.rest.Head, w.quadruped ? -tilt : tilt - 0.11 * amount, 0, w.quadruped ? 0.08 * amount : 0)
    const tail = pivot(w.rest.Tail, 0.16 * amount, (w.quadruped ? 0.68 : 0.15) * wave * amount)
    const side = right ? 1 : -1
    const extend = (reach: number) =>
      pivot(right ? w.rest.ArmR : w.rest.ArmL, -1.49 * reach, side * 0.09 * reach, -side * 0.12 * reach)
    const arm = w.quadruped ? pivot(w.rest.ArmR, -(0.98 + 0.115 * wave) * paw, 0, 0.32 * paw) : extend(paw)
    const elbow = right || w.quadruped ? 'ElbowR' : 'ElbowL'
    const shoulder = elbow === 'ElbowR' ? 'ArmR' : 'ArmL'
    const hand =
      centres.find(({ key }) => w.links[key] === elbow)?.point ??
      centres.find(({ key }) => w.links[key] === shoulder)?.base
    if (letter && hand && i < 19) {
      // After release the envelope travels forward from the peak, independently of the returning hand.
      const release = Math.max(0, i - 15) / 4
      const width = size * 0.78
      letter.visible = true
      letter.scale.setScalar(width * (1 - release))
      letter.rotation.set(-0.17, -side * 0.84, side * 0.07)
      letter.position
        .copy(hand)
        .applyMatrix4(release ? extend(g.reach) : arm)
        .applyMatrix4(release ? pivot(w.rest.Hem, 0.11) : lean)
        .add(new T.Vector3(side * 0.49, 0.34, 0).applyEuler(letter.rotation).multiplyScalar(width))
      letter.position.z += width * release * 0.74
    }
    for (const mesh of meshes) {
      const joint = w.links[mesh.name]
      const mouth = mouths.get(mesh.name)
      if (!w.quadruped && !/^(Hip|Knee)/.test(joint)) mesh.matrix.copy(lean)
      if (joint === 'Head') mesh.matrix.multiply(head)
      if (joint === 'Tail') mesh.matrix.multiply(tail)
      if (joint === elbow || joint === shoulder) mesh.matrix.multiply(arm)
      if (mouth) mesh.matrix.multiply(pivot(mouth.toArray(), 0, 0, Math.sign(mouth.x) * 0.72 * smile))
    }
  }
  return { act, letter }
}
