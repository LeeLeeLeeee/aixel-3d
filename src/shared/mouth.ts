import type { Face } from './gesture'
import type { Part } from './studio'

export function mouthParts(parts: Part[], four: boolean, face?: Face) {
  const picked = (p?: Part): boolean =>
    !!p && (face!.mouth.includes(p.key) || picked(parts.find((q) => q.shape?.id === p.shape?.parent)))
  // Only old saved performances have a smile without assigned parts.
  return parts.filter((p) => (face ? picked(p) : (four ? /미소|입꼬리/ : /(웃는 입|혀)$/).test(p.name)))
}
