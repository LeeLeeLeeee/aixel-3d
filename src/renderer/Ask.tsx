import { useEffect, useState } from 'react'

export function Elapsed() {
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    const start = Date.now()
    const tick = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 500)
    return () => clearInterval(tick)
  }, [])
  return <span>{elapsed}초</span>
}

export function Ask({
  busy,
  submit,
  part,
  initial = ''
}: {
  busy: boolean
  submit: (request: string, smooth: boolean) => void
  part?: string
  initial?: string
}) {
  const [smooth, setSmooth] = useState(true)
  const [request, setRequest] = useState(initial)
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
        placeholder={part ? part + '을 어떻게 바꿀까요?' : '노란 우비를 입고 가방을 멘 아기 수달을 만들어 줘'}
        value={request}
        onChange={(e) => setRequest(e.target.value)}
      />
      <button disabled={busy || !request.trim()} className="primary">
        {part ? '이 부위만 고치기' : 'AI로 만들기'}
      </button>
    </form>
  )
}
