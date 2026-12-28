import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Euler, Quaternion, MathUtils, Vector3, type OrthographicCamera } from 'three'
import {
  letter,
  pairTitle,
  pairName,
  suggestedPair,
  conflictsWithPair,
  type Item,
  type Source
} from '../shared/gesture'
import { initialGrips, type Grips } from './heldModel'
import type { Asset } from '../shared/studio'
import type { performancePose } from './gesture'

type Update<T> = (value: T, finished: boolean) => void
export function dragValue<T>(
  e: PointerEvent<HTMLButtonElement>,
  value: (x: number, y: number) => T,
  change: Update<T>,
  before: T
) {
  const node = e.currentTarget
  node.setPointerCapture(e.pointerId)
  function move(event: globalThis.PointerEvent) {
    change(value(event.clientX - e.clientX, event.clientY - e.clientY), false)
  }
  function stop(event: globalThis.PointerEvent) {
    node.removeEventListener('pointermove', move)
    node.removeEventListener('pointerup', stop)
    node.removeEventListener('lostpointercapture', stop)
    const x = event.clientX - e.clientX,
      y = event.clientY - e.clientY
    change(event.type === 'pointerup' && (x || y) ? value(x, y) : before, true)
  }
  node.addEventListener('pointermove', move)
  node.addEventListener('pointerup', stop)
  node.addEventListener('lostpointercapture', stop)
}

function defaultItem(source: Source, grip?: Item['grip']): Item {
  return {
    ...letter,
    source,
    hand: 'left',
    grip: grip ?? [0.08, 0.425, -0.05],
    turn: grip && grip[1] < -0.1 ? [0.32, 0, 0.72] : [-0.14, 0, -0.15],
    size: 0.96,
    distance: 1.45
  }
}
function equipped(source: Source | undefined, grips: Grips | undefined, weapon: boolean, paired: boolean): Item {
  const base = source ? defaultItem(source, grips?.handle) : { ...letter, hand: 'left' as const }
  if (!weapon) return base
  return {
    ...base,
    ...(grips?.weapon && { ...grips.weapon, size: 1.4 }),
    hand: 'right', start: 0, release: 23, tail: 0, carry: paired
  }
}

export function useChangedSource(source?: Source) {
  const [latest, setLatest] = useState<Source>()
  useEffect(() => {
    setLatest(undefined)
    if (!source) return
    let closed = false
    void window.studio({ op: 'item', id: source.model }).then((r) => {
      if (!closed) setLatest(r.item?.source)
    })
    return () => {
      closed = true
    }
  }, [source?.model])
  const changed =
    source &&
    latest &&
    latest.model === source.model &&
    (latest.build !== source.build ||
      latest.smooth !== source.smooth ||
      JSON.stringify(latest.edits) !== JSON.stringify(source.edits))
  return changed ? latest : undefined
}

