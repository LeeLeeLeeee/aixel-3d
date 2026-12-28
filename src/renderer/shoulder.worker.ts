import { buildWalk, type Request } from './shoulder'
import { modelScene } from './view'

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    const { scene, objects, apply } = await modelScene(data.bytes, true)
    apply(data.edits)
    scene.updateMatrixWorld(true)
    self.postMessage(
      buildWalk(
        Array.from(objects.values(), (o) => o.mesh),
        data.parts,
        data.walk,
        data.edits,
        data.placed
      )
    )
  } catch (error) {
    console.error(error)
    self.postMessage(null)
  }
}
