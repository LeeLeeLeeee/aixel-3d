import { z } from 'zod'

export const grass = ['#97be7a', '#89b688', '#b2c87e', '#7fab75'] as const
export const soil = ['#e2bf85', '#d4a476', '#e8ce9c', '#cba080'] as const
export const floor = z.object({
  gameId: z.string(),
  version: z.int().positive().optional(),
  tileSize: z.int().min(8).max(64).multipleOf(2),
  lawn: z.enum(grass),
  road: z.enum(soil),
  shade: z.int().min(0).max(16),
  flowers: z.boolean()
})
export type Floor = z.infer<typeof floor>

// 47칸 규격의 이웃 비트와 원본 견본의 열·행. 위쪽부터 시계 방향으로 센다.
// prettier-ignore
const masks = [[0,8,5],[1,11,2],[4,10,1],[5,1,8],[7,6,7],[16,12,3],[17,4,5],[20,10,4],[21,1,5],[23,5,3],[28,2,1],[29,5,9],[31,2,9],[64,9,2],[65,5,4],[68,4,2],[69,4,8],[71,2,2],[80,11,1],[81,12,4],[84,8,2],[85,4,6],[87,9,7],[92,2,8],[93,6,6],[95,5,2],[112,3,1],[113,12,9],[116,3,8],[117,10,6],[119,8,10],[124,10,9],[125,9,9],[127,2,10],[193,6,3],[197,3,2],[199,9,10],[209,12,11],[213,7,7],[215,3,11],[221,6,10],[223,10,10],[241,3,9],[245,6,2],[247,7,11],[253,3,10],[255,11,10]]
export const tiles = masks.map(([bitmask, x, y], index) => ({
  bitmask,
  index,
  source: [x, y],
  atlas: [index % 8, Math.floor(index / 8)]
}))

export function random(i: number, j: number) {
  let x = Math.imul(i, 2654435761) + Math.imul(j, 2246822519)
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d)
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b)
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296
}
const mix = (a: number, b: number, t: number) => a + (b - a) * t
function fade(t: number) {
  t = Math.min(1, Math.max(0, t))
  return t * t * (3 - 2 * t)
}
function noise(x: number, y: number) {
  const i = Math.floor(x),
    j = Math.floor(y),
    s = fade(x - i)
  return mix(mix(random(i, j), random(i + 1, j), s), mix(random(i, j + 1), random(i + 1, j + 1), s), fade(y - j)) - 0.5
}

// 한 사분면에서 만나는 두 변과 대각선을 보고 안팎의 굽이를 잇는다.
function distance(m: number, u: number, v: number) {
  const a = m & (u > 0 ? 4 : 64),
    b = m & (v > 0 ? 16 : 1)
  const x = 0.5 - Math.abs(u),
    y = 0.5 - Math.abs(v)
  if (a && b) return m & (u > 0 ? (v > 0 ? 8 : 2) : v > 0 ? 32 : 128) ? 1 : Math.hypot(x, y)
  if (a) return y
  if (b) return x
  return 0.5 - (Math.abs(u) ** 1.48 + Math.abs(v) ** 1.48) ** (1 / 1.48)
}
const rgb = (color: string) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16))
export function paintFloor(p: Floor) {
  const w = p.tileSize,
    h = w / 2,
    lawn = rgb(p.lawn),
    road = rgb(p.road)
  const rim = [205, 211, 132]
  function tile(mask: number, seed: number) {
    const data = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = 4 * (y * w + x),
          cx = (x + 0.5) / w - 0.5,
          cy = (y + 0.5) / h - 0.5
        if (Math.abs(cx) + Math.abs(cy) > 0.5) continue
        const X = cx * 64 + seed * 91,
          Y = cy * 64 + seed * 72
        const grain = noise(X / 11, Y / 11) * 11 + noise(X / 4, Y / 4) * 7 + noise(X / 1.7, Y / 1.7) * 5
        const edge = fade((0.5 - Math.abs(cx) - Math.abs(cy)) * 14)
        const n = grain * edge
        // 변에 닿기 전에 흙길의 흔들림을 없애 이웃 조각과 같은 지점에서 잇는다.
        const fringe =
          fade((0.5 - Math.abs(cx) - Math.abs(cy) - 1.6 / w) * 12) *
          (noise(X / 6, Y / 6) * 0.095 + noise(X / 2, Y / 2) * 0.077)
        const rgb = [0, 0, 0]
        for (const dx of [-0.25, 0.25])
          for (const dy of [-0.25, 0.25]) {
            const a = cx + dx / w,
              b = cy + dy / h
            const d = mask < 0 ? -1 : distance(mask, a + b, b - a) - 0.24 + fringe
            const bank = fade(d / 0.095 + 1) * 0.43,
              shade = 20 * fade(1 - Math.abs(d - 0.023) / 0.078),
              t = fade(d / 0.05 + 0.5)
            for (let c = 0; c < 3; c++) rgb[c] += mix(mix(lawn[c] + n, rim[c], bank), road[c] + n * 0.69 - shade, t) / 4
          }
        data.set(rgb, i)
        data[i + 3] = 255
      }
    return data
  }
  const light = Array.from({ length: 2048 }, (_, i) => {
    const x = i % 64,
      y = Math.floor(i / 64)
    return Math.round(
      p.shade *
        (0.54 * Math.sin(Math.PI * (x / 8 + y / 16)) +
          0.29 * Math.cos(Math.PI * (x / 16 - y / 4)) +
          0.17 * Math.sin(Math.PI * (x / 4 + y / 8)))
    )
  })
  return {
    light,
    edges: tiles.map(({ bitmask }) => tile(bitmask, bitmask + 1)),
    lower: tile(-1, 733),
    variants: Array.from({ length: 10 }, (_, i) => tile(i < 5 ? 255 : -1, 734 + i)),
    flowers: p.flowers ? blossoms(w, h) : []
  }
}

function blossoms(w: number, h: number) {
  return [0, 1, 2].map((k) => {
    const data = new Uint8ClampedArray(w * h * 4)
    const centres = [
      [0.42, 0.54],
      [0.65, 0.34],
      [0.28, 0.31]
    ].slice(0, k + 1)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        for (const [a, b] of centres) {
          const dx = (x + 0.5) / w - a,
            dy = (y + 0.5) / h - b
          const r = Math.hypot(dx, dy * 0.66)
          const edge = 0.054 + 0.009 * Math.cos(5 * Math.atan2(dy, dx))
          const i = (y * w + x) * 4
          if (r < edge + 0.5 / w)
            data.set([255, r < 0.024 ? 192 : 251, r < 0.024 ? 55 : 212, 230 * fade((edge - r) * w + 0.5)], i)
          else if (!data[i + 3] && Math.hypot(dx, (dy - 0.1) * 0.7) < 0.078) data.set([63, 108, 60, 95], i)
        }
      }
    return data
  })
}