type Panel = { item?: Item; change: Update<Item | null>; rotate: boolean; rotation: (v: boolean) => void }
export function ItemPanel({
  id,
  item,
  change,
  rotation,
  rotate,
  four,
  attack,
  grips,
  busy,
  paired,
  names,
  refresh
}: {
  refresh?: () => void
  id: number
  four: boolean
  attack: boolean
  busy: boolean
  grips?: Grips
  paired: boolean
  names: string[]
} & Panel) {
  const [asWeapon, setWeapon] = useState(attack)
  const weapon = item ? item.start === 0 && item.release === 23 : asWeapon
  function mode(next: boolean) {
    if (next === weapon) return
    setWeapon(next)
    if (item) change(equipped(item.source, grips, next, paired), true)
  }
  const [assets, setAssets] = useState<Asset[]>([])
  const [error, show] = useState('')
  useEffect(() => {
    void window.studio({ op: 'list' }).then(({ library, error }) => {
      if (library) setAssets(library.assets.filter((a) => a.id !== id))
      show(error ?? '')
    })
  }, [id, busy])
  async function choose(next: string) {
    show('')
    rotation(false)
    if (next === 'base') return change(equipped(undefined, undefined, weapon, paired), true)
    const result = await window.studio({ op: 'item', id: Number(next) })
    if (!result.item) return show(result.error || '물건을 열지 못했습니다.')
    try {
      const measured = weapon || result.item.handle ? await initialGrips(result.item) : undefined
      change(equipped(result.item.source, measured, weapon, paired), true)
    } catch {
      show('물건을 열지 못했습니다.')
    }
  }
  const hand = item?.hand
  const initial = equipped(item?.source, grips, weapon, paired)
  function positioned(hand: Item['hand']): Partial<Item> {
    if (hand === 'mouth' || hand === 'neck')
      return { hand, grip: [0, 0.47, hand === 'neck' ? -0.45 : -0.04], turn: [0, 0, 0] }
    return { hand, turn: initial.turn, grip: initial.grip }
  }
  function toggle(next: Item) {
    const prefix = suggestedPair(next)
    const conflict = names.some((name) => conflictsWithPair(name, prefix))
    change({ ...next, pairName: conflict ? (next.carry ? '빈손' : '들고') : prefix }, true)
  }
  return (
    <>
      <div className="head">
        <h2>따라갈 자리</h2>
        {refresh && <button onClick={refresh}>새 모습으로 바꾸기</button>}
        {item && <button onClick={() => change(null, true)}>빼기</button>}
      </div>
      <div className="split">
        <button aria-pressed={weapon} onClick={() => mode(true)}>무기로 쥐기</button>
        <button aria-pressed={!weapon} onClick={() => mode(false)}>건네거나 던지기</button>
      </div>
      {weapon && !paired && <small>다른 동작에 걷기와 대기 물건이 있어 이 동작에서만 들어요.</small>}
      <select
        aria-label="들 물건"
        className="selectThing"
        value={!item ? '' : (item.source?.model ?? 'base')}
        onChange={(e) => void choose(e.target.value)}
      >
        <option value="" disabled>
          보관함에서 고르기
        </option>
        <option value="base">편지 봉투</option>
        {assets.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>
      {error && <small role="alert">{error}</small>}
      {weapon && item && (!item.source || (grips && !grips.weapon && !grips.handle)) && (
        <small>손잡이를 찾지 못해 기본 자리에 뒀어요. 그림에서 잡는 점을 옮겨 보세요.</small>
      )}
      {item && (
        <>
          <div className="split">
            {(['left', 'right', 'mouth', 'neck'] as const).map((place, i) => (
              <button
                key={place}
                aria-pressed={hand === place}
                onClick={() => {
                  if (hand === place) return
                  const reset = [hand, place].some((h) => h === 'mouth' || h === 'neck')
                  const next = { ...item, ...(reset ? positioned(place) : { hand: place }) }
                  // A suggested name says where the item is. One the user typed stays.
                  if (item.pair && pairTitle(item) === suggestedPair(item)) toggle(next)
                  else change(next, true)
                }}
              >
                {[four ? '왼발' : '왼손', four ? '오른발' : '오른손', '입', '목'][i]}
              </button>
            ))}
            {hand === 'auto' && <button aria-pressed="true">화면 쪽</button>}
          </div>
          <div className="head">
            <h2>잡는 자리</h2>
            <button onClick={() => change({ ...item, ...positioned(item.hand), size: initial.size }, true)}>
              처음으로
            </button>
          </div>
          {!!grips?.ends.length && (hand === 'left' || hand === 'right') && (
            <div className="split">
              {grips.ends.map(({ name, grip }) => (
                <button
                  key={name}
                  aria-pressed={grip.every((v, i) => v === item.grip[i])}
                  onClick={() => change({ ...item, grip }, true)}
                >
                  {name}
                </button>
              ))}
            </div>
          )}
          <div className="split">
            <button aria-pressed={!rotate} onClick={() => rotation(false)}>
              옮기기
            </button>
            <button aria-pressed={rotate} onClick={() => rotation(true)}>
              돌리기
            </button>
          </div>
          <label className="knob">
            물건 크기
            <input
              aria-label="물건 크기"
              type="range"
              min=".1"
              max="1.5"
              step=".01"
              value={item.size}
              onChange={(e) => change({ ...item, size: +e.target.value }, false)}
              onPointerUp={(e) => change({ ...item, size: +e.currentTarget.value }, true)}
              onKeyUp={(e) => change({ ...item, size: +e.currentTarget.value }, true)}
              onPointerCancel={() => change(item, true)}
            />
            <small>{Math.round((item.size / initial.size) * 100)}%</small>
          </label>
          {weapon ? <small>첫 컷부터 마지막 컷까지 쥐어요.</small> : <>
          <div className="head">
            <h2>놓은 뒤</h2>
          </div>
          <div className="split">
            <button aria-pressed={!item.tail} onClick={() => change({ ...item, tail: 0 }, true)}>
              사라짐
            </button>
            <button
              aria-pressed={!!item.tail}
              disabled={item.release === 23}
              onClick={() => change({ ...item, tail: item.tail || Math.min(3, 23 - item.release) }, true)}
            >
              앞으로 건넴
            </button>
          </div>
          </>}
          {paired && (
            <label>
              <input
                type="checkbox"
                checked={!!item.carry}
                onChange={(e) => toggle({ ...item, carry: e.target.checked, start: e.target.checked ? 0 : item.start })}
              />{' '}
              기본 걷기와 대기에도 들기
            </label>
          )}
          {paired && (
            <label>
              <input
                type="checkbox"
                checked={!!item.pair}
                onChange={(e) => {
                  const next = { ...item, pair: e.target.checked }
                  if (next.pair && (!item.pairName || names.some((n) => conflictsWithPair(n, item.pairName))))
                    return toggle(next)
                  change({ ...next, pairName: pairTitle(item) }, true)
                }}
              />{' '}
              대기·걷기 한 벌 더 보내기
            </label>
          )}
          {paired && item.pair ? (
            <label className="pairName">
              <input
                aria-label="추가 동작 이름"
                key={pairTitle(item)}
                defaultValue={pairTitle(item)}
                maxLength={17}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur()
                }}
                onBlur={(e) => {
                  const name = e.target.value.trim().normalize('NFC')
                  e.target.value = pairTitle(item)
                  if (name === pairTitle(item)) return
                  if (!pairName.safeParse(name).success || names.some((n) => conflictsWithPair(n, name)))
                    return show('겹치지 않는 이름을 한글, 영문, 숫자로 적어 주세요.')
                  show('')
                  change({ ...item, pairName: name }, true)
                }}
              />
              대기 · 걷기
            </label>
          ) : (
            item.release === 23 && <small>일찍 놓으면 앞으로 건넬 수 있어요.</small>
          )}
        </>
      )}
    </>
  )
}

