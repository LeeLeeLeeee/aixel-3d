import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { attached, pairGesture } from '../shared/gesture'
import type { Model } from '../shared/studio'
import {
  counts,
  isWalk,
  isIdle,
  fitArea,
  labels,
  pictureShift,
  timing,
  views,
  type Area,
  type Game,
  type PropPicture,
  type Pictures,
  type View
} from '../shared/pictures'
import { photograph, type Preview, type Settings } from './photograph'
import { Footprint, gridY, gridPadding } from './Footprint'
import { photographProp, blockCells } from './prop'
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
  slot: HTMLSpanElement | null
  hidden: number
  onSideGame: (side: boolean) => void
  chooseKind: boolean
  onFront: (front: number) => void
  onHop?: () => void
  model: Model
  saved: string
  send: (pictures: Pictures | PropPicture) => Promise<boolean>
  onSway: () => void
  onItem: () => void
  onFace: () => void
  onPart: (key: string) => void
}
function ImportHint({ resend }: { resend: boolean }) {
  return (
    <span
      className="hint"
      tabIndex={0}
      title={
        resend
          ? '이미 보낸 그림도 다시 보내고 게임에서 가져오면 가장자리가 매끈해져요.'
          : '게임 앱의 「aixel에서 가져오기」에서 이 보관함을 고르세요.'
      }
    >
      {resend ? '다시 보내기 안내' : '가져오기 안내'}
    </span>
  )
}

export function Send(props: SendProps) {
  const [chosen, asProp] = useState(!!props.model.prop)
  // Undo can take the walk away while this screen is open.
  const prop = props.model.prop !== false && (chosen || !props.model.draft.walk)
  const character = !!props.model.prop && !prop
  const [games, load] = useState<Game[]>([])
  const [message, report] = useState('게임 설정을 읽고 있어요…')
  const [index, choose] = useState(0)
  useEffect(() => {
    let closed = false
    // Undo can also switch the kind. Do not start the other screen from these settings.
    load([])
    choose(0)
    window.studio({ op: 'games', id: props.model.id, character }).then((r) => {
      if (closed) return
      if (!r.games) return report(r.error || '게임 설정을 읽지 못했습니다.')
      load(r.games)
    })
    return () => {
      closed = true
    }
  }, [props.model.id, character])
  // A send changes the saved size of its game. Read it again before showing that game.
  async function pick(i: number) {
    const { games: fresh } = await window.studio({ op: 'games', id: props.model.id, character })
    if (!fresh) return
    load(games.map((g) => fresh.find((f) => f.gameId === g.gameId) ?? g))
    choose(i)
  }
  const game = games[index]
  if (!game) return <p>{message}</p>
  const picker = (
    <>
      {props.chooseKind && (
        <select
          aria-label="보낼 종류"
          value={prop ? 'prop' : 'character'}
          onChange={(e) => asProp(e.target.value === 'prop')}
        >
          <option value="character" disabled={!props.model.draft.walk}>
            {props.model.draft.walk ? '캐릭터' : '캐릭터 · 걷기 필요'}
          </option>
          <option value="prop">소품</option>
        </select>
      )}
      {props.chooseKind && (
        <small>
          {props.model.prop
            ? '캐릭터는 소품과 별도 묶음으로 보내요.'
            : '캐릭터로 먼저 보내면 소품으로 바꿀 수 없어요.'}
        </small>
      )}
      {props.onHop && <button onClick={props.onHop}>캐릭터로 쓰기 · 통째로 뛰기 ›</button>}
      {games.length > 1 && (
        <select aria-label="보낼 게임" value={index} onChange={(e) => void pick(Number(e.target.value))}>
          {games.map((g, i) => (
            <option key={g.gameId} value={i}>
              {g.name}
            </option>
          ))}
        </select>
      )}
    </>
  )
  const options = {
    ...props,
    game,
    picker,
    send: async (p: Pictures | PropPicture) => {
      const ok = await props.send({ ...p, previousScale: game.scale })
      if (ok) load((list) => list.map((g) => (g.gameId === game.gameId ? { ...g, scale: p.scale } : g)))
      return ok
    }
  }
  return !prop ? <Character key={game.gameId} {...options} /> : <Prop key={game.gameId} {...options} />
}

