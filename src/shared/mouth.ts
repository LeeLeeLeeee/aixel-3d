import type { Face } from './gesture'
import type { Part, Edits } from './studio'

export function mouthParts(parts: Part[], four: boolean, face?: Face) {
  const picked = (p?: Part): boolean =>
    !!p && (face!.mouth.includes(p.key) || picked(parts.find((q) => q.shape?.id === p.shape?.parent)))
  // Only old saved performances have a smile without assigned parts.
  return parts.filter((p) => (face ? picked(p) : (four ? /미소|입꼬리/ : /(웃는 입|혀)$/).test(p.name)))
}

// Only suggest a centred mouth or a matching pair of corners below two level eyes.
export function proposeFace(parts: Part[], edits: Edits): Face | undefined {
  const label = (p: Part) => edits[p.key]?.label ?? p.name
  const at = (p: Part) => edits[p.key]?.pose?.at ?? p.shape!.at
  const shaped = parts.filter((p) => p.shape)
  const eyes = shaped.filter((p) => p.shape?.eye || /눈(동자)?$/.test(label(p))).sort((a, b) => at(a)[0] - at(b)[0])
  if (eyes.length !== 2) return
  const [x, y, z] = at(eyes[0])
  const [right, height, depth] = at(eyes[1])
  const width = right - x
  if (width <= 0 || Math.abs(y - height) > width * 0.15 || Math.abs(z - depth) > width * 0.15) return
  const center = (x + right) / 2
  const lips = shaped
    .filter((p) => /(입|미소|입꼬리)$/.test(label(p)))
    .filter((p) => {
      const [a, b, c] = at(p)
      return (
        Math.abs(a - center) < width * 0.45 && b < Math.min(y, height) && b > y - width && Math.abs(c - z) < width * 0.6
      )
    })
  if (lips.length < 1 || lips.length > 2) return
  const [a, b, c] = at(lips[0])
  const [d, e, f] = at(lips.at(-1)!)
  if (Math.abs((a + d) / 2 - center) > width * 0.12 || Math.abs(b - e) > width * 0.1 || Math.abs(c - f) > width * 0.1)
    return
  if (lips.length === 2 && (a - center) * (d - center) >= 0) return
  return { left: eyes[0].key, right: eyes[1].key, mouth: lips.map((p) => p.key) }
}