type Guide = {
  stage: ReturnType<typeof performancePose>
  view: { camera: OrthographicCamera }
  unit: number
  frame: number
}
export function Grip({
  stage,
  view,
  unit,
  frame,
  item,
  change,
  rotate
}: Guide & Pick<Panel, 'change' | 'rotate'> & { item: Item }) {
  const guide = useRef<HTMLDivElement>(null)
  const pin = useRef<HTMLButtonElement>(null)
  const tip = useRef<HTMLButtonElement>(null)
  const path = useRef<SVGLineElement>(null)
  useEffect(() => {
    const el = guide.current!
    let raf = 0
    function update() {
      const point = (v: Vector3) => {
        const p = v.clone().project(view.camera)
        return { x: ((1 + p.x) * el.clientWidth) / 2, y: ((1 - p.y) * el.clientHeight) / 2 }
      }
      const a = point(stage.grip),
        b = point(stage.releasePoint),
        c = point(stage.end)
      if (pin.current) Object.assign(pin.current.style, { left: a.x + 'px', top: a.y + 'px' })
      if (tip.current) Object.assign(tip.current.style, { left: c.x + 'px', top: c.y + 'px' })
      for (const [key, val] of Object.entries({ x1: b.x, y1: b.y, x2: c.x, y2: c.y }))
        path.current?.setAttribute(key, String(val))
      raf = requestAnimationFrame(update)
    }
    update()
    return () => cancelAnimationFrame(raf)
  }, [stage, view])
  function drag(e: PointerEvent<HTMLButtonElement>, endpoint: boolean) {
    const camera = view.camera
    const el = guide.current!
    const delta = (x: number, y: number) =>
      new Vector3((x * 2) / el.clientWidth, (-y * 2) / el.clientHeight, 0)
        .unproject(camera)
        .sub(new Vector3().unproject(camera))
    const forward = new Vector3(0, 0, unit).project(camera).sub(new Vector3().project(camera))
    const dx = (forward.x * el.clientWidth) / 2,
      dy = (-forward.y * el.clientHeight) / 2
    dragValue<Item>(
      e,
      (x, y) => {
        if (endpoint) {
          const d = dx * dx + dy * dy
          return {
            ...item,
            distance: MathUtils.clamp(item.distance + (d < 16 ? -y / 100 : (x * dx + y * dy) / d), 0.1, 4)
          }
        }
        if (rotate) {
          const rotation = new Euler().setFromQuaternion(
            camera.quaternion
              .clone()
              .multiply(new Quaternion().setFromEuler(new Euler(y * 0.012, x * 0.012, 0)))
              .multiply(camera.quaternion.clone().invert())
              .multiply(new Quaternion().setFromEuler(new Euler(...item.turn)))
          )
          return { ...item, turn: [rotation.x, rotation.y, rotation.z] }
        }
        const grip = new Vector3(...item.grip).sub(
          delta(x, y)
            .applyQuaternion(stage.holder.quaternion.clone().invert())
            .divideScalar(unit * item.size)
        )
        return { ...item, grip: grip.clampScalar(-3, 3).toArray() }
      },
      change,
      item
    )
  }
  return (
    <div className="guide" ref={guide}>
      {item.tail > 0 && (
        <>
          <svg className="skeleton">
            <line ref={path} stroke="var(--accent)" strokeWidth="2.5" strokeDasharray="5 4" />
          </svg>
          <button ref={tip} className="joint end" aria-label="건넬 거리" onPointerDown={(e) => drag(e, true)}>
            <span>건넬 곳</span>
          </button>
        </>
      )}
      {frame >= item.start && frame <= item.release && (
        <>
          <button
            ref={pin}
            className="joint grip"
            aria-label="잡는 자리"
            onPointerDown={(e) => drag(e, false)}
          ></button>
          <span className="gripNote">끌어서 {rotate ? '돌리기' : '옮기기'}</span>
        </>
      )}
    </div>
  )
}

