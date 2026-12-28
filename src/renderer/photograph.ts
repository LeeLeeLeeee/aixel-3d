import { samplePose } from '../shared/tracks'
import * as T from 'three'
import {
  angle,
  isWalk,
  isIdle,
  views,
  timing,
  type Direction,
  type Pictures,
  type Count,
  type MotionPictures
} from '../shared/pictures'
import type { Model } from '../shared/studio'
import { itemModel } from './heldModel'
import {
  type Gesture,
  custom,
  gestureCuts,
  gestureName,
  pairTitle,
  pairGesture,
  attached
} from '../shared/gesture'
import { performancePose } from './gesture'
import { standing, idleTimes } from './idle'
import { rig } from './pose'
import { dispose, modelScene } from './view'
import { ancestors, eyeBlockers } from './inspect'

export type Settings = Pick<Pictures, 'view' | 'gameId' | 'version'> & {
  referenceHeight?: number
  pixels?: number
  scale?: number
  percent?: number
  count: Count
  idle: Count
}
export function canvas(width: number, height: number) {
  const el = document.createElement('canvas')
  el.width = width
  el.height = height
  return el
}
// WebGL → canvas may sample only the centre texel even at high smoothing quality.
// Average all samples in premultiplied colour so a transparent rim stays clean.
export function reduceBatch(
  source: HTMLCanvasElement,
  scratch: CanvasRenderingContext2D,
  width: number,
  factor: number
) {
  const height = source.height / factor
  const sw = width * factor,
    sh = height * factor
  scratch.clearRect(0, 0, sw, sh)
  scratch.drawImage(source, 0, 0, sw, sh, 0, 0, sw, sh)
  const src = scratch.getImageData(0, 0, sw, sh).data
  const out = scratch.createImageData(width, height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let red = 0,
        green = 0,
        blue = 0,
        alpha = 0
      for (let dy = 0; dy < factor; dy++)
        for (let dx = 0; dx < factor; dx++) {
          const k = ((y * factor + dy) * sw + x * factor + dx) * 4
          const a = src[k + 3]
          red += a * src[k]
          green += a * src[k + 1]
          blue += a * src[k + 2]
          alpha += a
        }
      if (!alpha) continue
      const dst = (y * width + x) * 4
      out.data[dst] = red / alpha
      out.data[dst + 1] = green / alpha
      out.data[dst + 2] = blue / alpha
      out.data[dst + 3] = alpha / (factor * factor)
    }
  return out
}
export function png(c: HTMLCanvasElement) {
  // Canvas.toBlob can wait a second per direction for an idle frame in Electron.
  const url = c.toDataURL()
  if (!url.startsWith('data:image/png;base64,'))
    throw new Error('그림을 저장하지 못했습니다. 키나 컷 수를 줄여 주세요.')
  const data = atob(url.split(',')[1])
  const bytes = new Uint8Array(data.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = data.charCodeAt(i)
  return bytes
}

export async function photograph(
  model: Model,
  { view, count, idle, pixels, referenceHeight = 192, percent = 100, scale: fixed, gameId, version }: Settings,
  signal: AbortSignal,
  onShot: (dir: Direction, name: string) => void
) {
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
    const visible = meshes.filter(
      (mesh) => eyes.includes(mesh.name) || !ancestors(model.parts, mesh.name).some((key) => eyes.includes(key))
    )
    const covers = () =>
      eyes.flatMap((key) => eyeBlockers(visible, [key], camera, true).filter((hit) => !above.get(key)!.includes(hit)))
    const { pose, dress, ground: footprint } = rig(meshes)
    const origin = footprint(w)
    const directions = views[view].directions
    const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 1000)
    const { breathe, blink } = standing(meshes, model.parts, w)
    const base: MotionPictures = { name: '기준그림', count: 1, durations: [100], directions: [] }
    const resting: MotionPictures = { name: '대기', count: idle, durations: idleTimes(idle), directions: [] }
    const walking: MotionPictures = {
      name: '걷기',
      count,
      durations: timing(w, { view, count, scale: 1 }, directions[0]).durations,
      directions: []
    }
    const motions = [base, resting, walking]
    const g = model.draft.gesture
    const acts = new Map<MotionPictures, Gesture>()
    function add(name: string, gesture: Gesture) {
      const cuts = gestureCuts(gesture)
      const strike = custom(gesture) ? gesture.strike : undefined
      const row: MotionPictures = {
        name,
        origin: custom(gesture) ? gesture.origin : undefined,
        count: cuts.length as MotionPictures['count'],
        ...(cuts.length < 24 && { sourceFrames: cuts.map(c => c.frame) }),
        durations: cuts.map(c => c.ms),
        grounded:
          view === 'side' && custom(gesture) && gesture.basis === '옆뷰 점프'
            ? cuts.map(({ frame }) => frame === 0 || frame === 23)
            : undefined,
        ...(custom(gesture) && gesture.loop && { loop: true }),
        strike: strike === undefined ? undefined : cuts.findIndex(c => c.frame === strike),
        directions: []
      }
      acts.set(row, gesture)
      motions.push(row)
    }
    if (g) add(gestureName(w.quadruped, model.legacyLetter), g)
    const paired = pairGesture(model.draft)
    const held = attached(paired, w.quadruped)
    if (held?.pair) {
      const prefix = pairTitle(held) + ' '
      for (const row of [resting, walking])
        motions.push({
          ...row,
          origin: (held.carry ? '빈손 ' : '들고 ') + row.name,
          cycle: row === resting ? '대기' : '걷기',
          name: prefix + row.name,
          directions: []
        })
    }
    const clips = model.draft.clips ?? []
    const priority = (c: (typeof clips)[number]) => Number(c.basis === '옆뷰 점프')
    const ordered = view === 'side' ? [...clips].sort((a, b) => priority(b) - priority(a)) : clips
    for (const clip of ordered) add(clip.name, clip)
    const action = acts.size ? performancePose(scene, meshes, model.parts, w, dress) : undefined
    const actor = action ? [...meshes, action.oval] : meshes
    const props = new Map<Gesture, { object: T.Object3D; meshes: T.Mesh[] }>()
    for (const gesture of acts.values()) {
      const item = attached(gesture, w.quadruped)
      if (!action || !item) continue
      const object = await itemModel(item.source)
      action.holder.add(object)
      const parts: T.Mesh[] = []
      object.traverse((o) => {
        if (o instanceof T.Mesh) parts.push(o)
      })
      props.set(gesture, { object, meshes: parts })
    }
    const carrying = paired && held ? { ...paired, item: { ...held, carry: true } } : undefined
    const longest = Math.max(...motions.map((m) => m.count))
    const front = (w.hop?.front ?? 0) * Math.PI / 2
    function turn(dir: Direction, motion: MotionPictures, i: number) {
      const { yaw, elevation } = angle(view, dir)
      i = motion.sourceFrames?.[i] ?? i
      const gesture = acts.get(motion)
      const side = view === 'quarter' && custom(gesture) ? (samplePose(gesture, i).quarterTurn ?? 0) : 0
      const swing = Math.sign(Math.sin(2 * yaw)) * T.MathUtils.degToRad(side)
      camera.position.setFromSphericalCoords(100, Math.PI / 2 - elevation, front - yaw - swing)
      camera.position.add(origin)
      camera.lookAt(origin)
      camera.updateMatrixWorld()
      const tracks = pose(w, isWalk(motion.cycle ?? motion.name) ? i / count : undefined)
      blink(false)
      if (isIdle(motion.cycle ?? motion.name)) breathe((i * 2900) / ((idle - 1) * 3000))
      const carry = !gesture && (motion.cycle ? !held?.carry : held?.carry)
      const active = gesture ?? (carry ? paired : undefined)
      for (const [row, prop] of props) prop.object.visible = row === active
      action?.act(
        w,
        gesture,
        i,
        dir === 'se' || dir === 'nw',
        model.draft.face,
        carry ? carrying : undefined,
        tracks?.Body.matrix
      )
      if (isIdle(motion.cycle ?? motion.name)) blink(i === idle - 1)
      scene.updateMatrixWorld(true)
      return active && props.get(active)?.meshes
    }
    // Measure every posed vertex in camera space. All cuts share one scale and the same projected floor origin.
    const box = new T.Box3(),
      point = new T.Vector3(),
      transform = new T.Matrix4()
    let scale = 0,
      baseScale = 0,
      standingHeight = 0
    const below = new Map<MotionPictures, number[]>()
    function measure(list: T.Mesh[]) {
      let low = Infinity
      for (const mesh of list) {
        if (!mesh.visible) continue
        transform.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld)
        const vertices = mesh.geometry.attributes.position
        for (let j = 0; j < vertices.count; j++) {
          box.expandByPoint(point.fromBufferAttribute(vertices, j).applyMatrix4(transform))
          low = Math.min(low, point.y)
        }
      }
      return low
    }
    for (const dir of directions)
      for (const motion of motions)
        for (let i = 0; i < motion.count; i++) {
          const parts = turn(dir, motion, i)
          const low = measure(actor)
          if (view === 'side' && low * scale < -1) below.set(motion, [...(below.get(motion) ?? []), i])
          // The game scale comes from the body. A tall held item must not shrink the character.
          if (!scale) {
            standingHeight = box.max.y - box.min.y
            baseScale = fixed ?? referenceHeight / standingHeight
            scale = pixels === undefined ? baseScale * (percent / 100) : pixels / standingHeight
          }
          if (action?.holder.visible && parts) measure(parts)
        }
    const width = 2 * (Math.ceil(Math.max(-box.min.x, box.max.x) * scale) + 2)
    const ground = Math.ceil(Math.max(box.max.y, 0) * scale) + 2
    const height = ground + Math.ceil(Math.max(-box.min.y, 0) * scale) + 2
    if (width > 2048 || height > 1024 || width * longest > 16384 || !Number.isFinite(scale))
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
      Math.min(longest, Math.floor(Math.min(4096, renderer.capabilities.maxTextureSize) / (width * factor)))
    )
    const scratch = canvas(width * factor * batch, height * factor).getContext('2d', { willReadFrequently: true })!
    renderer.autoClear = false
    renderer.setClearColor(0, 0)
    renderer.setSize(width * factor * batch, height * factor, false)
    const previews = []
    for (const dir of directions) {
      for (const motion of motions) {
        signal.throwIfAborted()
        onShot(dir, motion.name)
        const sheet = canvas(width * motion.count, height)
        const blocked: number[] = []
        const blockers = new Set<string>()
        for (let first = 0; first < motion.count;) {
          signal.throwIfAborted()
          const len = Math.min(batch, motion.count - first)
          renderer.clear()
          for (let j = 0; j < len; j++) {
            const i = first + j
            turn(dir, motion, i)
            renderer.setViewport(j * width * factor, 0, width * factor, height * factor)
            renderer.render(scene, camera)
            const hits =
              Math.cos(angle(view, dir).yaw - front) > 0.6 && motion !== base && !(isIdle(motion.cycle ?? motion.name) && i === idle - 1)
                ? covers()
                : []
            if (hits.length) blocked.push(i)
            for (const key of hits) blockers.add(key)
          }
          const picture = reduceBatch(renderer.domElement, scratch, len * width, factor)
          sheet.getContext('2d')!.putImageData(picture, first * width, 0)
          first += len
        }
        const strides = isWalk(motion.cycle ?? motion.name) ? timing(w, { view, count, scale }, dir).strides : undefined
        motion.directions.push({ png: png(sheet), strides })
        if (motion !== base)
          previews.push({ dir, name: motion.name, sheet, blocked, blockers, below: below.get(motion) ?? [] })
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
    }
    return {
      pictures: {
        gameId,
        version,
        view,
        width,
        height,
        ground,
        scale: baseScale,
        percent: pixels === undefined ? percent : (scale / baseScale) * 100,
        motions
      },
      previews,
      pixels: Math.round(standingHeight * scale)
    }
  } finally {
    dispose(scene)
    renderer.dispose()
    renderer.forceContextLoss()
  }
}
export type Preview = Awaited<ReturnType<typeof photograph>>
