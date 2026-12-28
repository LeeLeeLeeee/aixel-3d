import { useRef, useState } from 'react'
import type { Area, PropPicture } from '../shared/pictures'
type Cells = PropPicture['footprint']

export function gridY(p: PropPicture, centreY: number, { start: [i, j] }: Area) {
  const [cols, rows] = p.footprint
  if (p.view && p.view !== 'quarter') return p.anchor[1] + (j - rows) * p.tileSize
  return centreY + ((i + j - (cols + rows) / 2) * Math.floor(p.tileSize / 2)) / 2
}

export function gridPadding(y: number) {
  return Math.ceil(Math.max(0, 16 - y))
}

export function Footprint({
  picture: p,
  centreY,
  area,
  change,
  children
}: {
  picture: PropPicture
  centreY: number
  area: Area
  change: (cells: Area) => void
  children: React.ReactNode
}) {
  const grab = useRef<{ axis: 0 | 1; sign: number; x: number; y: number; zoom: number } | null>(null)
  const [drag, move] = useState<Area>()
  const {
    cells: [a, b],
    start: [i0, j0]
  } = drag ?? area
  const [cols, rows] = p.footprint
  const [i, j] = area.start
  const [nx, ny] = area.cells
  const w = p.tileSize,
    h = Math.floor(w / 2)
  const flat = p.view && p.view !== 'quarter'
  const cornerX = flat
    ? p.anchor[0] + i * w - Math.floor((cols * w) / 2)
    : p.anchor[0] + ((i - j + (rows - cols) / 2) * w) / 2
  const cornerY = gridY(p, centreY, area)
  const padX = flat
    ? Math.max(0, 16 - cornerX, cornerX + nx * w + 16 - p.width)
    : Math.ceil(Math.max(0, (ny * w) / 2 + 16 - cornerX, cornerX + (nx * w) / 2 + 16 - p.width))
  const padY = flat
    ? Math.max(0, cornerY + ny * w + 16 - p.height)
    : Math.ceil(Math.max(0, cornerY + ((nx + ny) * h) / 2 + 16 - p.height))
  const top = gridPadding(cornerY)
  const width = p.width + 2 * padX,
    height = top + p.height + padY
  function point(i: number, j: number) {
    const x = i + i0 - cols / 2,
      y = j + j0 - rows / 2
    if (flat)
      return [
        padX + p.anchor[0] - Math.floor((cols * w) / 2) + (i + i0) * w,
        top + p.anchor[1] + (j + j0 - rows) * w
      ]
    return [padX + p.anchor[0] + ((x - y) * w) / 2, top + centreY + ((x + y) * h) / 2]
  }
  const grid = [0, 1]
    .map((axis) =>
      Array.from({ length: (axis ? b : a) + 1 }, (_, i) =>
        axis ? 'M' + point(0, i) + 'L' + point(a, i) : 'M' + point(i, 0) + 'L' + point(i, b)
      ).join('')
    )
    .join('')
  return (
    <div style={{ position: 'relative', padding: `${top}px ${padX}px ${padY}px` }}>
      {children}
      <svg
        width={width}
        height={height}
        style={{ position: 'absolute', inset: 0, overflow: 'visible', touchAction: 'none' }}
        onPointerMove={(e) => {
          const g = grab.current
          if (!g) return
          const delta = flat
            ? (g.axis ? e.clientY - g.y : e.clientX - g.x) / w / g.zoom
            : (((g.axis === 0 ? 1 : -1) * (e.clientX - g.x)) / w + (e.clientY - g.y) / h) / g.zoom
          const next: Cells = [...area.cells],
            start: Cells = [...area.start]
          const old = next[g.axis]
          next[g.axis] = Math.max(1, Math.min(32, Math.round(old + g.sign * delta)))
          if (g.sign < 0) start[g.axis] += old - next[g.axis]
          move({ start, cells: next, measured: p.footprint })
        }}
        onPointerUp={() => {
          if (grab.current && drag) change(drag)
          grab.current = null
          move(undefined)
        }}
        onPointerCancel={() => {
          grab.current = null
          move(undefined)
        }}
      >
        <path
          d={'M' + point(0, 0) + 'L' + point(a, 0) + 'L' + point(a, b) + 'L' + point(0, b) + 'Z'}
          stroke="#fff"
          strokeWidth="5"
          fill="#fb794d26"
        />
        <path d={grid} stroke="#222" opacity=".55" />
        {([0, 1] as const).flatMap((axis) =>
          [-1, 1].map((sign) => {
            const i = sign === 1 ? (axis ? b : a) : 0
            const [x, y] = axis ? point(a / 2, i) : point(i, b / 2)
            const d = axis ? 'M' + point(0, i) + 'L' + point(a, i) : 'M' + point(i, 0) + 'L' + point(i, b)
            return (
              <g
                key={axis + ' ' + sign}
                style={{
                  cursor: flat ? (axis ? 'ns-resize' : 'ew-resize') : axis ? 'nesw-resize' : 'nwse-resize'
                }}
                onPointerDown={(e) => {
                  const svg = e.currentTarget.ownerSVGElement!
                  svg.setPointerCapture(e.pointerId)
                  grab.current = {
                    axis,
                    sign,
                    x: e.clientX,
                    y: e.clientY,
                    zoom: svg.getBoundingClientRect().width / width
                  }
                }}
              >
                <path d={d} stroke="var(--accent)" strokeWidth={3} />
                <path d={d} stroke="transparent" strokeWidth={16} />
                <circle cx={x} cy={y} r={8} fill="var(--accent)" stroke="white" strokeWidth="3" />
              </g>
            )
          })
        )}
        {drag && (
          <text
            x={padX + p.anchor[0]}
            y={top + centreY - 12}
            textAnchor="middle"
            stroke="white"
            strokeWidth={5}
            paintOrder="stroke"
            fontWeight={700}
          >
            {a} × {b}칸
          </text>
        )}
      </svg>
    </div>
  )
}
