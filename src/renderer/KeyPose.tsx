import { ToolIcon as Icon } from './common/ToolIcon'
import { Fragment, useEffect, useRef, useState } from 'react'
import { MathUtils, Vector3, type OrthographicCamera } from 'three'
import {
  gestureTimes,
  tracks,
  type Track,
  eases,
  handles,
  hands,
  standingKey,
  type Clip,
  type Keyframe,
  type Handle
} from '../shared/gesture'
import {
  rowKeys,
  putPose,
  deletePose,
  easePose,
  repeatPoses,
  delay,
  delayChanges,
  hasPart
} from '../shared/tracks'
import type { Walk } from '../shared/walk'
import { editable, foot, handOffset, heldAt, poseAt, rotateHold, setHold, solve, type endpoints } from '../shared/solve'
import { HandPanel } from './HandHold'
import { dragValue } from './Item'

export type Controls = { id: Handle; rotate: boolean; jump: boolean }
export type PoseProps = {
  c: Clip
  row?: Track
  frame: number
  seek: (frame: number) => void
  change: (c: Clip, finish: boolean) => void
}
type Select = { w: Walk; controls: Controls; update: (next: Controls) => void }
export function label(w: Walk, id: Track) {
  if (id === 'Tail') return '꼬리'
  if (id === 'Head') return '머리'
  if (id === 'Body') return '몸통'
  return (
    (id.endsWith('R') ? '오른' : '왼') +
    (id.startsWith('Knee') ? (w.quadruped ? ' 뒷발' : '발') : w.quadruped ? ' 앞발' : '손')
  )
}

export function PosePins({
  c,
  row,
  frame,
  w,
  controls,
  update,
  change,
  view,
  ends
}: Select & PoseProps & { view: { camera: OrthographicCamera }; ends: ReturnType<typeof endpoints> }) {
  const layer = useRef<HTMLDivElement>(null)
  const actual = poseAt(w, c, frame, ends)
  const { points, matrices } = solve(w, ends, actual)
  const tip = ends.filter((p) => w.links[p.key] === 'Tail').sort((a, b) => a.back - b.back)[0]
  if (tip) points.Tail = tip.point.clone().applyMatrix4(matrices.Tail)
  const pins = row === 'Tail' && tip ? tracks : handles
  const percent = Math.round(100 * (actual.stretch ?? 1))
  const resized = (n: number) => {
    // An undefined value would differ from the same pose read back from the library.
    const { stretch: _, ...key } = editable(w, c, frame, undefined, ends)
    return putPose(c, row && 'Body', n === 100 ? key : { ...key, stretch: n / 100 })
  }
  useEffect(() => {
    const el = layer.current!
    let raf = 0
    function sync() {
      const width = el.clientWidth,
        height = el.clientHeight
      pins.forEach((id, i) => {
        const p = points[id]!.clone().project(view.camera)
        const position = {
          left: ((p.x + 1) * width) / 2 + 'px',
          top: ((1 - p.y) * height) / 2 + 'px'
        }
        Object.assign((el.children[i] as HTMLElement).style, position)
        if (id === 'Body') {
          const handle = el.querySelector<HTMLElement>('.stretch')
          if (handle) Object.assign(handle.style, position)
        }
      })
      raf = requestAnimationFrame(sync)
    }
    sync()
    return () => cancelAnimationFrame(raf)
  }, [points, view])
  return (
    <div ref={layer} className="pins">
      {pins.map((id) => (
        <button
          key={id}
          className="joint"
          aria-label={label(w, id) + ' 자세'}
          aria-pressed={(row ?? controls.id) === id}
          onPointerDown={(e) => {
            if (id === 'Tail') {
              const key = editable(w, c, frame, undefined, ends)
              dragValue(
                e,
                (x, y) =>
                  putPose(c, id, {
                    ...key,
                    tailTurn: MathUtils.clamp(Math.round((key.tailTurn ?? 0) + x), -135, 135),
                    tailLift: MathUtils.clamp(Math.round((key.tailLift ?? 0) - y), -90, 90)
                  }),
                change,
                c
              )
              return
            }
            update({ ...controls, id })
            const key = editable(w, c, frame, id, ends)
            const el = layer.current!,
              p = points[id]!.clone().project(view.camera)
            const width = el.clientWidth,
              height = el.clientHeight
            dragValue(
              e,
              (x, y) => {
                if (!x && !y) return c
                const delta = new Vector3(p.x + (2 * x) / width, p.y - (2 * y) / height, p.z)
                  .unproject(view.camera)
                  .sub(points[id]!)
                if (!w.quadruped && (id === 'ElbowL' || id === 'ElbowR')) {
                  const hold = heldAt(c, id, frame)
                  if (hold && controls.rotate) return setHold(c, id, rotateHold(hold, actual, x, y))
                  if (hold) return setHold(c, id, { ...hold, offset: handOffset(w, ends, actual, id, points[id]!.clone().add(delta)) })
                }
                const next = { ...key, move: { ...key.move }, turn: { ...key.turn } }
                if (controls.rotate) {
                  const r = new Vector3(...(key.turn[id] ?? [0, 0, 0]))
                  next.turn[id] = r
                    .add(
                      new Vector3(
                        y / 85,
                        id === 'Head' || id === 'Body' ? x / 85 : 0,
                        id === 'Head' || id === 'Body' ? 0 : -x / 85
                      )
                    )
                    .toArray()
                } else {
                  for (const h of handles) {
                    if (h !== id && !(id === 'Body' && controls.jump && foot(w, h))) continue
                    const v = new Vector3(...(key.move[h] ?? [0, 0, 0])).add(delta)
                    if (id.startsWith('Elbow') && !foot(w, id)) {
                      const neutral = solve(w, ends, { ...actual, move: { ...key.move, [id]: undefined } })
                      v.copy(points[id]!).sub(neutral.points[id]!).add(delta)
                    }
                    next.move[h] = v.toArray()
                  }
                }
                if (!row) return putPose(c, undefined, next)
                const changed = putPose(c, id, next)
                if (id !== 'Body' || !controls.jump || controls.rotate) return changed
                return handles.filter((h) => foot(w, h)).reduce((v, h) => putPose(v, h, next), changed)
              },
              change,
              c
            )
          }}
        />
      ))}
      {(row ?? controls.id) === 'Body' && (
        <div className="stretch">
          <button
            aria-label="몸통 높이"
            title="아래로 끌어 누르고 위로 끌어 늘려요"
            onPointerDown={(e) =>
              dragValue(
                e,
                (_x, y) => resized(MathUtils.clamp(Math.round(percent - y / 2), 75, 125)),
                change,
                c
              )
            }
          >
            ↕ {percent}%
          </button>
          <button disabled={percent === 100} onClick={() => change(resized(100), true)}>
            100%로
          </button>
        </div>
      )}
    </div>
  )
}

