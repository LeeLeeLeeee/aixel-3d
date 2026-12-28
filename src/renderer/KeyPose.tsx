import { ToolIcon as Icon } from './common/ToolIcon'
import { useEffect, useRef, useState } from 'react'
import { MathUtils, Vector3, type OrthographicCamera } from 'three'
import {
  repeatPair,
  eases,
  handles,
  setKey,
  standingKey,
  type Clip,
  type Keyframe,
  type Handle
} from '../shared/gesture'
import type { Walk } from '../shared/walk'
import { editable, foot, poseAt, solve, type endpoints } from '../shared/solve'
import { dragValue } from './Item'

export type Controls = { id: Handle; rotate: boolean; jump: boolean }
export type PoseProps = {
  c: Clip
  frame: number
  seek: (frame: number) => void
  change: (c: Clip, finish: boolean) => void
}
type Select = { w: Walk; controls: Controls; update: (next: Controls) => void }
function label(w: Walk, id: Handle) {
  if (id === 'Head') return '머리'
  if (id === 'Body') return '몸통'
  return (
    (id.endsWith('R') ? '오른' : '왼') +
    (id.startsWith('Knee') ? (w.quadruped ? ' 뒷발' : '발') : w.quadruped ? ' 앞발' : '손')
  )
}

export function PosePins({
  c,
  frame,
  w,
  controls,
  update,
  change,
  camera,
  ends
}: Select & PoseProps & { camera: OrthographicCamera; ends: ReturnType<typeof endpoints> }) {
  const layer = useRef<HTMLDivElement>(null)
  const actual = poseAt(w, c, frame)
  const { points } = solve(w, ends, actual)
  const percent = Math.round(100 * (actual.stretch ?? 1))
  const resized = (n: number) => {
    // An undefined value would differ from the same pose read back from the library.
    const { stretch: _, ...key } = editable(w, c, frame)
    return setKey(c, n === 100 ? key : { ...key, stretch: n / 100 })
  }
  useEffect(() => {
    const el = layer.current!
    let raf = 0
    function sync() {
      const width = el.clientWidth,
        height = el.clientHeight
      handles.forEach((id, i) => {
        const p = points[id]!.clone().project(camera)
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
  }, [points, camera])
  return (
    <div ref={layer} className="pins">
      {handles.map((id) => (
        <button
          key={id}
          className="joint"
          aria-label={label(w, id) + ' 자세'}
          aria-pressed={controls.id === id}
          onPointerDown={(e) => {
            update({ ...controls, id })
            const key = editable(w, c, frame, id)
            const el = layer.current!,
              p = points[id]!.clone().project(camera)
            const width = el.clientWidth,
              height = el.clientHeight
            dragValue(
              e,
              (x, y) => {
                if (!x && !y) return c
                const delta = new Vector3(p.x + (2 * x) / width, p.y - (2 * y) / height, p.z)
                  .unproject(camera)
                  .sub(points[id]!)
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
                return setKey(c, next)
              },
              change,
              c
            )
          }}
        >
          {id === controls.id && (
            <span>
              {label(w, id)} · {frame + 1}컷
            </span>
          )}
        </button>
      ))}
      {controls.id === 'Body' && (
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
  w,
  frame,
  seek,
  controls,
  update,
  change,
  preview,
  remove
}: PoseProps & Select & { preview: (c?: Clip, frame?: number) => void; remove: () => void }) {
  const [copy, save] = useState<Keyframe>()
  const [confirm, ask] = useState(false)
  const key = editable(w, c, frame)
  const i = Math.max(
    0,
    c.keys.findLastIndex((k) => k.frame <= frame)
  )
  const here = c.keys[i],
    next = c.keys[i + 1]
  const repeat = repeatPair(c, frame)
  const [open, show] = useState(false)
  const elapsed = ((next?.frame - here.frame) * (c.prepare + c.peak + c.recover)) / 24000
  const style = (ease: Keyframe['ease']) => setKey(c, { ...here, ease })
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
        <h2>
          {frame + 1}컷 · {label(w, controls.id)}
        </h2>
        <button onClick={() => change(setKey(c, { ...standingKey(frame), ease: key.ease }), true)}>
          처음 자세로
        </button>
      </div>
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
      {controls.id === 'Body' &&
        (['quarterTurn', 'tailTurn'] as const).map((field) => {
          if (!c.keys.some((k) => k[field] !== undefined)) return null
          const quarter = field === 'quarterTurn'
          const label = quarter ? '쿼터뷰 옆으로' : '꼬리 돌리기'
          const set = (value: number, finish: boolean) =>
            change(setKey(c, { ...key, [field]: value }), finish)
          const angle = Math.round(key[field] ?? 0)
          return (
            <label key={field} className="follow">
              <span>{label}</span>
              <input
                type="range"
                aria-label={label}
                min={quarter ? -30 : -135}
                max={quarter ? 45 : 135}
                value={angle}
                onChange={(e) => set(e.target.valueAsNumber, false)}
                onPointerUp={(e) => set(e.currentTarget.valueAsNumber, true)}
                onKeyUp={(e) => set(e.currentTarget.valueAsNumber, true)}
              />
              <span>{angle}°</span>
            </label>
          )
        })}
      <label className="jump">
        <input
          type="checkbox"
          checked={controls.jump}
          onChange={() => update({ ...controls, jump: !controls.jump })}
        />{' '}
        몸통을 옮길 때 발도 함께
      </label>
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
        <button className="icon" aria-label="자세 복사" title="자세 복사" onClick={() => save(key)}>
          <Icon name="dup" />
        </button>
        <button
          className="icon"
          aria-label="붙여넣기"
          title="붙여넣기"
          disabled={!copy}
          onClick={() => copy && change(setKey(c, { ...copy, frame }), true)}
        >
          <Icon name="paste" />
        </button>
        <button
          className="icon"
          aria-label="자세 삭제"
          title="자세 삭제"
          disabled={!i || !next || here.frame !== frame}
          onClick={() => change({ ...c, keys: c.keys.filter((k) => k !== here) }, true)}
        >
          <Icon name="trash" />
        </button>
      </div>
      <button
        className="repeatPair"
        disabled={!repeat}
        onClick={() => {
          if (repeat) {
            change(repeat, true)
            seek(repeat.keys[i + 2].frame)
          }
        }}
      >
        {repeat ? c.keys[i - 1].frame + 1 + '·' + (frame + 1) + '컷 한 번 더' : '두 자세 되풀이'} ↻
      </button>
      {!w.quadruped && (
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

export function KeyTrack({ c, frame, seek, change }: PoseProps) {
  const hit = c.strike
  return (
    <>
      <div className="track diamonds">
        {c.keys.map((k, i) => (
          <button
            key={i}
            style={{ gridColumn: k.frame + 1 }}
            aria-label={k.frame + 1 + '컷 자세'}
            aria-pressed={k.frame === frame}
            onPointerDown={(e) => {
              seek(k.frame)
              if (!i || i === c.keys.length - 1) return
              const width = e.currentTarget.parentElement!.clientWidth
              dragValue(
                e,
                (x) =>
                  MathUtils.clamp(
                    k.frame + Math.round((x * 24) / width),
                    c.keys[i - 1].frame + 1,
                    c.keys[i + 1].frame - 1
                  ),
                (n, finish) => {
                  seek(n)
                  change(setKey(c, { ...k, frame: n }, k.frame), finish)
                },
                k.frame
              )
            }}
            onClick={() => {
              if (!i || i === c.keys.length - 1) seek(k.frame)
            }}
          >
            <i />
          </button>
        ))}
      </div>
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
