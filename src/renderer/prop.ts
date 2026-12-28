import * as T from 'three'
import { angle, type Area, type PropPicture, type Game } from '../shared/pictures'
import type { Model } from '../shared/studio'
import { canvas, png, reduceBatch } from './photograph'
import { dispose, modelScene } from './view'

// Each part casts only where it touches the floor. Gaps between separate feet stay clear.
function contactPath(points: T.Vector2[], path: Path2D) {
  if (!points.length) return
  points.sort((a, b) => a.x - b.x || a.y - b.y)
  function edge() {
    const result: T.Vector2[] = []
    for (const p of points) {
      while (result.length >= 2) {
        const a = result[result.length - 2],
          b = result[result.length - 1]
        if ((b.x - a.x) * (p.y - a.y) > (b.y - a.y) * (p.x - a.x)) break
        result.pop()
      }
      result.push(p)
    }
    return result
  }
  const lower = edge()
  points.reverse()
  const outline = lower.concat(edge())
  path.moveTo(outline[0].x, outline[0].y)
  for (const p of outline) path.lineTo(p.x, p.y)
  path.closePath()
}

export async function photographProp(
  model: Model,
  game: Game,
  percent: number,
  tileSize: number,
  signal: AbortSignal
) {
  const scale = ((game.scale ?? 64) * percent) / 100
  const { scene, objects, apply } = await modelScene(model.bytes, true)
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true })
  try {
    signal.throwIfAborted()
    apply(model.draft.edits)
    scene.updateMatrixWorld(true)
    const point = new T.Vector3()
    function vertices(visit: (v: T.Vector3) => void) {
      for (const { mesh } of objects.values()) {
        const vertices = mesh.geometry.attributes.position
        for (let j = 0; j < vertices.count; j++)
          visit(point.fromBufferAttribute(vertices, j).applyMatrix4(mesh.matrixWorld))
      }
    }
    const bounds = new T.Box3()
    vertices((v) => bounds.expandByPoint(v))
    const floor = bounds.min.y
    // Keep rounded feet in the same footprint at every render resolution.
    const limit = floor + 0.03 * (bounds.max.y - floor)
    const base = new T.Box3()
    vertices((v) => {
      if (v.y <= limit) base.expandByPoint(v)
    })
    const centre = base.getCenter(new T.Vector3())
    centre.y = floor
    const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 1000)
    const quarter = game.view === 'quarter'
    const side = game.view === 'side'
    const { yaw, elevation } = angle(game.view, side ? 'e' : 's')
    camera.position
      .setFromSphericalCoords(
        100,
        quarter ? Math.PI / 3 : Math.PI / 2 - elevation,
        quarter ? Math.PI / 4 : -yaw
      )
      .add(centre)
    camera.lookAt(centre)
    camera.updateMatrixWorld()
    const box = new T.Box3(),
      contact = new T.Box3()
    vertices((v) => {
      const ground = v.y <= limit
      if (ground && game.view === 'top-down') {
        // Project the base onto the floor, leaving roof overhang and the height of the trim out.
        contact.expandByPoint(
          new T.Vector3(v.x, floor, v.z).applyMatrix4(camera.matrixWorldInverse).multiplyScalar(scale)
        )
      }
      const projected = v.applyMatrix4(camera.matrixWorldInverse).multiplyScalar(scale)
      box.expandByPoint(projected)
      if (ground && quarter) contact.expandByPoint(projected)
    })
    const baseSize = base.getSize(new T.Vector3())
    const size = baseSize.clone().multiplyScalar((scale * Math.SQRT2) / tileSize)
    // A side platform starts at the top of its occupied cells. Its solid option also blocks
    // any rows the PNG extends above them. Count the whole silhouette, without shadow padding.
    if (side) contact.copy(box)
    if (!quarter) {
      size.x = (contact.max.x - contact.min.x) / tileSize
      size.z = (side ? Math.ceil(box.max.y) : contact.max.y - contact.min.y) / tileSize
    }
    const footprint: [number, number] = [Math.max(1, Math.round(size.x)), Math.max(1, Math.round(size.z))]
    if (Math.max(...footprint) > 32)
      throw new Error(
        '막는 영역이 ' + footprint.join(' × ') + '칸이에요. 게임은 32칸까지 받아요. 크기를 줄여 주세요.'
      )
    const blur = Math.min(7, Math.max(2, Math.round(scale * 0.06)))
    const pad = side ? Math.ceil(baseSize.z * scale * 0.06) : 3 * blur
    const x = pad - Math.floor(box.min.x),
      y = (side ? 0 : pad) + Math.ceil(box.max.y)
    // roomPropFoot places anchor at the bottom of the diamond, not its centre.
    const foot =
      y +
      (quarter
        ? Math.round(((footprint[0] + footprint[1]) * Math.floor(tileSize / 2)) / 4)
        : side
          ? 0
          : Math.round((footprint[1] * tileSize) / 2))
    const width = x + pad + Math.ceil(box.max.x),
      height = side ? y : Math.max(foot, y + pad - Math.floor(box.min.y))
    if (width > 2048 || height > 2048) throw new Error('그림이 2048px을 넘어요. 크기를 줄여 주세요.')
    camera.left = -x / scale
    camera.right = (width - x) / scale
    camera.top = y / scale
    camera.bottom = (y - height) / scale
    camera.updateProjectionMatrix()
    const factor = Math.min(3, Math.floor(4096 / Math.max(width, height)))
    renderer.setClearColor(0, 0)
    renderer.setSize(width * factor, height * factor, false)
    renderer.render(scene, camera)
    const image = canvas(width, height)
    const ctx = image.getContext('2d')!

    const path = new Path2D()
    if (side) {
      const radius = Math.min(tileSize / 5, Math.max(1, scale * 0.055), y / 2)
      path.ellipse(x, y - radius, baseSize.z * scale * 0.56, radius, 0, 0, 2 * Math.PI)
    } else
      for (const { mesh } of objects.values()) {
        const pts: T.Vector2[] = []
        const attr = mesh.geometry.attributes.position
        for (let i = 0; i < attr.count; i++) {
          point.fromBufferAttribute(attr, i).applyMatrix4(mesh.matrixWorld)
          if (point.y > limit) continue
          point.y = floor
          point.applyMatrix4(camera.matrixWorldInverse)
          pts.push(new T.Vector2(x + point.x * scale, y - point.y * scale))
        }
        contactPath(pts, path)
      }
    ctx.save()
    if (!quarter) {
      ctx.fillStyle = 'rgba(0,0,0,0.4)'
      ctx.fill(path)
      if (!side) {
        ctx.strokeStyle = ctx.fillStyle
        ctx.lineWidth = Math.max(2, scale * 0.09)
        ctx.stroke(path)
      }
    } else {
      ctx.translate(0, blur * 0.5)
      ctx.filter = 'blur(' + blur + 'px)'
      ctx.fillStyle = ctx.strokeStyle = 'rgba(22,20,32,0.34)'
      ctx.lineJoin = 'round'
      ctx.lineWidth = blur * 2
      ctx.fill(path)
      ctx.stroke(path)
    }
    ctx.restore()
    const scratch = canvas(width * factor, height * factor).getContext('2d')!
    const sprite = canvas(width, height)
    sprite.getContext('2d')!.putImageData(reduceBatch(renderer.domElement, scratch, width, factor), 0, 0)
    ctx.drawImage(sprite, 0, 0)
    const left = Math.floor(contact.min.x),
      top = Math.ceil(contact.max.y)
    const collision = {
      x: x + left,
      y: y - top,
      width: Math.max(1, Math.ceil(contact.max.x) - left),
      height: side ? height : Math.max(1, top - Math.floor(contact.min.y))
    }
    const picture: PropPicture = {
      width,
      height,
      anchor: [x, foot],
      tileSize,
      footprint,
      collision,
      bakedShadow: true,
      scale: game.scale ?? 64,
      view: game.view,
      gameId: game.gameId,
      version: game.version,
      percent,
      image: png(image)
    }
    return { picture, image, size, centreY: y }
  } finally {
    dispose(scene)
    renderer.dispose()
    renderer.forceContextLoss()
  }
}

