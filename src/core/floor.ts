import { PNG } from 'pngjs'
import { type Floor, paintFloor, tiles } from '../shared/floor'

export function floorFiles(p: Floor) {
  const { edges, lower, variants, flowers, light } = paintFloor(p)
  const w = p.tileSize,
    h = w / 2
  function sheet(images: Uint8ClampedArray[], cols = images.length) {
    const png = new PNG({ width: w * cols, height: h * Math.ceil(images.length / cols) })
    png.data.fill(0)
    images.forEach((tile, i) => {
      for (let y = 0; y < h; y++)
        png.data.set(
          tile.subarray(y * w * 4, (y + 1) * w * 4),
          4 * ((Math.floor(i / cols) * h + y) * png.width + (i % cols) * w)
        )
    })
    return PNG.sync.write(png)
  }
  const weights = Array(6).fill(1)
  const terrainDetail = flowers.length
    ? {
        version: 1,
        lower: {
          pieces: flowers.map((_, i) => ({
            id: 'daisy-' + i,
            place: 'inside',
            cells: [1, 1],
            rect: [i * w, 0, w, h],
            offset: [0, 0],
            chance: i === 0 ? 2 : 1
          }))
        }
      }
    : undefined
  const spec = {
    version: 1,
    layout: 47,
    view: 'quarter',
    display: 'smooth',
    light,
    tileSize: w,
    tileWidth: w,
    tileHeight: h,
    columns: 8,
    tiles,
    lower: 'lower.png',
    pairs: 0,
    mismatches: [],
    variants: { file: 'variants.png', upper: 5, lower: 5, weights: { upper: weights, lower: weights } },
    terrainDetail
  }
  const files: Record<string, Buffer> = {
    'asset.json': Buffer.from(JSON.stringify({ version: 1, kind: 'tileset' })),
    'tileset.json': Buffer.from(JSON.stringify(spec)),
    'tiles.png': sheet(edges, 8),
    'lower.png': sheet([lower]),
    'variants.png': sheet(variants)
  }
  if (terrainDetail) files['detail.png'] = sheet(flowers)
  return files
}
