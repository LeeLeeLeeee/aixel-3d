import type { Progress } from '../shared/studio'
import { useEffect, useState } from 'react'

export function Elapsed() {
  const [progress, setProgress] = useState<Progress>()
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    const start = Date.now()
    let closed = false
    async function update() {
      const reply = await window.studio({ op: 'progress' })
      if (closed) return
      setElapsed(Math.floor((Date.now() - start) / 1000))
      setProgress(reply.progress)
    }
    void update()
    const tick = setInterval(update, 1000)
    return () => {
      closed = true
      clearInterval(tick)
    }
  }, [])
  const last = progress?.lastResponse
  return <span>{progress?.stage ?? 'AI에 요청 중'} · {elapsed}초 · {last ? `마지막 응답 ${new Date(last).toTimeString().slice(0, 8)}` : '첫 응답 대기 중'}</span>
}

export function clearDraft(key: string) {
  sessionStorage.removeItem(key)
  sessionStorage.removeItem(key + ':flat')
}

export function Ask({
  busy,
  submit,
  part,
  draftKey
}: {
  busy: boolean
  submit: (request: string, smooth: boolean) => void
  part?: string
  draftKey?: string
}) {
  const [smooth, setSmooth] = useState(() => !draftKey || sessionStorage.getItem(draftKey + ':flat') !== '1')
  const [request, setRequest] = useState(() => (draftKey && sessionStorage.getItem(draftKey)) || '')
  useEffect(() => {
    if (!draftKey) return
    sessionStorage.setItem(draftKey, request)
    sessionStorage.setItem(draftKey + ':flat', smooth ? '0' : '1')
  }, [draftKey, request, smooth])
  return (
    <form
      className="ask"
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy && request.trim()) submit(request.trim(), smooth)
      }}
    >
      {!part && (
        <select
          aria-label="표면"
          disabled={busy}
          value={smooth ? 'smooth' : 'flat'}
          onChange={(e) => setSmooth(e.target.value === 'smooth')}
        >
          <option value="smooth">매끈하게</option>
          <option value="flat">각지게</option>
        </select>
      )}
      <input
        aria-label="만들 모습"
        disabled={busy}
        maxLength={500}
        placeholder={part ? part + '을 어떻게 바꿀까요?' : '노란 우비를 입고 활짝 웃는 아기 수달을 만들어 줘. 왼쪽 귀에 빨간 리본을 달아 줘.'}
        value={request}
        onChange={(e) => setRequest(e.target.value)}
      />
      <button disabled={busy || !request.trim()} className="primary">
        {part ? '수정 요청' : '모델 만들기'}
      </button>
    </form>
  )
}
