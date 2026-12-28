import { useEffect, useRef, useState } from 'react'
import { grass, soil, paintFloor, tiles, random, type Floor } from '../shared/floor'
import type { Game } from '../shared/pictures'

// 방 편집기의 씨앗 1, 여섯 그림의 가중치가 같을 때의 선택 순서.
function variant(i: number, j: number) {
  let hash = 1 ^ Math.imul(i, 2654435761) ^ Math.imul(j, 2246822519)
  hash = Math.imul(hash ^ (hash >>> 16), 2246822507)
  hash = Math.imul(hash ^ (hash >>> 13), 3266489909)
  return Math.floor((((hash ^ (hash >>> 16)) >>> 0) / 4294967296) * 6)
}
function draw(canvas: HTMLCanvasElement, p: Floor) {
  const w = p.tileSize,
    h = w / 2
  const { edges, variants, lower, flowers, light } = paintFloor(p)
  const ctx = canvas.getContext('2d')!
  const { width, height } = canvas
  const frame = ctx.createImageData(width, height)
  const ox = Math.floor(width / 2),
    oy = Math.floor(height * 0.62)
  // 64×64 견본 방의 (26,42)칸 한가운데를 발밑에 둔다.
  const path = (i: number, j: number) => i < 5 && j < 2 && (i >= 1 || j >= -2)
  const shifts = [
    [0, -1],
    [1, -1],
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1]
  ]
  const radius = Math.ceil(width / w + (2 * height) / w) + 3
  const details: number[][] = []
  for (let i = -radius; i <= radius; i++)
    for (let j = -radius; j <= radius; j++) {
      const x = ox + (i - j - 1) * h,
        y = oy + Math.round(((i + j) * h) / 2) - Math.round(h / 2)
      if (x <= -w || y <= -h || x >= width || y >= height) continue
      const bits = shifts.reduce((m, [dx, dy], k) => m + (path(i + dx, j + dy) ? 1 << k : 0), 0)
      const mask = path(i, j) ? bits : -1
      let normalized = bits
      for (const [diagonal, sides] of [
        [2, 5],
        [8, 20],
        [32, 80],
        [128, 65]
      ])
        if ((bits & sides) !== sides) normalized &= ~diagonal
      const index = tiles.findIndex(({ bitmask }) => bitmask === normalized)
      const n = variant(i + 26, j + 42)
      const tile =
        mask !== -1 && mask !== 255
          ? edges[index]
          : n
            ? variants[(mask === 255 ? 0 : 5) + n - 1]
            : mask === 255
              ? edges[46]
              : lower
      if (mask === -1 && !bits && flowers.length && random(j, i) < 0.034)
        details.push([x, y, Math.floor(random(i, j) * flowers.length)])
      for (let v = 0; v < h; v++)
        for (let u = 0; u < w; u++) {
          if (x + u < 0 || x + u >= width || y + v < 0 || y + v >= height) continue
          const a = (v * w + u) * 4,
            b = ((y + v) * width + x + u) * 4
          if (!tile[a + 3]) continue
          const sx = (x + u - ox) / w + 24,
            sy = (y + v - oy + Math.round(h / 2)) / w + 17
          const col = Math.floor(sx),
            row = Math.floor(sy),
            tx = sx - col,
            ty = sy - row
          const sample = (dy: number) =>
            light[((row + dy) & 31) * 64 + (col & 63)] * (1 - tx) +
            light[((row + dy) & 31) * 64 + ((col + 1) & 63)] * tx
          const tint = Math.round(sample(0) * (1 - ty) + sample(1) * ty)
          for (let k = 0; k < 3; k++) frame.data[b + k] = tile[a + k] + tint
          frame.data[b + 3] = 255
        }
    }
  ctx.putImageData(frame, 0, 0)
  const stamp = document.createElement('canvas')
  stamp.width = w
  stamp.height = h
  for (const [x, y, n] of details) {
    stamp.getContext('2d')!.putImageData(new ImageData(flowers[n], w, h), 0, 0)
    ctx.drawImage(stamp, x, y)
  }
}

