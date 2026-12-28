import { useEffect, useRef, useState } from 'react'
import type { Model } from '../shared/studio'
import {
  counts,
  labels,
  timing,
  views,
  type Game,
  type PropPicture,
  type Pictures,
  type View
} from '../shared/pictures'
import { photograph, type Preview, type Settings } from './photograph'
import { photographProp } from './prop'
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

const cutName = (n: number) => n + 1 + '컷'
type SendProps = {
  model: Model
  saved: string
  send: (pictures: Pictures | PropPicture) => Promise<boolean>
  onSway: () => void
  onPart: (key: string) => void
}
export function Send(props: SendProps) {
  const [games, load] = useState<Game[]>([])
  const [message, report] = useState('게임 설정을 읽고 있어요…')
  const [index, choose] = useState(0)
  useEffect(() => {
    window
      .studio({ op: 'games', id: props.model.id })
      .then((r) => (r.games ? load(r.games) : report(r.error || '게임 설정을 읽지 못했습니다.')))
  }, [props.model.id])
  // A send changes the saved size of its game. Read it again before showing that game.
  async function pick(i: number) {
    const { games: fresh } = await window.studio({ op: 'games', id: props.model.id })
    if (!fresh) return
    load(games.map((g) => fresh.find((f) => f.gameId === g.gameId) ?? g))
    choose(i)
  }
  const game = games[index]
  if (!game) return <p>{message}</p>
  const picker =
    games.length > 1 ? (
      <select aria-label="보낼 게임" value={index} onChange={(e) => void pick(Number(e.target.value))}>
        {games.map((g, i) => (
          <option key={g.gameId} value={i}>
            {g.name}
          </option>
        ))}
      </select>
    ) : null
  const options = { ...props, game, picker }
  return props.model.draft.walk ? <Character key={game.gameId} {...options} /> : <Prop key={game.gameId} {...options} />
}

