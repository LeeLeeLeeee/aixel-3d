import { useEffect, useState, type ReactNode } from 'react'
import { ToolIcon as Icon, type IconName } from './common/ToolIcon'
import type { createView } from './view'

// Changing the tool or frame mid-drag would redirect or strand the edit.
let held = false
for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const)
  window.addEventListener(type, (e) => (held = e.buttons !== 0), true)
export const dragging = () => held

type View = Awaited<ReturnType<typeof createView>>

export function Tool({
  icon,
  label,
  title,
  active,
  onClick
}: {
  icon: IconName
  label: string
  title?: string
  active?: boolean
  onClick?: () => void
}) {
  return (
    <button disabled={!onClick} aria-pressed={active} onClick={onClick} title={title || label}>
      <Icon name={icon} size={21} />
      {label}
    </button>
  )
}

export function ViewTools({
  view,
  children,
  preview,
  grid = view?.grid
}: {
  view?: View
  children?: ReactNode
  preview: ReactNode
  grid?: { visible: boolean }
}) {
  const [show, setShow] = useState(true)
  useEffect(() => {
    if (!grid) return
    grid.visible = show
    view?.draw()
  }, [view, show, grid])
  return (
    <div className="tools">
      {children}
      <button onClick={() => view?.rotate(0)}>정면</button>
      <button onClick={() => view?.rotate(view.grid ? Math.PI / 2 : -Math.PI / 2)}>옆</button>
      <button onClick={() => view?.rotate(Math.PI)}>뒤</button>
      <button
        className="icon push"
        title="바닥 격자"
        aria-label="바닥 격자"
        aria-pressed={show}
        onClick={() => setShow(!show)}
      >
        <Icon name="grid" />
      </button>
      <button popoverTarget="example">
        <Icon name="image" />
        예시 장면
      </button>
      <div id="example" popover="auto">
        {preview}
      </div>
      <button className="icon" title="시점 초기화" aria-label="시점 초기화" onClick={() => view?.rotate()}>
        <Icon name="fit" />
      </button>
    </div>
  )
}

export function Status({ view, children }: { view?: View; children: ReactNode }) {
  const [zoom, setZoom] = useState(100)
  useEffect(() => view?.onZoom(setZoom), [view])
  return (
    <div className="statusBar">
      {children}
      <button className="icon push" aria-label="축소" onClick={() => view?.zoomBy(1 / 1.2)}>
        <Icon name="zoom_out" />
      </button>
      <b>{zoom}%</b>
      <button className="icon" aria-label="확대" onClick={() => view?.zoomBy(1.2)}>
        <Icon name="zoom_in" />
      </button>
      <button className="icon" aria-label="전체 보기" onClick={() => view?.rotate()}>
        <Icon name="fit" />
      </button>
    </div>
  )
}
