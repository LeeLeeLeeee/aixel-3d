import { useEffect, useRef } from 'react'
import { Box3, OrthographicCamera, Vector3, WebGLRenderer } from 'three'
import type { LibraryView, Model } from '../shared/studio'
import { ToolIcon as Icon } from './common/ToolIcon'
import { dispose, modelScene } from './view'

async function photograph(renderer: WebGLRenderer, model: Model) {
  const { scene, gltf, apply } = await modelScene(model.bytes, !!model.creation)
  try {
    apply(model.draft.edits)
    const box = new Box3().setFromObject(gltf.scene, true)
    const center = box.getCenter(new Vector3())
    const size = box.getSize(new Vector3())
    const r = Math.max(size.y, Math.hypot(size.x, size.z) * 0.75, 0.001) * 0.62
    const camera = new OrthographicCamera((-r * 4) / 3, (r * 4) / 3, r, -r, r * 0.01, r * 10)
    camera.position.setFromSphericalCoords(r * 4, 1.36, 0.45).add(center)
    camera.lookAt(center)
    renderer.render(scene, camera)
    return renderer.domElement.toDataURL('image/webp', 0.85)
  } finally {
    dispose(scene)
  }
}

export function Gallery({
  library,
  pending,
  busy,
  load
}: {
  library: LibraryView
  pending: boolean
  busy?: number
  load: (id: number) => void
}) {
  const gallery = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (pending) return
    let closed = false
    // One renderer for the whole batch. Cached images need no GLB transfer or WebGL context.
    async function fill() {
      let renderer: WebGLRenderer | undefined
      try {
        for (const { id, thumbnailKey } of library.assets) {
          const target = gallery.current?.querySelector<HTMLImageElement>('[data-id="' + id + '"]')
          if (!target || id === busy) continue
          const key = 'thumbnail:' + library.path + ':' + id
          try {
            const cached = localStorage.getItem(key)
            if (cached?.startsWith(thumbnailKey)) {
              target.src = cached.slice(thumbnailKey.length)
              continue
            }
            const { model } = await window.studio({ op: 'thumbnail', id })
            if (closed) return
            if (!model) continue
            if (!renderer) {
              renderer = new WebGLRenderer({ alpha: true, antialias: true })
              renderer.setSize(448, 336)
            }
            const url = await photograph(renderer, model)
            if (closed) return
            target.src = url
            localStorage.setItem(key, thumbnailKey + url)
          } catch {
            // A broken model or a full cache must not stop the rest of the library.
          }
        }
      } finally {
        renderer?.dispose()
        renderer?.forceContextLoss()
      }
    }
    void fill()
    return () => {
      closed = true
    }
  }, [library, pending, busy])
  return (
    <div className="gallery" ref={gallery}>
      {library.assets.map((a) => (
        <button
          className="asset"
          key={a.id + a.thumbnailKey}
          disabled={pending || busy === a.id}
          onClick={() => load(a.id)}
          title={a.name}
        >
          <div className="picture">
            <Icon name="blocks" size={32} />
            <img data-id={a.id} alt="" />
          </div>
          <b>{a.name}</b>
          <small>
            #{a.id}　·　{a.versions ? a.versions + '판까지 남김' : '작업본'}
          </small>
        </button>
      ))}
    </div>
  )
}
