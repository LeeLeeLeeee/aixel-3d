import { useState } from 'react'

export function PartName({ name, rename }: { name: string; rename: (label: string) => void }) {
  const [text, setText] = useState(name)
  return (
    <input
      type="text"
      aria-label="부위 이름"
      title="눌러서 이름 고치기"
      maxLength={80}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={(e) => {
        const label = e.currentTarget.value.trim() || name
        setText(name)
        if (label !== name) rename(label)
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape') e.currentTarget.value = name
        if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
      }}
    />
  )
}
