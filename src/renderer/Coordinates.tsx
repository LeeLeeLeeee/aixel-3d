import { useEffect, useRef, useState } from 'react'
import type { Pose } from '../shared/shapes'

const fields = [
  ['at', '위치', -20, 20, 0.001],
  ['turn', '회전', -360, 360, 1],
  ['size', '크기', 0.001, 20, 0.001]
] as const

type Props = {
  pose: Pose
  disabled: boolean
  preview: (pose?: Pose) => void
  save: (pose: Pose) => void
}

export function Coordinates({ pose, disabled, preview, save }: Props) {
  const [typing, type] = useState<{ name: string; text: string }>()
  const drag = useRef<{ x: number; start: number; next?: Pose }>(null)
  // Saving makes the editor inert, which drops the focus Tab just moved.
  const resume = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!resume.current || resume.current.closest('[inert]')) return
    resume.current.focus()
    resume.current = null
  })
  return (
    <div className="coordinates">
      {fields.map(([field, label, min, max, step]) => (
        <div key={field}>
          <small>
            {label}
            {field === 'turn' && '°'}
          </small>
          {pose[field].map((value, axis) => {
            const name = label + ' ' + 'XYZ'[axis]
            const text = typing?.name === name ? typing.text : undefined
            const valid = text?.trim() && Number(text) >= min && Number(text) <= max
            function changed(n: number): Pose {
              const { at, size, turn } = pose
              const next = { at, size, turn, [field]: [...pose[field]] }
              next[field][axis] = n
              return next
            }
            return (
              <label
                key={axis}
                title={name + ' · 클릭해서 입력하거나 좌우로 끌기 (' + min + ' ~ ' + max + ')'}
                onPointerDown={(e) => {
                  if (disabled || e.button || text !== undefined || e.target === document.activeElement)
                    return
                  e.preventDefault()
                  e.currentTarget.setPointerCapture(e.pointerId)
                  drag.current = { x: e.clientX, start: value }
                }}
                onPointerMove={(e) => {
                  const d = drag.current
                  if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return
                  const dx = e.clientX - d.x
                  if (!d.next && Math.abs(dx) < 3) return
                  d.next = changed(Math.max(min, Math.min(max, +(d.start + dx * step).toFixed(6))))
                  preview(d.next)
                }}
                onPointerCancel={() => {
                  drag.current = null
                  preview()
                }}
                onPointerUp={(e) => {
                  const d = drag.current
                  drag.current = null
                  if (!d) return
                  if (!d.next) return e.currentTarget.control?.focus()
                  if (d.start === d.next[field][axis]) return preview()
                  save(d.next)
                }}
              >
                <small>{'XYZ'[axis]}</small>
                <input
                  aria-label={name}
                  aria-invalid={text !== undefined && !valid}
                  disabled={disabled}
                  inputMode="decimal"
                  value={text ?? +value.toFixed(4)}
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => type({ name, text: e.target.value })}
                  onBlur={(e) => {
                    type(undefined)
                    if (!valid || Number(text) === value) return
                    const next = e.relatedTarget
                    if (next instanceof HTMLInputElement && next.closest('.coordinates')) resume.current = next
                    save(changed(Number(text)))
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      type(undefined)
                      requestAnimationFrame(() => e.target instanceof HTMLInputElement && e.target.blur())
                    }
                    if (e.key === 'Enter') e.currentTarget.blur()
                  }}
                />
              </label>
            )
          })}
        </div>
      ))}
    </div>
  )
}
