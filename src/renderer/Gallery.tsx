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

// Electron may have no browser-sized quota. Count only thumbnails, across all libraries.
const thumbnailLimit = 5_000_000

function thumbnailWriter() {
  const entries = Object.keys(localStorage)
    .filter((key) => key.startsWith('thumbnail:'))
    .map((key) => {
      const value = localStorage.getItem(key) ?? ''
      // Old thumbnails without a timestamp go first.
      return { key, time: Number(value.match(/^(\d+):/)?.[1] ?? 0), size: value.length }
    })
    .sort((a, b) => a.time - b.time)
  let used = entries.reduce((n, entry) => n + entry.size, 0)
  return (key: string, image: string) => {
    const time = Date.now()
    const value = time + ':' + image
    const size = value.length
    if (size > thumbnailLimit) return
    const index = entries.findIndex((e) => e.key === key)
    if (index >= 0) used -= entries.splice(index, 1)[0].size
    for (;;) {
      if (used + size <= thumbnailLimit) {
        try {
          localStorage.setItem(key, value)
          entries.push({ key, time, size })
          used += size
          return
        } catch (error) {
          if (!(error instanceof DOMException) || error.name !== 'QuotaExceededError') throw error
        }
      }
      const oldest = entries.shift()
      if (!oldest) return
      localStorage.removeItem(oldest.key)
      used -= oldest.size
    }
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
      let cacheThumbnail: ReturnType<typeof thumbnailWriter> | undefined
      try {
        for (const { id, thumbnailKey } of library.assets) {
          const target = gallery.current?.querySelector<HTMLImageElement>('[data-id="' + id + '"]')
          if (!target || id === busy) continue
          const key = 'thumbnail:' + library.path + ':' + id
          try {
            const cached = localStorage.getItem(key)?.replace(/^\d+:/, '')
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
            cacheThumbnail ??= thumbnailWriter()
            cacheThumbnail(key, thumbnailKey + url)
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