type Panel = SendProps & { game: Game; picker: React.ReactNode }
function Prop({ game, model, picker, send, saved }: Panel) {
  const [percent, resize] = useState(game.percent ?? 100)
  const [tile, change] = useState(game.tileSize)
  const [result, show] = useState<Awaited<ReturnType<typeof photographProp>>>()
  const [message, fail] = useState('')
  const [done, finish] = useState(false)
  const { guide } = game
  const pair = useRef<HTMLDivElement>(null)
  const [fit, adjust] = useState(100)
  const [actual, toggle] = useState(false)
  useEffect(() => {
    const box = pair.current
    if (!box) return
    const content = box.firstElementChild as HTMLElement
    const observer = new ResizeObserver(() =>
      adjust(
        Math.min(
          100,
          Math.floor(100 * Math.min(box.clientWidth / content.offsetWidth, box.clientHeight / content.offsetHeight))
        )
      )
    )
    observer.observe(box)
    observer.observe(content)
    return () => observer.disconnect()
  }, [result])
  useEffect(() => {
    show(undefined)
    fail('')
    finish(false)
    if (game.gameId && game.view !== 'quarter') return fail('소품은 쿼터뷰 게임으로 보낼 수 있어요.')
    if (!Number.isInteger(percent) || percent < 5 || percent > 500)
      return fail('크기를 5~500 사이의 정수로 정해 주세요.')
    if (!Number.isInteger(tile) || tile < 8 || tile > 64) return fail('한 칸의 너비는 8~64px입니다.')
    const controller = new AbortController()
    const timer = setTimeout(
      () =>
        photographProp(model, game, percent, tile, controller.signal).then(
          (r) => {
            if (!controller.signal.aborted) show(r)
          },
          (e) => {
            if (!controller.signal.aborted) fail(e.message)
          }
        ),
      150
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [game, model, percent, tile])
  const p = result?.picture
  return (
    <main className="sending">
      <aside>
        <h2>게임에 보낼 소품</h2>
        {picker}
        <div className="row">
          게임 기준<b>1m당 {(game.scale ?? 64).toFixed(2)}px</b>
        </div>
        <label className="row">
          한 칸 너비
          <input
            type="number"
            aria-label="한 칸 너비"
            value={tile || ''}
            min={8}
            max={64}
            disabled={!!game.gameId}
            onChange={(e) => change(Number(e.target.value))}
          />
          px
        </label>
        <hr />
        <label className="row">
          이 소품 크기
          <input
            type="number"
            aria-label="소품 크기"
            min={5}
            max={500}
            step={5}
            value={percent || ''}
            onChange={(e) => resize(Number(e.target.value))}
          />
          %
        </label>
        <input
          type="range"
          min={5}
          max={500}
          step={5}
          aria-label="소품 크기 조절"
          value={percent}
          onChange={(e) => resize(Number(e.target.value))}
        />
        <div className="row">
          <small>이 소품만 바뀌어요.</small>
          <button onClick={() => resize(100)}>처음 크기로</button>
        </div>
        {result && p && (
          <>
            <hr />
            <div className="row">
              막는 영역<b>{p.footprint.join(' × ')}칸</b>
            </div>
            <small>
              바닥에 닿는 곳이 {result.size.x.toFixed(1)} × {result.size.z.toFixed(1)}칸이에요. 게임에서는 한 칸 단위로
              막아요.
            </small>
            <small>
              PNG 한 장 · {p.width} × {p.height}px
              <br />
              그림에 바닥 그림자 포함
            </small>
          </>
        )}
        <div className="stats">
          <small>
            {done && saved.includes('보냄') && (
              <b>
                {saved}
                <br />
              </b>
            )}
            게임 앱의 「aixel에서 가져오기」에서 이 보관함을 고르세요.
          </small>
          <button className="primary" disabled={!p} onClick={async () => p && finish(await send(p))}>
            게임에 보내기
          </button>
        </div>
      </aside>
      <div className="proof">
        <div className="row">
          <h2>쿼터뷰 · {actual || fit === 100 ? '게임 크기 1배' : fit + '%'}</h2>
          <small>{guide ? guide.name + ' 옆에서 보기' : '쿼터뷰 캐릭터를 먼저 보내면 나란히 볼 수 있어요.'}</small>
          {(fit < 100 || actual) && (
            <button onClick={() => toggle(!actual)}>{actual ? '전체 보기' : '1배로 보기'}</button>
          )}
        </div>
        {p && result ? (
          <div className="pair" ref={pair}>
            <div className="paired" style={{ zoom: actual ? 1 : fit / 100 }}>
              <div style={{ paddingTop: Math.max(0, (guide?.ground ?? 0) - result.centreY) }}>
                <Frame sheet={result.image} index={0} width={p.width} />
              </div>
              {guide && (
                <img
                  alt={guide.name}
                  src={guide.url}
                  style={{ marginTop: Math.max(0, result.centreY - guide.ground) }}
                />
              )}
            </div>
          </div>
        ) : (
          <p>{message || '소품을 찍고 있어요…'}</p>
        )}
      </div>
    </main>
  )
}

function Character({ game, picker, model, send, saved, onSway, onPart }: Panel) {
  const [settings, set] = useState<Settings>({
    view: game.view,
    gameId: game.gameId,
    version: game.version,
    scale: game.scale,
    count: game.count ?? 12,
    idle: game.idle ?? 24
  })
  const [preview, show] = useState<Preview>()
  const [error, fail] = useState('')
  const [playing, play] = useState(true)
  const [cut, select] = useState(0)
  const [done, finish] = useState(false)
  const { view, pixels, count, idle } = settings
  const [motion, switchTo] = useState<'걷기' | '대기'>('걷기')
  const current = preview?.pictures.motions.find((m) => m.name === motion)
  const walk = model.draft.walk!
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    show(undefined)
    fail('')
    finish(false)
    select(0)
    if (pixels !== undefined && (!Number.isInteger(pixels) || pixels < 32 || pixels > 512)) {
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
    if (!playing || !current) return
    const timer = setTimeout(() => select((i) => (i + 1) % current.count), current.durations[cut])
    return () => clearTimeout(timer)
  }, [playing, current, cut])
  const row = preview?.pictures
  const bytes = row?.motions.flatMap((m) => m.directions).reduce((sum, s) => sum + s.png.length, 0) ?? 0
  const costs = row ? views[view].directions.map((dir) => timing(walk, { ...row, count }, dir)) : []
  function jump(n: number) {
    play(false)
    select(n)
  }
  const selected = preview?.previews.filter((p) => p.name === motion)
  const blocked = selected?.filter((p) => p.blocked.length)
  return (
    <main className="sending">
      <aside>
        <h2>게임에 보낼 그림</h2>
        {picker}
        <select
          disabled={!!game.gameId}
          aria-label="시점"
          value={view}
          onChange={(e) => set({ ...settings, view: e.target.value as View })}
        >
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
            value={pixels === undefined ? (preview?.pixels ?? '') : pixels || ''}
            onChange={(e) => set({ ...settings, scale: undefined, pixels: Number(e.target.value) })}
          />
          px
        </label>
        <div className="row">
          걷기
          {counts.map((n) => (
            <button
              key={n}
              aria-pressed={count === n}
              onClick={() => {
                switchTo('걷기')
                set({ ...settings, count: n })
              }}
            >
              {n}컷
            </button>
          ))}
        </div>
        <div className="row">
          대기
          {counts.map((n) => (
            <button
              key={n}
              aria-pressed={idle === n}
              onClick={() => {
                switchTo('대기')
                set({ ...settings, idle: n })
              }}
            >
              {n}컷
            </button>
          ))}
        </div>
        {row && (
          <>
            <small>
              대기 3초 · 24컷 권장
              <br />
              1m당 {row.scale.toFixed(2)}px · 한 컷 {row.width} × {row.height} px
              <br />
              걷기 한 장 {row.width * count} × {row.height} px
              <br />
              PNG {views[view].directions.length * row.motions.length}장 · {(bytes / 1024).toFixed(0)} KB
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
              {selected?.map(({ dir, sheet, blocked }) => (
                <div key={dir}>
                  <Frame sheet={sheet} index={cut} width={row.width} />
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
                {motion === '걷기' && <button onClick={onSway}>뒤뚱거림 ›</button>}
                {[...new Set(blocked.flatMap((p) => [...p.blockers]))].map((key) => (
                  <button key={key} onClick={() => onPart(key)}>
                    {model.draft.edits[key]?.label || model.parts.find((p) => p.key === key)?.name} ›
                  </button>
                ))}
              </div>
            )}
            <div className="cuts">
              {(['걷기', '대기'] as const).map((name) => (
                <button
                  key={name}
                  onClick={() => {
                    switchTo(name)
                    select(0)
                  }}
                  aria-pressed={motion === name}
                >
                  {name}
                </button>
              ))}
              <button onClick={() => play(!playing)}>{playing ? '멈춤' : '재생'}</button>
              {Array.from({ length: current?.count ?? 0 }, (_, i) => (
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
