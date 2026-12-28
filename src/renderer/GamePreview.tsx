import { useEffect, useState, type RefObject } from 'react'
import { views, type Game } from '../shared/pictures'
import type { createView } from './view'

export function GamePreview({
  canvas,
  target,
  view
}: {
  canvas: RefObject<HTMLCanvasElement | null>
  target?: Game
  view?: Awaited<ReturnType<typeof createView>>
}) {
  // The size is measured from the standing model, so a reloaded list must not measure again mid-motion.
  useEffect(() => view?.setGame(target), [view, target?.view, target?.screenHeight, target?.referenceHeight])
  const [zoom, setZoom] = useState(false)
  const name = views[target?.view ?? 'quarter'].name
  const height = target?.screenHeight ?? 1080
  const enlarged = zoom && target?.referenceHeight
  const size = target?.referenceHeight ? `기준 키 ${target.referenceHeight}px` : `${Math.round(135000 / height) / 10}%`
  return (
    <>
      <div className="frame">
        <div>
          <canvas ref={canvas} aria-label={name} style={enlarged ? { transform: `scale(${height / 135})` } : undefined} />
        </div>
        {target?.referenceHeight && (
          <button onClick={() => setZoom(!zoom)} aria-pressed={zoom}>
            <small>{zoom ? '전체 보기' : '실제 크기'}</small>
          </button>
        )}
      </div>
      <div className="row">
        <b>{name}</b>
        <small>{Math.round(height * 16 / 9)} × {height} · {size}</small>
      </div>
    </>
  )
}
