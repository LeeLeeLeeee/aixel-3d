import { hands, type Clip, type Hand, type HandHold } from '../shared/gesture'
import { handOffset, poseAt, setHold, solve, type endpoints } from '../shared/solve'
import type { Walk } from '../shared/walk'
import { dragValue } from './Item'
import type { PoseProps } from './KeyPose'

const name = (id: Hand) => id === 'ElbowL' ? '왼손' : '오른손'
const edge = (h: HandHold, side: 'start' | 'last', n: number) => side === 'start'
  ? { ...h, start: Math.max(0, Math.min(h.last, n)) }
  : { ...h, last: Math.min(23, Math.max(h.start, n)) }

export function HandPanel({ c, frame, change, hand, w, ends }: Pick<PoseProps, 'c' | 'frame' | 'change'> & {
  hand: Hand; w: Walk; ends: ReturnType<typeof endpoints>
}) {
  const hold = c.handHolds?.[hand]
  function pin() {
    const key = poseAt(w, c, frame)
    const point = solve(w, ends, key).points[hand]!
    const offset = handOffset(w, ends, key, hand, point)
    change(setHold(c, hand, { start: frame, last: Math.min(frame + 5, 23), offset }), true)
  }
  return <section className="handHold">
    <div className="head">
      <b>{name(hand)} 위치 고정</b>
      {hold ? <button onClick={() => change(setHold(c, hand), true)}>고정 풀기</button> :
        <button onClick={pin}>이 자리에 고정</button>}
    </div>
    {!hold ? <small>몸을 기울여도 손이 몸통과 함께 움직입니다.</small> : <>
      <small>구간 안에서 손을 옮기면 구간 전체가 바뀝니다.</small>
      <div className="holdEdges" title="시간줄에서 고정 구간의 양끝을 끌어도 됩니다.">
        {(['start', 'last'] as const).map(side => {
          const title = name(hand) + ' 고정 ' + (side === 'start' ? '시작' : '끝')
          const shift = (step: number) => change(setHold(c, hand, edge(hold, side, hold[side] + step)), true)
          return <div key={side}>
            <button disabled={hold[side] === (side === 'start' ? 0 : hold.start)} aria-label={title + ' 한 컷 앞'} onClick={() => shift(-1)}>−</button>
            <span>{hold[side] + 1}컷</span>
            <button disabled={hold[side] === (side === 'last' ? 23 : hold.last)} aria-label={title + ' 한 컷 뒤'} onClick={() => shift(1)}>＋</button>
          </div>
        })}
      </div>
      <small>흐린 점은 고정에 가려진 원래 위치예요. 구간 밖으로 잇는 움직임과 고정을 푼 뒤에 쓰여요. 손 돌리기는 컷마다 바꿀 수 있어요.</small>
    </>}
  </section>
}

export function HoldTracks({ c, change, select }: { c: Clip; change: PoseProps['change']; select: (hand: Hand, frame: number) => void }) {
  return hands.map(hand => {
    const hold = c.handHolds?.[hand]
    if (!hold) return null
    const { start, last } = hold
    const text = name(hand) + ' 위치 고정 ' + (start + 1) + '–' + (last + 1) + '컷'
    return <div className="holdRow" key={hand}>
      <button className="trackName" onClick={() => select(hand, start)}>{name(hand)} 고정</button>
      <div className="track">
        <div className="holdBar" style={{ gridColumn: (start + 1) + ' / ' + (last + 2) }}>
          {(['start', 'last'] as const).map(side =>
            <button key={side} className="holdGrip" aria-label={name(hand) + ' 고정 ' + (side === 'start' ? '시작' : '끝')}
              onClick={() => select(hand, hold[side])}
              onPointerDown={e => {
                const width = e.currentTarget.parentElement!.parentElement!.clientWidth
                dragValue(e, x => setHold(c, hand, edge(hold, side, hold[side] + Math.round(x * 24 / width))), change, c)
              }} />)}
          <button title={text} onClick={() => select(hand, start)}>{last - start >= 4 ? text : last > start ? (start + 1) + '–' + (last + 1) : ''}</button>
        </div>
      </div>
    </div>
  })
}
