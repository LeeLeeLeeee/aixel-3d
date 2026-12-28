import { useEffect, useState, type RefObject } from 'react'
import { face, type Face, type Expression } from '../shared/gesture'
import type { Model } from '../shared/studio'
import { proposeFace } from '../shared/mouth'
import { ancestors } from './inspect'

const colors = ['#37d6f2', '#fdbc29', '#ff709d']
const choices = [
  ['smile', '웃음'],
  ['closed', '눈 감음'],
  ['surprise', '놀람'],
  ['openMouth', '입 벌림']
] as const
type Option = (typeof choices)[number][0]
export function description(e: Expression) {
  return choices
    .filter(([key]) => e[key])
    .map(([, name]) => name)
    .join(' + ')
}
export function toggle(e: Expression | undefined, key: Option): Expression | null {
  const next = e ? { ...e } : { start: 3, last: 23, smile: false, closed: false, surprise: false }
  next[key] = !next[key]
  if (key === 'surprise') next.closed = next.smile = false
  else next.surprise = false
  if (key === 'smile' || key === 'surprise') delete next.openMouth
  if (key === 'openMouth') next.smile = false
  return next.openMouth || next.smile || next.closed || next.surprise ? next : null
}

type Props = {
  model: Model
  mark?: (groups: { keys: string[]; color: string }[]) => void
  mapping: boolean
  map: (active: boolean) => void
  pick: RefObject<((key: string) => void) | null>
  save: (value: Face) => Promise<boolean>
  value?: Expression
  preview: (value?: Expression) => void
  change: (value: Expression | null) => void
}
export function FacePanel({ model, mark, mapping, map, pick, save, value, preview, change }: Props) {
  const [suggestion] = useState(() =>
    model.draft.face || model.draft.faceLost ? undefined : proposeFace(model.parts, model.draft.edits)
  )
  const [draft, update] = useState<Face>(suggestion ?? { left: '', right: '', mouth: [] })
  const [which, select] = useState<keyof Face>('left')
  const [replace, replacing] = useState(false)
  useEffect(() => {
    if (!mapping || !mark) return
    mark([[draft.left], [draft.right], draft.mouth].map((keys, i) => ({ keys, color: colors[i] })))
    return () => mark([])
  }, [mapping, draft, mark])
  const valid = !!draft.left && !!draft.right && face.safeParse(draft).success
  useEffect(() => {
    if (!mapping) return
    pick.current = (key) => {
      if (which === 'mouth') {
        replacing(false)
        const mouth = replace
          ? [key]
          : draft.mouth.includes(key)
            ? draft.mouth.filter((k) => k !== key)
            : [...draft.mouth, key]
        return update({ ...draft, mouth })
      }
      const eye = ancestors(model.parts, key).find((k) => model.parts.find((p) => p.key === k)?.shape?.eye) ?? key
      update({ ...draft, [which]: eye })
      select(which === 'left' ? 'right' : 'mouth')
    }
    return () => {
      pick.current = null
    }
  }, [mapping, which, draft, model, replace])
  const label = (key: string) => model.draft.edits[key]?.label || model.parts.find((p) => p.key === key)?.name
  if (mapping)
    return (
      <>
        <h2>눈과 입 짚기</h2>
        <small>
          {draft === suggestion ? (
            '찾은 곳을 표시했어요. 줄을 눌러 다시 짚어요.'
          ) : (
            <>
              큰 화면에서{' '}
              {which === 'mouth'
                ? '입을 짚으세요. 여러 조각이면 하나씩 눌러요.'
                : which === 'left'
                  ? '한쪽 눈을 짚으세요.'
                  : '다른 눈을 짚으세요.'}
            </>
          )}
        </small>
        {(['left', 'right', 'mouth'] as const).map((k, i) => (
          <button
            key={k}
            className="facePart"
            aria-pressed={which === k}
            onClick={() => {
              select(k)
              replacing(k === 'mouth' && draft.mouth.length > 0)
            }}
          >
            <i style={{ background: colors[i] }} /> {['한쪽 눈', '다른 눈', '입'][i]}
            <span>{(k === 'mouth' ? draft.mouth.map(label).join(' · ') : label(draft[k])) || '미지정'}</span>
          </button>
        ))}
        <div className="row">
          {draft === suggestion && (
            <button
              onClick={() => {
                update({ left: '', right: '', mouth: [] })
                select('left')
              }}
            >
              직접 짚기
            </button>
          )}
          {model.draft.face && <button onClick={() => map(false)}>취소</button>}
          <button
            className="primary"
            disabled={!valid}
            onClick={async () => {
              if (await save(draft)) map(false)
            }}
          >
            눈과 입 정하기
          </button>
        </div>
      </>
    )
  return (
    <>
      <div className="row">
        <b>✓ 눈과 입</b>
        <button
          className="soft"
          onClick={() => {
            update({ left: '', right: '', mouth: [] })
            select('left')
            map(true)
          }}
        >
          다시 짚기
        </button>
      </div>
      <h2>표정 고르기</h2>
      <div className="faces">
        {choices.map(([key, label], i) => {
          const active = !!value?.[key]
          const next = toggle(value, key)
          const show = () => preview(active ? value : (next ?? undefined))
          return (
            <button
              key={key}
              aria-pressed={active}
              onMouseEnter={show}
              onMouseLeave={() => preview()}
              onClick={() => {
                preview()
                change(next)
              }}
            >
              <svg
                width="44"
                height="44"
                viewBox="0 0 44 44"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
              >
                <circle cx="22" cy="22" r="18" fill={active ? 'var(--selected)' : 'var(--panel)'} />
                {i === 1 ? (
                  <path d="M10 20q4 -6 8 0M26 20q4 -6 8 0" />
                ) : (
                  <path strokeWidth="3.6" d="M15 17v2M29 17v2" />
                )}
                {i >= 2 ? (
                  <ellipse cx="22" cy="27" rx="3" ry="4" />
                ) : (
                  <path d={i ? 'M19 28Q22 30 25 28' : 'M14 25Q22 37 30 25'} />
                )}
              </svg>
              {label}
              {active && <i aria-hidden>✓</i>}
            </button>
          )
        })}
      </div>
      <small>마우스를 올려 미리 보세요. 웃음과 눈 감음은 함께 쓸 수 있어요.</small>
    </>
  )
}
