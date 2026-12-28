import { bodyInstruction, bodyKind, type BodyKind } from '../shared/modelRequest'
import type { Progress } from '../shared/studio'
import { useEffect, useState } from 'react'

export function Elapsed({ started }: { started: number }) {
  const [progress, setProgress] = useState<Progress>()
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    let closed = false
    async function update() {
      const reply = await window.studio({ op: 'progress' })
      if (closed) return
      setElapsed(Math.floor((Date.now() - started) / 1000))
      setProgress(reply.progress)
    }
    void update()
    const tick = setInterval(update, 1000)
    return () => {
      closed = true
      clearInterval(tick)
    }
  }, [started])
  const last = progress?.lastResponse
  return <span>{progress?.stage ?? 'AI에 요청 중'} · {elapsed}초 · {last ? `마지막 응답 ${new Date(last).toTimeString().slice(0, 8)}` : '첫 응답 대기 중'}</span>
}

export function clearDraft(key: string) {
  sessionStorage.removeItem(key)
  sessionStorage.removeItem(key + ':flat')
  sessionStorage.removeItem(key + ':body')
}

const bodies = [
  ['biped', '두 발로 걷기', new URL('./samples/dambi.webp', import.meta.url).href],
  ['quadruped', '네 발로 걷기', new URL('./samples/fox.webp', import.meta.url).href],
  ['hop', '통째로 뛰기', new URL('./samples/sock.webp', import.meta.url).href],
  ['prop', '소품', new URL('./samples/lamp.webp', import.meta.url).href]
] as const
const surfaces = [
  [true, '매끈하게', new URL('./samples/soft.webp', import.meta.url).href],
  [false, '각지게', new URL('./samples/flat.webp', import.meta.url).href]
] as const

export function Ask({
  busy,
  submit,
  part,
  draftKey
}: {
  busy: boolean
  submit: (request: string, smooth: boolean, body?: BodyKind) => void
  part?: string
  draftKey?: string
}) {
  const [body, setBody] = useState<BodyKind | undefined>(() =>
    draftKey ? bodyKind.safeParse(sessionStorage.getItem(draftKey + ':body')).data : undefined
  )
  const [smooth, setSmooth] = useState(() => !draftKey || sessionStorage.getItem(draftKey + ':flat') !== '1')
  const [request, setRequest] = useState(() => (draftKey && sessionStorage.getItem(draftKey)) || '')
  useEffect(() => {
    if (!draftKey) return
    sessionStorage.setItem(draftKey, request)
    sessionStorage.setItem(draftKey + ':flat', smooth ? '0' : '1')
    sessionStorage.setItem(draftKey + ':body', body ?? '')
  }, [draftKey, request, smooth, body])
  const input = {
    'aria-label': '만들 모습',
    disabled: busy,
    maxLength: 500,
    value: request
  }
  return (
    <form
      className={part ? 'ask' : 'newModel'}
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy && request.trim()) submit(request.trim(), smooth, body)
      }}
    >
      {part ? (
        <>
          <input {...input} placeholder={part + '을 어떻게 바꿀까요?'} onChange={(e) => setRequest(e.target.value)} />
          <button disabled={busy || !request.trim()} className="primary">수정 요청</button>
        </>
      ) : (
        <>
          <div>
            <h2>
              몸 종류
              <button type="button" disabled={busy} aria-pressed={!body} onClick={() => setBody(undefined)}>
                글에 맡기기
              </button>
            </h2>
            <div className="examples">
              {bodies.map(([kind, title, src]) => (
                <button key={kind} type="button" aria-label={title} disabled={busy} aria-pressed={body === kind} onClick={() => setBody(kind)}>
                  <img alt="" src={src} />{title}
                </button>
              ))}
            </div>
            <h2>표면</h2>
            <div className="examples surfaces">
              {surfaces.map(([value, title, src]) => (
                <button key={title} type="button" aria-label={title} disabled={busy} aria-pressed={smooth === value} onClick={() => setSmooth(value)}>
                  <img alt="" src={src} />{title}
                </button>
              ))}
            </div>
          </div>
          <div className="description">
            <h2>만들 모습</h2>
            <textarea
              {...input}
              placeholder="노란 우비를 입고 활짝 웃는 아기 수달을 만들어 줘. 왼쪽 귀에 빨간 리본을 달아 줘."
              onChange={(e) => setRequest(e.target.value)}
            />
            <h2>함께 부탁할 내용</h2>
            <p>
              {body && <>{bodyInstruction[body]}<br /></>}
              {smooth ? '둥근 부분은 매끈하게 만들어 줘.' : '모든 부위에 각진 면이 드러나게 만들어 줘.'}
            </p>
            <button disabled={busy || !request.trim()} className="primary">모델 만들기</button>
          </div>
        </>
      )}
    </form>
  )
}
