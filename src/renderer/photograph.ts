import * as T from 'three'
import { angle, views, type Direction, type Pictures } from '../shared/pictures'
import type { Model } from '../shared/studio'
import { rig } from './pose'
import { dispose, modelScene } from './view'
import { ancestors, eyeBlockers } from './inspect'

export type Settings = Pick<Pictures, 'view' | 'count'> & { pixels: number }
function canvas(width: number, height: number) {
  const el = document.createElement('canvas')
  el.width = width
  el.height = height
  return el
}
function png(c: HTMLCanvasElement) {
  // Canvas.toBlob can wait a second per direction for an idle frame in Electron.
  const url = c.toDataURL()
  if (!url.startsWith('data:image/png;base64,'))
    throw new Error('그림을 저장하지 못했습니다. 키나 컷 수를 줄여 주세요.')
  const data = atob(url.split(',')[1])
  const bytes = new Uint8Array(data.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = data.charCodeAt(i)
  return bytes
}

export async function photograph(model: Model, { view, count, pixels }: Settings, signal: AbortSignal) {
  const w = model.draft.walk!
  const { scene, objects, apply } = await modelScene(model.bytes, true)
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true })
  try {
    signal.throwIfAborted()
    apply(model.draft.edits)
    scene.updateMatrixWorld()
    const meshes = Array.from(objects.values(), (o) => o.mesh)
    const eyes = model.parts.filter((p) => p.shape?.eye).map((p) => p.key)
    const above = new Map(eyes.map((key) => [key, ancestors(model.parts, key)]))
    // Highlights belong to the eye at any depth. The face an eye sits on hides it only by turning away.
    const visible = meshes.filter((mesh) => !ancestors(model.parts, mesh.name).some((key) => eyes.includes(key)))
    const covers = () =>
      eyes.flatMap((key) => eyeBlockers(visible, [key], camera, true).filter((hit) => !above.get(key)!.includes(hit)))
    const { pose } = rig(meshes)
    const directions = views[view].directions
    const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 1000)
    function turn(dir: Direction, i: number) {
      const { yaw, elevation } = angle(view, dir)
      camera.position.setFromSphericalCoords(100, Math.PI / 2 - elevation, -yaw)
      camera.lookAt(0, 0, 0)
      camera.updateMatrixWorld()
      pose(w, i < 0 ? undefined : i / count)
      scene.updateMatrixWorld(true)
    }
    // Measure every posed vertex in camera space. All cuts share one scale and the same projected floor origin.
    const box = new T.Box3(),
      point = new T.Vector3(),
      transform = new T.Matrix4()
    let scale = 0
    for (const dir of directions)
      for (let i = -1; i < count; i++) {
        turn(dir, i)
        for (const mesh of meshes) {
          transform.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld)
          const vertices = mesh.geometry.attributes.position
          for (let j = 0; j < vertices.count; j++)
            box.expandByPoint(point.fromBufferAttribute(vertices, j).applyMatrix4(transform))
        }
        if (!scale) scale = pixels / (box.max.y - box.min.y)
      }
    const width = 2 * (Math.ceil(Math.max(-box.min.x, box.max.x) * scale) + 2)
    const ground = Math.ceil(Math.max(box.max.y, 0) * scale) + 2
    const height = ground + Math.ceil(Math.max(-box.min.y, 0) * scale) + 2
    if (width > 2048 || height > 1024 || width * count > 16384 || !Number.isFinite(scale))
      throw new Error('그림이 너무 큽니다. 키나 컷 수를 줄여 주세요.')
    camera.right = width / (2 * scale)
    camera.left = -camera.right
    camera.top = ground / scale
    camera.bottom = (ground - height) / scale
    camera.updateProjectionMatrix()
    // Pull several frames back from the GPU at once. Supersample before reducing to the requested size.
    const factor = 3
    const batch = Math.max(
      1,
      Math.min(count, Math.floor(Math.min(4096, renderer.capabilities.maxTextureSize) / (width * factor)))
    )
    renderer.autoClear = false
    renderer.setClearColor(0, 0)
    renderer.setSize(width * factor * batch, height * factor, false)
    const sheets: Pictures['sheets'] = []
    const previews = []
    for (const dir of directions) {
      const idle = canvas(width, height),
        walk = canvas(width * count, height)
      const blocked: number[] = []
      const blockers = new Set<string>()
      for (let first = -1; first < count;) {
        signal.throwIfAborted()
        const len = first < 0 ? 1 : Math.min(batch, count - first)
        renderer.clear()
        for (let j = 0; j < len; j++) {
          const i = first + j
          turn(dir, i)
          renderer.setViewport(j * width * factor, 0, width * factor, height * factor)
          renderer.render(scene, camera)
          const hits = dir.startsWith('s') ? covers() : []
          if (hits.length) blocked.push(i)
          for (const key of hits) blockers.add(key)
        }
        const ctx = (first < 0 ? idle : walk).getContext('2d')!
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(
          renderer.domElement,
          0,
          0,
          len * width * factor,
          height * factor,
          Math.max(first, 0) * width,
          0,
          len * width,
          height
        )
        first += len
      }
      const still = png(idle),
        strip = png(walk)
      await new Promise((resolve) => setTimeout(resolve, 0))
      sheets.push({ idle: still, walk: strip })
      previews.push({ dir, idle, walk, blocked, blockers })
    }
    return { pictures: { view, count, width, height, ground, scale, sheets }, previews }
  } finally {
    dispose(scene)
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
export type Preview = Awaited<ReturnType<typeof photograph>>
