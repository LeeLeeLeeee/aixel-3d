import { useEffect, useRef, useState } from 'react'
import type { Model } from '../shared/studio'
import { counts, labels, timing, views, type Pictures, type View } from '../shared/pictures'
import { photograph, type Preview, type Settings } from './photograph'
import './send.css'

function Frame({ sheet, index, width }: { sheet: HTMLCanvasElement; index: number; width: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = ref.current!.getContext('2d')!
    ctx.clearRect(0, 0, width, sheet.height)
    ctx.drawImage(sheet, -index * width, 0)
  }, [index, sheet, width])
  return <canvas width={width} height={sheet.height} ref={ref} />
}

const cutName = (n: number) => (n < 0 ? '대기' : n + 1 + '컷')
export function Send({
  model,
  send,
  saved,
  settings,
  set,
  onSway,
  onPart
}: {
  model: Model
  send: (pictures: Pictures) => Promise<boolean>
  settings: Settings
  set: (s: Settings) => void
  onSway: () => void
  onPart: (key: string) => void
  saved: string
}) {
  const [preview, show] = useState<Preview>()
  const [error, fail] = useState('')
  const [playing, play] = useState(true)
  const [cut, select] = useState(0)
  const [done, finish] = useState(false)
  const { view, pixels, count } = settings
  const walk = model.draft.walk!
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    show(undefined)
    fail('')
    finish(false)
    select(0)
    if (!Number.isInteger(pixels) || pixels < 32 || pixels > 512) {
      fail('키를 32~512 사이의 정수로 정해 주세요.')
      return
    }
    const timer = setTimeout(
      () =>
        photograph(model, settings, signal).then(
          (result) => {
            if (!signal.aborted) show(result)
          },
          (error) => {
            if (!signal.aborted) fail(error.message)
          }
        ),
      150
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [model, settings])
  useEffect(() => {
    if (!playing || !preview) return
    const timer = setInterval(() => select((i) => (i + 1) % count), 2000 / (walk.rate * count))
    return () => clearInterval(timer)
  }, [playing, preview, walk, count])
  const row = preview?.pictures
  const bytes = row?.sheets.reduce((sum, s) => sum + s.idle.length * 2 + s.walk.length, 0) ?? 0
  const costs = row ? views[view].directions.map((dir) => timing(walk, row, dir)) : []
  function jump(n: number) {
    play(false)
    select(n)
  }
  const blocked = preview?.previews.filter((p) => p.blocked.length)
  return (
    <main className="sending">
      <aside>
        <h2>게임에 보낼 그림</h2>
        <select aria-label="시점" value={view} onChange={(e) => set({ ...settings, view: e.target.value as View })}>
          {Object.entries(views).map(([k, v]) => (
            <option key={k} value={k}>
              {v.name} · {v.directions.length}방향
            </option>
          ))}
        </select>
        <label className="row">
          키 · 대기 자세
          <input
            type="number"
            min={32}
            max={512}
            aria-label="출력 키"
            value={pixels || ''}
            onChange={(e) => set({ ...settings, pixels: Number(e.target.value) })}
          />
          px
        </label>
        <div className="row">
          걷기
          {counts.map((n) => (
            <button key={n} aria-pressed={count === n} onClick={() => set({ ...settings, count: n })}>
              {n}컷
            </button>
          ))}
        </div>
        {row && (
          <>
            <small>
              한 컷 {row.width} × {row.height} px
              <br />
              걷기 한 장 {row.width * count} × {row.height} px
              <br />
              PNG {row.sheets.length * 3}장 · {(bytes / 1024).toFixed(0)} KB
            </small>
            <hr />
            <h2>걸음에 맞는 속도</h2>
            {costs.map(({ step, speed }, i) =>
              i === 0 || (i === 1 && view === 'top-down') ? (
                <div className="row" key={i}>
                  <small>
                    {view === 'top-down' ? (i ? '좌우' : '위아래') : '한 걸음'} {step.toFixed(1)} px
                  </small>
                  <b>{speed.toFixed(1)} px/초</b>
                </div>
              ) : null
            )}
            <small>
              {costs.some((c) => c.strides) && '게임에서 이보다 빨리 움직이면 발도 빨라져요. '}
              {costs.some((c) => !c.strides) && '한 컷에 1px 미만인 방향은 시간으로 재생해요. '}
              게임 속도는 그대로 둡니다.
            </small>
          </>
        )}
        <div className="stats">
          <small>
            {done && saved.includes('보냄') ? (
              <b>
                {saved}
                <br />
              </b>
            ) : null}
            게임 앱의 「aixel에서 가져오기」에서 이 보관함을 고르세요.
          </small>
          <button className="primary" disabled={!row} onClick={async () => row && finish(await send(row))}>
            게임에 보내기
          </button>
        </div>
      </aside>
      <div className="proof">
        <div className="row">
          <h2>{views[view].name} · 게임 크기 1배</h2>
          <small>투명 배경　·　바닥 그림자는 게임에서</small>
        </div>
        {!row || !preview ? (
          <p>{error || '방향마다 걷는 모습을 찍고 있어요…'}</p>
        ) : (
          <>
            <div className={'sheets ' + view}>
              {preview.previews.map(({ dir, walk, idle, blocked }) => (
                <div key={dir}>
                  <Frame sheet={cut < 0 ? idle : walk} index={Math.max(0, cut)} width={row.width} />
                  <b className={blocked.includes(cut) ? 'occluded' : ''}>
                    {labels[dir]}
                    {blocked.includes(cut) && ' · 눈 가림'}
                  </b>
                </div>
              ))}
            </div>
            {!!blocked?.length && (
              <div className="occluded">
                눈 가림
                {blocked.map((p) => (
                  <button key={p.dir} onClick={() => jump(p.blocked.find((i) => i > cut) ?? p.blocked[0])}>
                    {labels[p.dir]} · {p.blocked.map(cutName).join(', ')}
                  </button>
                ))}
                <button onClick={onSway}>뒤뚱거림 ›</button>
                {[...new Set(blocked.flatMap((p) => [...p.blockers]))].map((key) => (
                  <button key={key} onClick={() => onPart(key)}>
                    {model.draft.edits[key]?.label || model.parts.find((p) => p.key === key)?.name} ›
                  </button>
                ))}
              </div>
            )}
            <div className="cuts">
              <button onClick={() => jump(-1)} aria-pressed={cut < 0}>
                대기
              </button>
              <button onClick={() => play(!playing)}>{playing ? '멈춤' : '재생'}</button>
              {Array.from({ length: count }, (_, i) => (
                <button
                  key={i}
                  className={blocked?.some((p) => p.blocked.includes(i)) ? 'warn' : ''}
                  aria-pressed={cut === i}
                  onClick={() => jump(i)}
                >
                  {i + 1}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </main>
  )
}
