import {
  authored,
  between,
  repeatPair,
  setKey,
  standingKey,
  tracks,
  type Clip,
  type Keyframe,
  type Track
} from './gesture'

// Keep the original cuts while the offset is adjustable. Even a cut merged into the
// final pose can be recovered by turning the delay back to zero.
export function delay(c: Clip, id: Track, cuts: number): Clip {
  const { delays, ...rest } = c
  const next = { ...delays }
  if (cuts) next[id] = cuts
  else delete next[id]
  return Object.keys(next).length ? { ...rest, delays: next } : rest
}

export function hasPart(k: Keyframe, id: Track) {
  return !k.parts || !!k.parts[id]
}

export function rowKeys(c: Clip, id?: Track): Keyframe[] {
  if (!id) return c.delays ? combine(tracks.map((t) => rowKeys(c, t))) : c.keys
  const cuts = c.delays?.[id] ?? 0
  const keys = c.keys
    .filter((k) => hasPart(k, id))
    .map((k) => {
      const { parts, ...key } = k
      return { ...key, ease: parts?.[id] ?? key.ease }
    })
  if (!cuts) return keys
  if (!c.loop)
    return keys.flatMap((k) => {
      if (!k.frame || k.frame === 23) return [k]
      return k.frame + cuts < 23 ? [{ ...k, frame: k.frame + cuts }] : []
    })
  // The ends are editing handles. Sample missing handles at the seam after rotating all 24 cuts.
  const rotated = keys.map((k) => ({ ...k, frame: (k.frame + cuts) % 24 }))
  for (const frame of [0, 23]) {
    if (rotated.some((k) => k.frame === frame)) continue
    rotated.push({ ...between(keys, (frame - cuts + 24) % 24), frame })
  }
  return rotated.sort((a, b) => a.frame - b.frame)
}

function copyPart(out: Keyframe, k: Keyframe, id: Track) {
  if (id === 'Tail') {
    if (k.tailBehind) out.tailBehind = true
    if (k.tailLift !== undefined) out.tailLift = k.tailLift
    if (k.tailTurn !== undefined) out.tailTurn = k.tailTurn
    return
  }
  if (k.move[id]) out.move[id] = k.move[id]
  if (k.turn[id]) out.turn[id] = k.turn[id]
  if (id !== 'Body') return
  if (k.stretch !== undefined) out.stretch = k.stretch
  if (k.quarterTurn !== undefined) out.quarterTurn = k.quarterTurn
}

function combine(rows: Keyframe[][]) {
  const frames = new Map<number, Keyframe>()
  rows.forEach((keys, i) => {
    for (const k of keys) {
      const out = frames.get(k.frame) ?? standingKey(k.frame)
      out.parts ??= {}
      out.parts[tracks[i]] = k.ease
      copyPart(out, k, tracks[i])
      frames.set(k.frame, out)
    }
  })
  for (const k of frames.values()) {
    const values = Object.values(k.parts!)
    k.ease = values[0]
    if (values.length === tracks.length && values.every((v) => v === k.ease)) delete k.parts
  }
  return [...frames.values()].sort((a, b) => a.frame - b.frame)
}

// Sample the original curve across the loop seam. The editing handles above
// would restart easing on either side of the seam.
function spanAt(c: Clip, id: Track, frame: number) {
  const cuts = c.delays?.[id]
  if (!c.loop || !cuts) return { keys: rowKeys(c, id), at: frame }
  const keys = rowKeys({ ...c, delays: undefined }, id)
  const at = frame < cuts ? frame + 24 - cuts : frame - cuts
  if (at > 23) keys.push({ ...keys[0], frame: 24 })
  return { keys, at }
}

// Compare the authored channel at the 24 rendered cuts. A fixed tail-behind
// flag at both ends of a span can give the same result after shifting it.
export function delayChanges(c: Clip, id: Track, cuts: number) {
  const original = delay(c, id, 0)
  const shifted = delay(c, id, cuts)
  function values(clip: Clip, frame: number) {
    const { keys, at } = spanAt(clip, id, frame)
    const part = between(keys, at)
    if (id === 'Tail') return [Number(!!part.tailBehind), part.tailLift ?? 0, part.tailTurn ?? 0]
    return [
      ...(part.move[id] ?? [0, 0, 0]),
      ...(part.turn[id] ?? [0, 0, 0]),
      ...(id === 'Body' ? [part.stretch ?? 1, part.quarterTurn ?? 0] : []),
      ...(id === 'Body' || id === 'Head' ? [authored(keys, at, id)] : [])
    ]
  }
  for (let i = 0; i < 24; i++) {
    const before = values(original, i)
    if (values(shifted, i).some((v, j) => Math.abs(before[j] - v) > 1e-9)) return true
  }
  return false
}

export function samplePose(c: Clip, frame: number) {
  if (!c.delays && !c.keys.some((k) => k.parts)) return between(c.keys, frame)
  const key = standingKey(frame)
  for (const id of tracks) {
    const { keys, at } = spanAt(c, id, frame)
    const part = between(keys, at)
    copyPart(key, part, id)
    if (id === 'Body') key.ease = part.ease
  }
  return key
}

export function ownPose(c: Clip, frame: number, id: 'Head' | 'Body') {
  if (!c.delays && !c.keys.some((k) => k.parts)) return authored(c.keys, frame, id)
  const { keys, at } = spanAt(c, id, frame)
  return authored(keys, at, id)
}

// Editing a delayed row fixes its visible timing as the new starting point.
// Other rows retain both their offsets and any hidden end cuts.
function replace(c: Clip, id: Track | undefined, keys: Keyframe[]): Clip {
  if (!id) {
    const { delays, ...rest } = c
    return { ...rest, keys }
  }
  const base = delay(c, id, 0)
  const rows = tracks.map((t) => (t === id ? keys : rowKeys({ ...c, delays: undefined }, t)))
  return { ...base, keys: combine(rows) }
}

export function putPose(c: Clip, id: Track | undefined, k: Keyframe, old = k.frame) {
  const keys = rowKeys(c, id)
  const easeOf = (rows: Keyframe[]) => rows.findLast((v) => v.frame <= old)!.ease
  let key = k
  if (id) {
    const { parts, ...rest } = k
    key = { ...rest, ease: easeOf(keys) }
  }
  // One pose for every part must not flatten the easing each part already has.
  if (!id && !k.parts && keys.some((v) => v.parts)) {
    const parts = Object.fromEntries(tracks.map((t) => [t, easeOf(rowKeys(c, t))]))
    key = new Set(Object.values(parts)).size > 1 ? { ...k, parts } : { ...k, ease: parts.Body }
  }
  return replace(c, id, setKey({ ...c, keys }, key, old).keys)
}
export function easePose(c: Clip, id: Track | undefined, k: Keyframe, ease: Keyframe['ease']) {
  const next = { ...k, ease }
  if (next.parts) next.parts = Object.fromEntries(Object.keys(next.parts).map((t) => [t, ease]))
  return replace(c, id, setKey({ ...c, keys: rowKeys(c, id) }, next).keys)
}
export function deletePose(c: Clip, id: Track | undefined, frame: number) {
  return replace(
    c,
    id,
    rowKeys(c, id).filter((k) => k.frame !== frame)
  )
}
export function repeatPoses(c: Clip, id: Track | undefined, frame: number) {
  const repeated = repeatPair({ ...c, keys: rowKeys(c, id) }, frame)
  if (repeated) return replace(c, id, repeated.keys)
}