type Props = {
  send: (p: Floor) => Promise<boolean>
  header: (
    status: string,
    undo: (() => void) | undefined,
    redo: (() => void) | undefined,
    locked: boolean
  ) => React.ReactNode
}
function Yard({
  game,
  send,
  header,
  picker,
  remember
}: Props & { game: Game; picker: React.ReactNode; remember: (p: Floor) => void }) {
  const [steps, record] = useState<Floor[]>([
    game.floor ?? {
      gameId: game.gameId,
      version: game.version,
      tileSize: game.tileSize,
      lawn: grass[0],
      road: soil[0],
      shade: 12,
      flowers: true
    }
  ])
  const [cursor, seek] = useState(0)
  const p = steps[cursor]
  const [saving, busy] = useState(false)
  const [error, fail] = useState('')
  const revision = useRef(0)
  const drag = useRef<number | null>(null)
  async function save(floor: Floor) {
    const token = ++revision.current
    mark(false)
    busy(true)
    fail('')
    const result = await window.studio({ op: 'paint', floor }).catch(() => ({ error: '바닥을 저장하지 못했습니다.' }))
    if (token !== revision.current) return
    busy(false)
    if (result.error) return fail(result.error)
    remember(floor)
  }
  function move(to: number) {
    seek(to)
    void save(steps[to])
  }
  const canvas = useRef<HTMLCanvasElement>(null)
  const [sent, mark] = useState(false)
  useEffect(() => {
    const c = canvas.current!
    const observer = new ResizeObserver(() => {
      c.width = c.clientWidth
      c.height = c.clientHeight
      draw(c, p)
    })
    observer.observe(c)
    return () => observer.disconnect()
  }, [p])
  function change(q: Partial<Floor>) {
    const next = { ...p, ...q }
    const updated = [...steps.slice(0, (drag.current ?? cursor) + 1), next]
    record(updated)
    seek(updated.length - 1)
    void save(next)
  }
  const locked = saving || !!error
  const status = saving ? '저장 중' : error ? '저장 못 함' : sent ? '' : '자동 저장됨'
  const { guide } = game
  return (
    <>
      {header(
        status,
        cursor ? () => move(cursor - 1) : undefined,
        cursor + 1 < steps.length ? () => move(cursor + 1) : undefined,
        locked
      )}
      <main className="sending yard">
        <aside>
          <h2>마당 바닥</h2>
          <div inert={locked}>{picker}</div>
          {p.tileSize % 4 !== 0 && <small>이 너비에서는 칸 사이에 1px 틈이 보일 수 있어요.</small>}
          {error && (
            <div role="alert">
              {error}
              <button onClick={() => save(p)}>다시 저장</button>
            </div>
          )}
          <hr />
          {(['lawn', 'road'] as const).map((key) => {
            const label = key === 'lawn' ? '잔디' : '흙길'
            return (
              <div className="swatches" key={key}>
                <strong>{label}</strong>
                <div className="row">
                  {(key === 'lawn' ? grass : soil).map((color, i) => (
                    <button
                      key={color}
                      aria-label={label + ' ' + (i + 1)}
                      aria-pressed={color === p[key]}
                      onClick={() => change({ [key]: color })}
                      disabled={p[key] === color}
                      style={{ background: color }}
                    >
                      {p[key] === color ? '✓' : ''}
                    </button>
                  ))}
                </div>
              </div>
            )
          })}
          <hr />
          <label className="row">
            바닥 명암
            <input
              type="range"
              min={0}
              max={16}
              style={{ width: 145, padding: 0, accentColor: '#176959' }}
              value={p.shade}
              onPointerDown={(e) => {
                drag.current = cursor
                e.currentTarget.setPointerCapture(e.pointerId)
              }}
              onLostPointerCapture={() => {
                drag.current = null
              }}
              onChange={(e) => change({ shade: Number(e.target.value) })}
            />
          </label>
          <label>
            <input
              style={{ width: 16, accentColor: '#176959' }}
              type="checkbox"
              checked={p.flowers}
              onChange={(e) => change({ flowers: e.target.checked })}
            />{' '}
            잔디에 들꽃 흩뿌리기
          </label>
          <small>꽃은 방에서 옮기거나 뺄 수 있어요.</small>
          <hr />
          <small>
            한 칸 {p.tileSize} × {p.tileSize / 2}px · 경계 포함 47장
            <br />
            방에서 흙길을 칠하면 가장자리가 이어져요.
          </small>
          <button
            disabled={locked}
            className="primary"
            style={{ marginTop: 'auto' }}
            onClick={async () => mark(await send(p))}
          >
            게임에 보내기
          </button>
          {sent && <small>게임 앱의 「aixel에서 가져오기」에서 이 보관함을 고르세요.</small>}
        </aside>
        <section style={{ position: 'relative', overflow: 'hidden' }}>
          <canvas ref={canvas} style={{ width: '100%', height: '100%' }} />
          {guide && (
            <>
              <div
                style={{
                  position: 'absolute',
                  top: '62%',
                  left: '50%',
                  transform: 'translate(-50%,-50%)',
                  background: '#28492b44',
                  borderRadius: '50%',
                  filter: 'blur(4px)',
                  width: 92,
                  height: 26
                }}
              />
              <img
                src={guide.url}
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '62%',
                  transform: 'translate(-50%,-' + guide.ground + 'px)'
                }}
              />
            </>
          )}
          <strong
            style={{
              position: 'absolute',
              left: 20,
              top: 20,
              background: '#fffef4de',
              padding: '9px 14px',
              borderRadius: 12
            }}
          >
            쿼터뷰 · 게임 크기 1배
          </strong>
          <small
            style={{
              position: 'absolute',
              bottom: 20,
              right: 20,
              background: '#fffef4de',
              padding: '8px 14px',
              borderRadius: 12
            }}
          >
            {guide ? guide.name + ' 곁에서 보기' : '이 게임에 캐릭터를 보내면 함께 볼 수 있어요.'}
          </small>
        </section>
      </main>
    </>
  )
}
export function FloorEditor({ send, header }: Props) {
  const [games, load] = useState<Game[]>([]),
    [index, pick] = useState(0),
    [error, report] = useState('')
  useEffect(() => {
    window
      .studio({ op: 'games', id: 0 })
      .then((r) =>
        r.games
          ? load(r.games.filter((g) => g.view === 'quarter' && g.tileSize % 2 === 0))
          : report(r.error || '게임 설정을 읽지 못했습니다.')
      )
  }, [])
  const game = games[index]
  if (!game)
    return (
      <>
        {header('', undefined, undefined, false)}
        <p>{error || '게임 설정을 읽고 있어요…'}</p>
      </>
    )
  const picker = (
    <select aria-label="보낼 게임" value={index} onChange={(e) => pick(Number(e.target.value))}>
      {games.map((g, i) => (
        <option key={g.gameId} value={i}>
          {g.name}
        </option>
      ))}
    </select>
  )
  return (
    <Yard
      key={game.gameId}
      game={game}
      picker={picker}
      send={send}
      header={header}
      remember={(floor) => load(games.map((g) => (g === game ? { ...game, floor } : g)))}
    />
  )
}