export function RangeBar({
  label,
  start,
  last,
  tail,
  refresh,
  change
}: {
  label: string
  start: number
  last: number
  tail?: number
  refresh?: () => void
  change: (start: number, last: number, tail: number, finished: boolean) => void
}) {
  const row = useRef<HTMLDivElement>(null)
  function drag(e: PointerEvent<HTMLButtonElement>, edge: 'start' | 'last' | 'tail') {
    const step = row.current!.clientWidth / 24
    dragValue(
      e,
      (x) => {
        const d = Math.round(x / step)
        if (edge === 'start') return [MathUtils.clamp(start + d, 0, last), last, tail ?? 0]
        if (edge === 'last') return [start, MathUtils.clamp(last + d, start, 23 - (tail ?? 0)), tail ?? 0]
        return [start, last, MathUtils.clamp((tail ?? 0) + d, 1, 23 - last)]
      },
      ([a, b, c], finish) => change(a, b, c, finish),
      [start, last, tail ?? 0]
    )
  }
  const end = tail === undefined ? '끝' : '놓기'
  return (
    <div className={'track' + (tail === undefined ? ' f' : '')} ref={row}>
      <div className="ribbon" style={{ gridColumn: start + 1 + ' / ' + (last + 2) }}>
        <button aria-label="시작" onPointerDown={(e) => drag(e, 'start')} />
        <b>
          {last - start > 4 ? label + '　' : ''}
          {last - start > 2 ? start + 1 + '–' + (last + 1) + '컷' : ''}
        </b>
        {refresh && (
          <button className="refresh" onClick={refresh}>
            새 모습으로 바꾸기
          </button>
        )}
        <button aria-label={end} onPointerDown={(e) => drag(e, 'last')}>
          {tail !== undefined && last > start ? '놓기' : ''}
        </button>
      </div>
      {!!tail && (
        <div className="ribbon tail" style={{ gridColumn: last + 2 + ' / ' + (last + tail + 2) }}>
          <b>{tail > 1 ? tail + '컷' : ''}</b>
          <button aria-label="건네는 길이" onPointerDown={(e) => drag(e, 'tail')} />
        </div>
      )}
    </div>
  )
}