// A typed scale that is not applied yet would be left out of the send.
const unapplied = (edit?: string, value?: number) =>
  edit !== undefined && Number(edit) !== Number(value?.toFixed(4))
function GameScale({
  value,
  saved,
  edit,
  open,
  apply
}: {
  value?: number
  saved?: number
  edit?: string
  open: (edit?: string) => void
  apply: (n: number) => void
}) {
  if (edit === undefined)
    return (
      <>
        <div className="row">
          <small>
            1m당 <b>{value?.toFixed(2) ?? '…'}px</b>
          </small>
          <button onClick={() => open(value?.toFixed(4) ?? '')}>
            {saved ? '기준 바꾸기' : '기준 정하기'}
          </button>
        </div>
        {value !== saved && (
          <small>{saved ? '다음 전송부터 게임 전체에 적용' : '첫 전송 때 게임 기준으로 저장'}</small>
        )}
      </>
    )
  return (
    <>
      <small
        className="hint"
        tabIndex={0}
        title="이 게임의 모든 캐릭터와 소품이 다음에 보낼 때부터 함께 바뀌어요. 이미 보낸 그림은 그대로예요."
      >
        다음 전송부터 게임 전체에 적용
      </small>
      <label className="row">
        1m당
        <input
          type="number"
          min={0}
          step="any"
          value={edit}
          aria-label="게임 기준"
          onChange={(e) => open(e.target.value)}
        />
        px
      </label>
      <div className="row">
        <button onClick={() => open(undefined)}>취소</button>
        <button
          disabled={!(Number(edit) > 0)}
          onClick={() => {
            apply(Number(edit))
            open(undefined)
          }}
        >
          미리 보기에 적용
        </button>
      </div>
      {unapplied(edit, value) && <small className="occluded">적용하거나 취소하면 보낼 수 있어요.</small>}
    </>
  )
}
// A send also keeps an untouched area, to tell how far the next one moves.
function edited(area?: Area) {
  const { start, cells, measured } = area ?? {}
  return start?.some(Boolean) || cells?.join() !== measured?.join() ? area : undefined
}
type Panel = SendProps & { game: Game; picker: React.ReactNode }
function Prop({ slot, hidden, game, model, picker, send, saved }: Panel) {
  const [scale, rebase] = useState(game.scale ?? 64)
  const [basis, editBasis] = useState<string>()
  const [manual, adjustCells] = useState(edited(game.area))
  const [sentArea, placed] = useState(game.area)
  const [sent, keep] = useState(game.sent)
  function block(cells?: Area) {
    fail('')
    adjustCells(cells)
    finish(false)
  }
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
          Math.floor(
            100 * Math.min(box.clientWidth / content.offsetWidth, box.clientHeight / content.offsetHeight)
          )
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
    if (!Number.isInteger(percent) || percent < 5 || percent > 500)
      return fail('크기를 5~500 사이의 정수로 정해 주세요.')
    if (!Number.isInteger(tile) || tile < 8 || tile > 64) return fail('한 칸의 너비는 8~64px입니다.')
    const controller = new AbortController()
    const timer = setTimeout(
      () =>
        photographProp(model, { ...game, scale }, percent, tile, controller.signal).then(
          (r) => {
            if (controller.signal.aborted) return
            // Sends before the measured size was kept: the first picture has the size that was sent.
            const { footprint: measured } = r.picture
            adjustCells((a) => a && { measured, ...a })
            placed((a) =>
              a ? { measured, ...a } : game.percent ? { start: [0, 0], cells: measured, measured } : undefined
            )
            show(r)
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
  }, [game.gameId, game.version, game.view, model.draft, percent, tile, scale])
  const p = result?.picture
  const area = p && fitArea(manual ?? { start: [0, 0], cells: p.footprint }, p.footprint)
  const ground = result && area ? result.centreY + gridPadding(gridY(result.picture, result.centreY, area)) : 0
  const arrows = game.view === 'quarter' ? ['↖↘', '↗↙'] : ['←→', '↑↓']
  const shifts =
    area &&
    sentArea?.measured &&
    pictureShift(sentArea, area)
      .map((n, i) => n && arrows[i][n > 0 ? 1 : 0] + Math.abs(n) + '칸')
      .filter(Boolean)
      .join(' ')
  return (
    <main className="sending">
      <aside>
        <h2>게임에 보낼 소품</h2>
        {picker}
        <GameScale value={scale} saved={game.scale} edit={basis} open={editBasis} apply={rebase} />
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
              {game.view === 'side' ? '차지하는 칸' : '막는 영역'}<b>{area?.cells.join(' × ')}칸</b>
            </div>
            {game.view === 'side' && <small>방에서 처음엔 지나갈 수 있어요. ‘발판’은 칸 윗면을 밟고, ‘막힘’은 그림 높이까지 막아요.</small>}
            {game.view === 'top-down' && <small>바닥에 닿는 밑동만 막아요.</small>}
            <small className="hint" tabIndex={0} title="격자의 가장자리를 끌어 바꿀 수 있어요.">
              격자 크기 조절 안내
            </small>
            <div className="row">
              <small>잰 값 {p.footprint.join(' × ')}칸</small>
              <button disabled={!manual} onClick={() => block()}>
                잰 값으로
              </button>
            </div>
            <small>
              PNG 한 장 · {p.width} × {p.height}px
              <br />
              그림에 바닥 그림자 포함
            </small>
          </>
        )}
        <div className="stats">
          {hidden > 0 && (
            <small className="occluded" role="note">
              숨긴 부위 {hidden}개도 게임에 함께 보내요.
            </small>
          )}
          {p && sent && sent.join() !== [p.width, p.height].join() && (
            <small className="occluded">
              전에 보낸 그림은 {sent.join(' × ')}px, 지금은 {p.width} × {p.height}px
            </small>
          )}
          {shifts && (
            <small className="occluded">방에 놓은 그림이 {shifts} 밀려요. 방에서 다시 맞춰 주세요.</small>
          )}
          {message && p && <small>{message}</small>}
          <small>
            {done && saved.includes('보냄') && (
              <b>
                {saved}
                <br />
              </b>
            )}
            <ImportHint resend={game.percent !== undefined && !done} />
          </small>
          {slot && createPortal(
            <button
              className="primary"
              disabled={!p || unapplied(basis, scale)}
              onClick={async () => {
                if (!p || !result || !area) return
                const picture = manual ? blockCells(result, area) : p
                if (picture.height > 2048 || picture.width > 2048)
                  return fail('그림이 2048px을 넘어요. 막는 영역을 줄여 주세요.')
                const ok = await send(picture)
                finish(ok)
                if (!ok) return
                placed(area)
                keep([picture.width, picture.height])
              }}
            >
              게임에 보내기
            </button>,
            slot
          )}
        </div>
      </aside>
      <div className="proof">
        <div className="row">
          <h2>{views[game.view].name} · {actual || fit === 100 ? '게임 크기 1배' : fit + '%'}</h2>
          <small>
            {guide ? (
              guide.name + ' 옆에서 보기'
            ) : (
              <span className="hint" tabIndex={0} title="같은 게임에 캐릭터를 먼저 보내면 나란히 볼 수 있어요.">
                나란히 보기 안내
              </span>
            )}
          </small>
          {(fit < 100 || actual) && (
            <button onClick={() => toggle(!actual)}>{actual ? '전체 보기' : '1배로 보기'}</button>
          )}
        </div>
        {p && result && area ? (
          <div className="pair" ref={pair}>
            <div className="paired" style={{ zoom: actual ? 1 : fit / 100 }}>
              <div style={{ paddingTop: Math.max(0, (guide?.ground ?? 0) - ground) }}>
                <Footprint picture={p} centreY={result.centreY} area={area} change={block}>
                  <Frame sheet={result.image} index={0} width={p.width} />
                </Footprint>
              </div>
              {guide && (
                <img
                  alt={guide.name}
                  src={guide.url}
                  style={{ marginTop: Math.max(0, ground - guide.ground) }}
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

function Character({
  slot,
  hidden,
  onFront,
  onSideGame,
  game,
  picker,
  model,
  send,
  saved,
  onItem,
  onFace,
  onSway,
  onPart
}: Panel) {
  const [settings, set] = useState<Settings>({
    view: game.view,
    gameId: game.gameId,
    version: game.version,
    referenceHeight: game.referenceHeight,
    scale: game.scale,
    percent: game.percent ?? 100,
    count: game.count ?? 12,
    idle: game.idle ?? 24
  })
  const [preview, show] = useState<Preview>()
  const [error, fail] = useState('')
  const [playing, play] = useState(true)
  const [zoom, magnify] = useState(1)
  const [basis, editBasis] = useState<string>()
  const [cut, select] = useState(0)
  const [done, finish] = useState(false)
  const { view, pixels, count, idle } = settings
  useEffect(() => onSideGame(view === 'side'), [onSideGame, view])
  const [restart, replay] = useState(0)
  const [shot, setShot] = useState('')
  const [motion, switchTo] = useState<Pictures['motions'][number]['name']>('걷기')
  const current = preview?.pictures.motions.find((m) => m.name === motion)
  const walk = model.draft.walk!
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    show(undefined)
    setShot('')
    fail('')
    finish(false)
    select(0)
    if (pixels !== undefined && (!Number.isInteger(pixels) || pixels < 32 || pixels > 512)) {
      fail('키를 32~512 사이의 정수로 정해 주세요.')
      return
    }
    const timer = setTimeout(
      () =>
        photograph(model, settings, signal, (dir, name) => setShot(`${labels[dir]} · ${name} 찍는 중…`)).then(
          (result) => {
            if (signal.aborted) return
            switchTo((name) => (result.pictures.motions.some((m) => m.name === name) ? name : '걷기'))
            show(result)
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
  }, [model.draft, settings])
  useEffect(() => {
    if (!playing || !current) return
    const repeat = current.loop || current.cycle || isWalk(motion) || isIdle(motion)
    const times = current.durations
    const total = times.reduce((a, b) => a + b, 0)
    const start = performance.now() - times.slice(0, cut).reduce((a, b) => a + b, 0)
    let timer = 0
    function tick(now: number) {
      let elapsed = Math.max(0, now - start)
      if (repeat) elapsed %= total
      const next = times.findIndex(ms => (elapsed -= ms) < 0)
      if (next < 0) {
        select(times.length - 1)
        play(false)
        return
      }
      select(next)
      timer = requestAnimationFrame(tick)
    }
    timer = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(timer)
  }, [playing, current, restart])
  const row = preview?.pictures
  const bytes = row?.motions.flatMap((m) => m.directions).reduce((sum, s) => sum + s.png.length, 0) ?? 0
  const costs = row
    ? views[view].directions.map((dir) =>
        timing(walk, { ...row, scale: row.scale * ((row.percent ?? 100) / 100), count }, dir)
      )
    : []
  function jump(n: number) {
    play(false)
    select(n)
  }
  const selected = preview?.previews.filter((p) => p.name === motion)
  const warning =
    preview?.previews.find((p) => p.below.length && p.name === motion) ??
    preview?.previews.find((p) => p.below.length)
  const sideJumps = view === 'side' ? [] : (model.draft.clips ?? []).filter((c) => c.basis === '옆뷰 점프')
  const blocked = selected?.filter((p) => p.blocked.length)
  return (
    <main className="sending">
      <aside>
        <h2>게임에 보낼 그림</h2>
        {model.draft.faceLost && (
          <button className="faceLost" onClick={onFace}>
            얼굴 부위가 사라졌어요 · 다시 짚기 ›
          </button>
        )}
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
        {walk.hop && (
          <label className="row">
            <span style={{ whiteSpace: 'nowrap' }}>앞 방향</span>
            <select aria-label="앞 방향" value={walk.hop.front} onChange={(e) => onFront(+e.target.value)}>
              <option value="0">기본 0°</option>
              <option value="1">오른쪽 90°</option>
              <option value="2">뒤쪽 180°</option>
              <option value="3">왼쪽 270°</option>
            </select>
          </label>
        )}
        <GameScale
          value={settings.scale ?? row?.scale}
          saved={game.scale}
          edit={basis}
          open={editBasis}
          apply={(n) =>
            set({ ...settings, scale: n, pixels: undefined, percent: row?.percent ?? settings.percent })
          }
        />
        <label className="row">
          키 · 대기 자세
          <input
            type="number"
            min={32}
            max={512}
            aria-label="출력 키"
            value={pixels === undefined ? (preview?.pixels ?? '') : pixels || ''}
            onChange={(e) =>
              set({ ...settings, scale: settings.scale ?? row?.scale, pixels: Number(e.target.value) })
            }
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
        {attached(pairGesture(model.draft), model.draft.walk?.quadruped) && (
          <button className="carryRow" onClick={onItem}>
            물건 · 대기와 걷기에 들기 ›
          </button>
        )}
        {row && (
          <>
            <small>
              대기 3초 · 24컷 권장
              <br />이 캐릭터 {(row.percent ?? 100).toFixed(1)}% · 한 컷 {row.width} × {row.height} px
              <br />
              걷기 한 장 {row.width * count} × {row.height} px
              <br />
              PNG {views[view].directions.length * row.motions.length}장 · {(bytes / 1024).toFixed(0)} KB
            </small>
            <hr />
            <h2>{walk.hop ? '통째로 뛰기 · 한 번' : '걸음에 맞는 속도'}</h2>
            {costs.map(({ step, speed }, i) =>
              i === 0 || (i === 1 && view === 'top-down') ? (
                <div className="row" key={i}>
                  <small>
                    {view === 'top-down'
                      ? i
                        ? '좌우'
                        : '위아래'
                      : walk.hop
                        ? '한 번'
                        : walk.quadruped
                          ? '한 바퀴'
                          : '한 걸음'}{' '}
                    {(walk.quadruped || walk.hop ? 2 * step : step).toFixed(1)} px
                  </small>
                  <b>{speed.toFixed(1)} px/초</b>
                </div>
              ) : null
            )}
            <small
              className="hint"
              tabIndex={0}
              title={
                (costs.some((c) => c.strides)
                  ? walk.hop
                    ? '이동 속도에 맞춰 뛰어요. '
                    : '게임에서 이보다 빨리 움직이면 발도 빨라져요. '
                  : '') +
                (costs.some((c) => !c.strides) ? '한 컷에 1px 미만인 방향은 시간으로 재생해요. ' : '') +
                '게임 속도는 그대로 둡니다.'
              }
            >
              이동 속도 안내
            </small>
          </>
        )}
        <div className="stats">
          {hidden > 0 && (
            <small className="occluded" role="note">
              숨긴 부위 {hidden}개도 게임에 함께 보내요.
            </small>
          )}
          <small>
            {done && saved.includes('보냄') ? (
              <b>
                {saved}
                <br />
              </b>
            ) : null}
            <ImportHint resend={game.percent !== undefined && !done} />
          </small>
          {slot && createPortal(
            <button
              className="primary"
              disabled={!row || unapplied(basis, settings.scale ?? row.scale)}
              onClick={async () => row && finish(await send(row))}
            >
              게임에 보내기
            </button>,
            slot
          )}
        </div>
      </aside>
      <div className="proof">
        <div className="row">
          <h2>{views[view].name}</h2>
          <small>투명 배경　·　바닥 그림자는 게임에서</small>
          <div className="row push" role="group" aria-label="미리 보기 배율">
            {[1, 2, 3].map((n) => (
              <button key={n} aria-pressed={zoom === n} onClick={() => magnify(n)}>
                {n === 1 ? '게임 크기 1배' : n + '배'}
              </button>
            ))}
          </div>
        </div>
        {!row || !preview ? (
          <p>{error || shot || '촬영을 준비하고 있어요…'}</p>
        ) : (
          <>
            <div className={'sheets ' + view}>
              {selected?.map(({ dir, sheet, blocked }) => (
                <div key={dir}>
                  <div style={{ zoom }}>
                    <Frame sheet={sheet} index={cut} width={row.width} />
                  </div>
                  <b className={blocked.includes(cut) ? 'occluded' : ''}>
                    {labels[dir]}
                    {blocked.includes(cut) && ' · 눈 가림'}
                  </b>
                </div>
              ))}
            </div>
            {sideJumps.length > 0 && (
              <div className="occluded">
                {sideJumps.map((c) => c.name).join(', ')} · 옆뷰용이라 이 시점에서는 떠오르지 않아요
              </div>
            )}
            {warning && (
              <div className="occluded">
                바닥 아래
                <button
                  onClick={() => {
                    switchTo(warning.name)
                    jump(warning.below.find((i) => i > cut && motion === warning.name) ?? warning.below[0])
                  }}
                >
                  {warning.name} · {warning.below.map(cutName).join(', ')}
                </button>
              </div>
            )}
            {!!blocked?.length && (
              <div className="occluded">
                눈 가림
                {blocked.map((p) => (
                  <button key={p.dir} onClick={() => jump(p.blocked.find((i) => i > cut) ?? p.blocked[0])}>
                    {labels[p.dir]} · {p.blocked.map(cutName).join(', ')}
                  </button>
                ))}
                {motion === '걷기' && !walk.hop && <button onClick={onSway}>뒤뚱거림 ›</button>}
                {[...new Set(blocked.flatMap((p) => [...p.blockers]))].map((key) => (
                  <button key={key} onClick={() => onPart(key)}>
                    {model.draft.edits[key]?.label || model.parts.find((p) => p.key === key)?.name} ›
                  </button>
                ))}
              </div>
            )}
            <div className="cuts">
              {row.motions.length > 4 ? (
                <select
                  aria-label="미리 볼 동작"
                  value={motion}
                  onChange={(e) => {
                    switchTo(e.target.value)
                    play(true)
                    select(0)
                  }}
                >
                  {row.motions.slice(1).map(({ name }) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
              ) : (
                row.motions
                  .filter((m) => m.name !== '기준그림')
                  .map(({ name }) => (
                    <button
                      key={name}
                      onClick={() => {
                        switchTo(name)
                        replay(n => n + 1)
                        play(true)
                        select(0)
                      }}
                      aria-pressed={motion === name}
                    >
                      {name}
                    </button>
                  ))
              )}
              <button
                onClick={() => {
                  if (!playing && current && cut === current.count - 1) select(0)
                  play(!playing)
                }}
              >
                {playing ? '멈춤' : '재생'}
              </button>
              {Array.from({ length: current?.count ?? 0 }, (_, i) => (
                <button
                  key={i}
                  className={blocked?.some((p) => p.blocked.includes(i)) ? 'cut warn' : 'cut'}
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