// roomPropFoot uses the horizontal middle and the height of the front tip.
// Moving a back edge also changes the cell used to place the prop.
export function blockCells(
  { picture: p, image }: Awaited<ReturnType<typeof photographProp>>,
  { start, cells: footprint }: Area
): PropPicture {
  const w = p.tileSize,
    h = Math.floor(w / 2)
  const [i, j] = start,
    [a, b] = footprint,
    [cols, rows] = p.footprint
  const flat = p.view && p.view !== 'quarter'
  const x =
    p.anchor[0] +
    (flat
      ? i * w + Math.floor((a * w) / 2) - Math.floor((cols * w) / 2)
      : Math.round(((2 * i - 2 * j + a - b - cols + rows) * w) / 4))
  const y = p.anchor[1] + (flat ? (j + b - rows) * w : Math.round(((i + j + a + b - cols - rows) * h) / 2))
  const left = Math.max(0, -x),
    top = Math.max(0, -y)
  const width = left + Math.max(p.width, x),
    height = top + Math.max(p.height, y)
  const next: PropPicture = {
    ...p,
    anchor: [x + left, y + top],
    footprint,
    start,
    measured: p.footprint,
    width,
    height
  }
  if (width === p.width && height === p.height) return next
  if (width > 2048 || height > 2048) return next
  const padded = canvas(width, height)
  padded.getContext('2d')!.drawImage(image, left, top)
  return {
    ...next,
    collision: { ...p.collision, x: p.collision.x + left, y: p.collision.y + top },
    image: png(padded)
  }
}
