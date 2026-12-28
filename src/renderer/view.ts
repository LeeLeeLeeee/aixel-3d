import { angle as pictureAngle, views, type Game } from '../shared/pictures'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { inspect } from './inspect'
import type { Pose } from '../shared/shapes'
import { createOutline } from './outline'
import * as T from 'three'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import type { Edits } from '../shared/studio'

export function applyPose(mesh: T.Object3D, { at, size, turn }: Pose) {
  mesh.position.fromArray(at)
  mesh.scale.fromArray(size)
  const [x, y, z] = turn.map(T.MathUtils.degToRad)
  mesh.rotation.set(x, y, z)
}

function partKey(object: T.Object3D, gltf: GLTF) {
  const map = gltf.parser.associations
  const primitive = map.get(object)?.primitives
  if (primitive === undefined) return
  for (let parent: T.Object3D | null = object; parent; parent = parent.parent) {
    const node = map.get(parent)?.nodes
    if (node !== undefined) return node + ':' + primitive
  }
}

function shadow(radius: number) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const ctx = canvas.getContext('2d')!
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  gradient.addColorStop(0, '#00000073')
  gradient.addColorStop(1, '#00000000')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 128, 128)
  const plane = new T.Mesh(
    new T.PlaneGeometry(radius, radius),
    new T.MeshBasicMaterial({ map: new T.CanvasTexture(canvas), transparent: true, depthWrite: false })
  )
  plane.rotation.x = -Math.PI / 2
  return plane
}

export function dispose(scene: T.Object3D) {
  scene.traverse((o) => {
    if (o instanceof T.SkinnedMesh) o.skeleton.dispose()
    if (!(o instanceof T.Mesh || o instanceof T.Line || o instanceof T.Points)) return
    o.geometry.dispose()
    for (const material of [o.material].flat()) {
      for (const value of Object.values(material))
        if (value instanceof T.Texture) {
          if (value.image instanceof ImageBitmap) value.image.close()
          value.dispose()
        }
      material.dispose()
    }
  })
}

export async function modelScene(bytes: Uint8Array, generated: boolean) {
  const gltf = await new GLTFLoader().parseAsync(new Uint8Array(bytes).buffer, '')
  const scene = new T.Scene()
  scene.add(gltf.scene)
  const objects = new Map<
    string,
    {
      matrix: T.Matrix4
      mesh: T.Mesh
      material: T.MeshBasicMaterial | T.MeshStandardMaterial
      color: T.Color
      roughness: number
    }
  >()
  gltf.scene.traverse((mesh) => {
    if (!(mesh instanceof T.Mesh)) return
    const key = generated ? mesh.name : partKey(mesh, gltf)
    if (!key || !(mesh.material instanceof T.MeshStandardMaterial || mesh.material instanceof T.MeshBasicMaterial))
      return
    const material = mesh.material.clone()
    mesh.material = material
    mesh.updateMatrix()
    objects.set(key, {
      matrix: mesh.matrix.clone(),
      mesh,
      material,
      color: material.color.clone(),
      roughness: 'roughness' in material ? material.roughness : 1
    })
  })
  if (!objects.size) throw new Error('이 모델에서 재질을 고를 수 없습니다.')
  scene.add(new T.AmbientLight(0xfff8f1, Math.PI * (generated ? 0.56 : 0.7)))
  for (const [yaw, energy] of [
    [-28, 0.96],
    [150, 0.64]
  ]) {
    const sun = new T.DirectionalLight(0xffffff, Math.PI * energy * (generated ? 0.55 : 1))
    sun.position.setFromSphericalCoords(1, Math.PI / 4, T.MathUtils.degToRad(yaw))
    scene.add(sun)
  }

  function apply(edits: Edits) {
    for (const [key, obj] of objects) {
      const edit = edits[key]
      if (generated) obj.matrix.decompose(obj.mesh.position, obj.mesh.quaternion, obj.mesh.scale)
      if (edit?.pose) applyPose(obj.mesh, edit.pose)
      obj.material.color.copy(obj.color)
      if (edit?.color) obj.material.color.set(edit.color)
      if ('roughness' in obj.material) obj.material.roughness = edit?.roughness ?? obj.roughness
    }
  }
  return { gltf, scene, objects, apply }
}