export function PosePanel({
  c,
  row,
  w,
  frame,
  seek,
  controls,
  update,
  change,
  preview,
  ends,
  remove
}: PoseProps & Select & { ends?: ReturnType<typeof endpoints>; preview: (c?: Clip, frame?: number) => void; remove: () => void }) {
  const part = row ?? controls.id
  const [copy, save] = useState<{ key: Keyframe; row?: Track }>()
  const [confirm, ask] = useState(false)
  const key = editable(w, c, frame, undefined, ends)
  const keys = rowKeys(c, row)
  const times = gestureTimes(c)
  const i = Math.max(
    0,
    keys.findLastIndex((k) => k.frame <= frame)
  )
  const here = keys[i],
    next = keys[i + 1]
  const repeat = repeatPoses(c, row, frame)
  const [open, show] = useState(false)
  const elapsed = times.slice(here.frame, next?.frame).reduce((a, b) => a + b, 0) / 1000
  const style = (ease: Keyframe['ease']) => easePose(c, row, here, ease)
  const animation = useRef(0)
  useEffect(() => () => cancelAnimationFrame(animation.current), [])
  function tryEase(ease?: Keyframe['ease']) {
    cancelAnimationFrame(animation.current)
    if (!ease || !next) return preview()
    const from = performance.now(),
      demo = style(ease)
    function tick(now: number) {
      const t = Math.min(1, (now - from) / Math.max(550, elapsed * 1000))
      preview(demo, here.frame + (next.frame - here.frame) * Math.max(0, t))
      if (t < 1) animation.current = requestAnimationFrame(tick)
    }
    animation.current = requestAnimationFrame(tick)
  }
  return (
    <>
      <div className="head">
        <h2>{label(w, row ?? controls.id)}</h2>
        <button onClick={() => change(putPose(c, row, { ...standingKey(frame), ease: key.ease }), true)}>
          처음 자세로
        </button>
      </div>
      {row && <Delay key={row} name={label(w, row)} frame={frame} c={c} row={row} change={change} />}
      {row !== 'Tail' && (
        <>
          <div className="split">
            {['옮기기', '돌리기'].map((n, i) => (
              <button
                key={n}
                aria-pressed={controls.rotate === !!i}
                onClick={() => update({ ...controls, rotate: !!i })}
              >
                {n}
              </button>
            ))}
          </div>
          <small>
            {w.quadruped || !c.follow
              ? '손발과 머리, 몸통의 점을 끌어 보세요.'
              : '손을 들면 몸과 머리가 늦게 기울어요.'}
          </small>
        </>
      )}
      {(row === 'Tail' || (row ?? controls.id) === 'Body') &&
        (['quarterTurn', 'tailTurn', 'tailLift'] as const).map((field) => {
          if (row === 'Tail' && field === 'quarterTurn') return null
          if (row === 'Body' && field !== 'quarterTurn') return null
          if (!row && !c.keys.some((k) => k[field] !== undefined)) return null
          const quarter = field === 'quarterTurn'
          const label = quarter ? '쿼터뷰 옆으로' : field === 'tailTurn' ? '꼬리 돌리기' : '꼬리 들기'
          const set = (value: number, finish: boolean) =>
            change(putPose(c, row, { ...key, [field]: value }), finish)
          const angle = Math.round(key[field] ?? 0)
          return (
            <label key={field} className="follow">
              <span>{label}</span>
              <input
                type="range"
                aria-label={label}
                min={quarter ? -30 : field === 'tailTurn' ? -135 : -90}
                max={quarter ? 45 : field === 'tailTurn' ? 135 : 90}
                value={angle}
                onChange={(e) => set(e.target.valueAsNumber, false)}
                onPointerUp={(e) => set(e.currentTarget.valueAsNumber, true)}
                onKeyUp={(e) => set(e.currentTarget.valueAsNumber, true)}
              />
              <span>{angle}°</span>
            </label>
          )
        })}
      {row === 'Tail' && (
        <label className="jump">
          <input
            type="checkbox"
            checked={!!key.tailBehind}
            onChange={(e) => {
              const { tailBehind, ...rest } = key
              change(putPose(c, row, e.target.checked ? { ...rest, tailBehind: true } : rest), true)
            }}
          />{' '}
          꼬리를 몸 뒤에 두기
        </label>
      )}
      {(!row || row === 'Body') && (
        <label className="jump">
          <input
            type="checkbox"
            checked={controls.jump}
            onChange={() => update({ ...controls, jump: !controls.jump })}
          />{' '}
          몸통을 옮길 때 발도 함께
        </label>
      )}
      <div className="head">
        <h2>다음 자세까지</h2>
        <b>{next ? elapsed.toFixed(2) + '초' : '마지막 컷'}</b>
      </div>
      <div
        className="easing"
        onMouseLeave={() => {
          tryEase()
          show(false)
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) {
            tryEase()
            show(false)
          }
        }}
      >
        <button disabled={!next} aria-expanded={open} onClick={() => show(!open)}>
          {eases[here.ease]} 잇기　⌄
        </button>
        {open && next && (
          <div>
            {(Object.keys(eases) as Keyframe['ease'][]).map((e) => (
              <button
                key={e}
                onMouseEnter={() => tryEase(e)}
                onClick={() => {
                  tryEase()
                  show(false)
                  change(style(e), true)
                }}
              >
                {eases[e]}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="poseActions">
        <button className="icon" aria-label="자세 복사" title="자세 복사" onClick={() => {
          // Copy both hands as shown, but leave the delayed lean out as other copies do.
          const { parts, ...rest } = key
          const { move, turn: all } = poseAt(w, c, frame, ends)
          const turn = { ...key.turn }
          for (const hand of hands) if (all[hand]) turn[hand] = all[hand]
          save({ key: c.handHolds ? { ...rest, move, turn } : key, row })
        }}>
          <Icon name="dup" />
        </button>
        <button
          className="icon"
          aria-label="붙여넣기"
          title={copy?.row ? '붙여넣기 · ' + label(w, copy.row) + ' 줄에만' : '붙여넣기'}
          disabled={!copy || (!!copy.row && copy.row !== row)}
          onClick={() => copy && change(putPose(c, row, { ...copy.key, frame }), true)}
        >
          <Icon name="paste" />
        </button>
        <button
          className="icon"
          aria-label="자세 삭제"
          title="자세 삭제"
          disabled={!i || !next || here.frame !== frame}
          onClick={() => change(deletePose(c, row, frame), true)}
        >
          <Icon name="trash" />
        </button>
        <button
          className="repeatPair"
          disabled={!repeat}
          onClick={() => {
            if (repeat) {
              change(repeat, true)
              seek(rowKeys(repeat, row)[i + 2].frame)
            }
          }}
        >
          {repeat ? keys[i - 1].frame + 1 + '·' + (frame + 1) + '컷 한 번 더' : '두 자세 되풀이'} ↻
        </button>
      </div>
      {!w.quadruped && (!row || row === 'Body' || row === 'Head') && (
        <label className="follow">
          <span>몸도 함께</span>
          <input
            type="range"
            aria-label="몸도 함께"
            min={0}
            max={100}
            value={c.follow}
            onChange={(e) => change({ ...c, follow: e.target.valueAsNumber }, false)}
            onPointerUp={(e) => change({ ...c, follow: e.currentTarget.valueAsNumber }, true)}
            onKeyUp={(e) => change({ ...c, follow: e.currentTarget.valueAsNumber }, true)}
          />
          <span>{c.follow ? c.follow + '%' : '끔'}</span>
        </label>
      )}
      {ends && !w.quadruped && (part === 'ElbowL' || part === 'ElbowR') &&
        <HandPanel hand={part} c={c} w={w} ends={ends} frame={frame} change={change} />}
      <div className="head">
        {confirm ? (
          <>
            <button onClick={remove}>이 동작 삭제</button>
            <button onClick={() => ask(false)}>취소</button>
          </>
        ) : (
          <button onClick={() => ask(true)}>동작 삭제…</button>
        )}
      </div>
    </>
  )
}

function Delay({
  c,
  row,
  change,
  name,
  frame
}: Pick<PoseProps, 'c' | 'change' | 'frame'> & { row: Track; name: string }) {
  const value = c.delays?.[row] ?? 0
  const [hover, show] = useState<number>()
  const cuts = hover ?? value
  const start = c.strike ?? frame
  const times = gestureTimes(c)
  const ms = (c.loop ? [...times, ...times] : times).slice(start, start + cuts).reduce((a, b) => a + b, 0)
  const still = cuts > 0 && !delayChanges(c, row, cuts)
  function note(n: number) {
    const merged = c.keys.filter(
      (k) => hasPart(k, row) && k.frame + n >= (c.loop ? 24 : 23) && (c.loop || k.frame !== 23)
    )
    if (!merged.length) return ''
    if (c.loop) return merged.map((k) => k.frame + 1 + ' → ' + (k.frame + n - 23) + '컷').join(' · ')
    return merged.map((k) => k.frame + 1).join('·') + ' → 24컷 합침 · 끝 자세 유지'
  }
  return (
    <div className="delay">
      <div className="head">
        <h2>이 부위 늦추기</h2>
        <b title={start + 1 + '컷부터 계산한 시간'}>
          {cuts}컷 · {+(ms / 1000).toFixed(3)}초
        </b>
      </div>
      <div className="split" onMouseLeave={() => show(undefined)}>
        {[0, 1, 2, 3, 4].map((n) => (
          <button
            key={n}
            aria-pressed={n === value}
            title={note(n)}
            onMouseEnter={() => show(n)}
            onFocus={() => show(n)}
            onBlur={() => show(undefined)}
            onClick={() => change(delay(c, row, n), true)}
          >
            {n}컷
          </button>
        ))}
      </div>
      <small role="status">
        {still && <span>{name} 움직임이 없어 늦춰도 달라지지 않음</span>}
        {note(cuts) ||
          (!still &&
            (value
              ? '점을 직접 편집하면 지금 위치가 0컷이 돼요.'
              : c.loop
                ? '끝을 넘으면 첫 컷으로 이어져요.'
                : '첫 컷과 끝 컷은 그대로 둬요.'))}
      </small>
    </div>
  )
}

export function KeyTrack({
  c,
  frame,
  seek,
  change,
  w,
  expanded,
  row,
  select
}: PoseProps & {
  w: Walk
  expanded: boolean
  select: (id?: Track) => void
}) {
  const hit = c.strike
  const [drag, show] = useState<{ id?: Track; from: number; to: number }>()
  const times = gestureTimes(c)
  const diff =
    drag && times.slice(Math.min(drag.from, drag.to), Math.max(drag.from, drag.to)).reduce((a, b) => a + b, 0)
  function points(id?: Track) {
    const keys = rowKeys(c, id)
    return (
      <div className={'track diamonds' + (id && row === id ? ' active' : '')}>
        {keys.map((k, i) => {
          const held = (id === 'ElbowL' || id === 'ElbowR') && heldAt(c, id, k.frame)
          const hollow = !id && k.parts && Object.keys(k.parts).length < tracks.length
          const dim =
            id &&
            i &&
            i < keys.length - 1 &&
            (id === 'Tail'
              ? !k.tailBehind && k.tailLift === undefined && k.tailTurn === undefined
              : !k.move[id] && !k.turn[id] && !(id === 'Body' && (k.stretch || k.quarterTurn)))
          const name = (id ? label(w, id) + ' ' : '') + (k.frame + 1) + '컷 자세'
          return (
            <button
              key={i}
              style={{ gridColumn: k.frame + 1 }}
              aria-label={name}
              data-skipped={!times[k.frame] || undefined}
              data-held={!!held || undefined}
              title={name + (held ? ' · 고정에 가려진 위치와 방향. 구간 밖으로 잇는 움직임과 고정을 푼 뒤에 써요' : !times[k.frame] ? ' · 자세는 남고 재생·보내기에서 빠져요' : hollow ? ' · 일부 부위' : dim ? ' · 기본 자세' : '')}
              aria-pressed={k.frame === frame && (!id || id === row)}
              onPointerDown={(e) => {
                select(id)
                seek(k.frame)
                if (!i || i === keys.length - 1) return
                const width = e.currentTarget.parentElement!.clientWidth
                dragValue(
                  e,
                  (x) =>
                    MathUtils.clamp(
                      k.frame + Math.round((x * 24) / width),
                      keys[i - 1].frame + 1,
                      keys[i + 1].frame - 1
                    ),
                  (n, finish) => {
                    show(finish ? undefined : { id, from: k.frame, to: n })
                    seek(n)
                    change(n === k.frame ? c : putPose(c, id, { ...k, frame: n }, k.frame), finish)
                  },
                  k.frame
                )
              }}
              onClick={(e) => {
                if (!e.detail) {
                  select(id)
                  seek(k.frame)
                }
              }}
            >
              <i className={hollow ? 'hollow' : dim ? 'dim' : ''} />
            </button>
          )
        })}
        {drag && drag.id === id && drag.from !== drag.to && (
          <i className="ghost" style={{ gridColumn: drag.from + 1 }} />
        )}
      </div>
    )
  }
  return (
    <>
      {points()}
      {expanded &&
        tracks.map((id) => (
          <Fragment key={id}>
            <button className="trackName part" aria-pressed={row === id} onClick={() => select(id)}>
              {label(w, id)}
              {c.delays?.[id] && <b>+{c.delays[id]}</b>}
            </button>
            {points(id)}
          </Fragment>
        ))}
      {drag && drag.from !== drag.to && (
        <span className="dragTime">
          {drag.id ? label(w, drag.id) : '자세'}　{drag.from + 1} → {drag.to + 1}컷　
          {drag.to > drag.from ? '+' : '−'}
          {((diff ?? 0) / 1000).toFixed(2)}초
        </span>
      )}
      {hit !== undefined && (
        <>
          <button className="trackName" onClick={() => seek(hit)}>
            타격
          </button>
          <div className="track strike">
            <button
              aria-label={'타격 ' + (hit + 1) + '컷'}
              title="끌어서 맞는 때 바꾸기"
              style={{ gridColumn: hit + 1 }}
              onPointerDown={(e) => {
                seek(hit)
                const width = e.currentTarget.parentElement!.clientWidth
                dragValue(
                  e,
                  (x) => MathUtils.clamp(hit + Math.round((x * 24) / width), 0, 23),
                  (n, finish) => {
                    seek(n)
                    change({ ...c, strike: n }, finish)
                  },
                  hit
                )
              }}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                e.preventDefault()
                e.stopPropagation()
                const n = MathUtils.clamp(hit + (e.key === 'ArrowLeft' ? -1 : 1), 0, 23)
                seek(n)
                change({ ...c, strike: n }, true)
              }}
              onClick={() => seek(hit)}
            >
              ✦
            </button>
          </div>
        </>
      )}
    </>
  )
}