export type PartFlags = Record<string, { hidden?: boolean; locked?: boolean }>
export type Mode = 'translate' | 'rotate' | 'scale'
export interface CameraState {
  angle: number
  elevation: number
  zoom: number
  focus?: T.Vector3
  frame?: { center: T.Vector3; span: number }
}
export async function createView(
  bytes: Uint8Array,
  generated: boolean,
  canvas: HTMLCanvasElement,
  game: HTMLCanvasElement,
  editing: boolean,
  state: CameraState,
  pick: (key: string, more: boolean) => void
) {
  const { gltf, scene, objects, apply } = await modelScene(bytes, generated)
  const box = new T.Box3().setFromObject(gltf.scene, true)

  const size = box.getSize(new T.Vector3())
  const { span, center } = (state.frame ??= {
    center: box.getCenter(new T.Vector3()),
    span: Math.max(size.x, size.y, size.z, 0.001)
  })
  const floor = shadow(Math.max(size.x, size.z, span * 0.3) * 1.55)
  floor.position.set(center.x, box.min.y, center.z)
  scene.add(floor)
  const grid = editing ? new T.GridHelper(span * 12, 60, 0x404040, 0x282828) : undefined
  if (grid) {
    grid.position.copy(floor.position)
    grid.layers.set(1)
    scene.add(grid)
  }

  const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true })
  const outline = createOutline(renderer)
  const preview = new T.WebGLRenderer({ canvas: game, alpha: true, antialias: true })
  preview.setSize(1920, 1080, false)
  function camera(angle: number, elevation: number, height: number, aspect: number) {
    const r = height / 2
    const c = new T.OrthographicCamera(-r * aspect, r * aspect, r, -r, span * 0.01, span * 10)
    c.position.setFromSphericalCoords(4 * span, Math.PI / 2 - elevation, angle).add(center)
    c.lookAt(center)
    c.layers.enable(2) // Hidden in the editor, still present in game previews.
    c.layers.enable(3) // Locked parts are visible, but not hit by the layer-0 selection ray.
    return c
  }
  const fixed = camera(0.68, 0.55, span * 2.1, 16 / 9)
  let example = fixed
  const handles = generated && editing ? new TransformControls(fixed, canvas) : undefined
  const overlay = new T.Scene()
  if (handles) overlay.add(handles.getHelper())
  handles?.setSize(0.62)
  handles?.setColors(0xff7078, 0x6eda93, 0x79abff, 0xffc89e)
  let transform: ((pose: Pose, done: boolean) => void) | undefined
  let moved = false
  handles?.addEventListener('objectChange', () => {
    const obj = handles.object!
    obj.position.clampScalar(-20, 20)
    obj.scale.clampScalar(0.001, 20)
    moved = true
    transform?.(currentPose(obj), false)
    draw()
    preview.render(scene, example)
  })
  handles?.addEventListener('mouseUp', () => {
    const obj = handles.object!
    if (!moved) return
    moved = false
    transform?.(currentPose(obj), true)
  })
  function currentPose(obj: T.Object3D): Pose {
    const { x, y, z } = obj.rotation
    const deg = T.MathUtils.radToDeg
    return { at: obj.position.toArray(), size: obj.scale.toArray(), turn: [deg(x), deg(y), deg(z)] }
  }
  let { angle, elevation, zoom, focus } = state
  let highlighted = new Set<T.Mesh>()
  let marks: { meshes: Set<T.Mesh>; color: string }[] = []
  let motionFrame: { center: T.Vector3; zoom: number } | undefined
  let active: string | null = null
  let free: T.OrthographicCamera
  let zoomChanged: ((percent: number) => void) | undefined
  function draw() {
    Object.assign(state, { angle, elevation, zoom, focus })
    const aspect = canvas.clientWidth / Math.max(canvas.clientHeight, 1)
    free = camera(angle, elevation, (span * (editing ? 1.23 : 1.33)) / zoom / Math.min(1, aspect), aspect)
    if (focus) free.position.add(focus).sub(center)
    free.layers.enable(1)
    free.layers.disable(2)
    zoomChanged?.(Math.round(zoom * 100))
    renderer.render(scene, free)
    const selected = active && objects.get(active)
    for (const { meshes, color } of marks) outline.draw(scene, free, meshes, color)
    if (!editing || !selected) return
    outline.draw(scene, free, highlighted)
    if (handles?.object) {
      handles.camera = free
      renderer.autoClear = false
      renderer.clearDepth()
      renderer.render(overlay, free)
      renderer.autoClear = true
    }
  }
  const resize = new ResizeObserver(() => {
    renderer.setPixelRatio(window.devicePixelRatio)
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false)
    draw()
  })
  resize.observe(canvas)
  draw()
  let drag: { x: number; y: number; angle: number; elevation: number; moved: boolean } | undefined
  canvas.onpointerdown = (e) => {
    if (handles?.dragging) return
    canvas.setPointerCapture(e.pointerId)
    drag = { x: e.clientX, y: e.clientY, angle, elevation, moved: false }
  }
  canvas.onpointermove = (e) => {
    if (!drag) return
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y
    if (!drag.moved && Math.hypot(dx, dy) < 4) return
    drag.moved = true
    angle = drag.angle - dx * 0.008
    elevation = T.MathUtils.clamp(drag.elevation + dy * 0.008, -1.53, 1.53)
    draw()
  }
  canvas.onpointercancel = () => {
    drag = undefined
  }
  canvas.onpointerup = (e) => {
    const click = drag && !drag.moved
    drag = undefined
    if (!click || !free) return
    const bounds = canvas.getBoundingClientRect()
    const ray = new T.Raycaster()
    ray.setFromCamera(
      new T.Vector2(
        (2 * (e.clientX - bounds.left)) / bounds.width - 1,
        1 - (2 * (e.clientY - bounds.top)) / bounds.height
      ),
      free
    )
    const hit = ray.intersectObject(gltf.scene)[0]
    const key = hit && (generated ? hit.object.name : partKey(hit.object, gltf))
    if (key && objects.has(key)) pick(key, e.shiftKey || e.metaKey || e.ctrlKey)
  }
  canvas.onwheel = (e) => {
    e.preventDefault()
    zoomBy(Math.exp(-e.deltaY * 0.002))
  }
  function zoomBy(factor: number) {
    zoom = T.MathUtils.clamp(zoom * factor, 0.4, 5)
    draw()
  }
  return {
    objects,
    grid,
    zoomBy,
    onZoom(fn: (percent: number) => void) {
      zoomChanged = fn
      fn(Math.round(zoom * 100))
      return () => { zoomChanged = undefined }
    },
    scene,
    floor,
    draw,
    span,
    setGame(target?: Game) {
      const height = target?.screenHeight ?? 1080
      const resolution = Math.min(height, 1080)
      preview.setSize(Math.round(resolution * 16 / 9), resolution, false)
      example = fixed
      if (target) {
        const { yaw, elevation } = pictureAngle(target.view, views[target.view].directions[0])
        example = camera(-yaw, elevation, span * 2.1, 16 / 9)
      }
      if (target?.referenceHeight) {
        // Measure the standing model in camera space once, so motion never changes the zoom.
        example.updateMatrixWorld()
        const bounds = new T.Box3()
        const transform = new T.Matrix4()
        const point = new T.Vector3()
        for (const { mesh } of objects.values()) {
          if (!mesh.visible) continue
          transform.multiplyMatrices(example.matrixWorldInverse, mesh.matrixWorld)
          const vertices = mesh.geometry.attributes.position
          for (let i = 0; i < vertices.count; i++)
            bounds.expandByPoint(point.fromBufferAttribute(vertices, i).applyMatrix4(transform))
        }
        const standing = bounds.max.y - bounds.min.y
        if (standing > 0) example.zoom = (span * 2.1 * target.referenceHeight) / (height * standing)
        example.updateProjectionMatrix()
      }
      preview.render(scene, example)
    },
    renderGame() {
      preview.render(scene, example)
    },
    get camera() {
      return free
    },
    inspect(eyes: string[]) {
      return inspect(
        Array.from(objects.values(), (o) => o.mesh),
        eyes,
        fixed
      )
    },
    focus(key: string, gameAngle: boolean) {
      const box = new T.Box3().setFromObject(objects.get(key)!.mesh, true)
      focus = box.getCenter(new T.Vector3())
      const offset = focus.clone().sub(center)
      angle = gameAngle ? 0.68 : Math.atan2(offset.x, offset.z)
      elevation = gameAngle ? 0.55 : T.MathUtils.clamp(Math.atan2(offset.y, Math.hypot(offset.x, offset.z)), -0.9, 0.9)
      zoom = T.MathUtils.clamp(span / (box.getSize(new T.Vector3()).length() * 3), 1.4, 5)
      draw()
    },
    markFace(groups: { keys: string[]; color: string }[]) {
      marks = groups
        .map(({ keys, color }) => ({ meshes: new Set(keys.flatMap((k) => objects.get(k)?.mesh ?? [])), color }))
        .filter((m) => m.meshes.size)
      draw()
    },
    fitMotion(bounds?: T.Box3) {
      const size = bounds?.getSize(new T.Vector3())
      motionFrame =
        bounds && size
          ? {
              center: bounds.getCenter(new T.Vector3()),
              zoom: Math.min(
                1,
                (span * 1.12) / (size.y + 0.18 * Math.max(size.x, size.z)),
                (span * 1.65) / Math.hypot(size.x, size.z)
              )
            }
          : undefined
      focus = motionFrame?.center
      zoom = motionFrame?.zoom ?? 1
    },
    portrait(target: T.Vector3) {
      focus = target
      angle = elevation = 0
      zoom = 2.1
      draw()
    },
    rotate(yaw?: number) {
      focus = motionFrame?.center
      angle = yaw ?? (editing ? 0.42 : 0.48)
      elevation = editing ? (yaw === undefined ? 0.125 : 0) : yaw === undefined ? 0.23 : 0.14
      zoom = motionFrame?.zoom ?? 1
      draw()
    },
    update(
      edits: Edits,
      selected: string,
      group: string[],
      mode: Mode | null,
      save: (pose: Pose, done: boolean) => void,
      flags?: PartFlags
    ) {
      if (flags) {
        for (const [key, obj] of objects)
          obj.mesh.layers.set(flags[key]?.hidden ? 2 : flags[key]?.locked ? 3 : 0)
      }
      transform = save
      const target = objects.get(selected)
      if (handles && target && mode) {
        handles.setMode(mode)
        handles.attach(target.mesh)
      } else handles?.detach()
      highlighted = new Set(group.map((k) => objects.get(k)!.mesh))
      active = selected
      apply(edits)
      // A number saved by the press that began this drag arrives after the handle took its start.
      if (handles?.dragging && target) {
        const start = handles as unknown as Record<'_positionStart' | '_scaleStart', T.Vector3> & {
          _quaternionStart: T.Quaternion
        }
        start._positionStart.copy(target.mesh.position)
        start._quaternionStart.copy(target.mesh.quaternion)
        start._scaleStart.copy(target.mesh.scale)
      }
      draw()
      preview.render(scene, example)
    },
    close() {
      resize.disconnect()
      canvas.onpointerdown = canvas.onpointermove = canvas.onpointerup = canvas.onpointercancel = canvas.onwheel = null
      handles?.dispose()
      dispose(scene)
      outline.dispose()
      renderer.dispose()
      preview.dispose()
      renderer.forceContextLoss()
      preview.forceContextLoss()
    }
  }
}
