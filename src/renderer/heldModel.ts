import * as T from 'three'
import type { Source } from '../shared/gesture'
import type { Reply } from '../shared/studio'
import { dispose, modelScene } from './view'
import envelope from '../../resources/envelope.json'

type Held = NonNullable<Reply['item']>
import { measureGrips, type Grips } from './grips'
export type { Grips } from './grips'

export async function initialGrip(item: Held) {
  const { model, handle } = await normalized(item)
  const grip = measureGrips(model, handle).handle
  dispose(model)
  return grip
}

export async function itemModel(source?: Source, grips?: (v: Grips) => void) {
  if (!source) return new T.ObjectLoader().parse(envelope)
  const result = await window.studio({ op: 'item', id: source.model, saved: source })
  if (!result.item) throw new Error(result.error || '물건을 열지 못했습니다.')
  const { model, handle } = await normalized(result.item)
  grips?.(measureGrips(model, handle))
  return model
}
async function normalized({ source, bytes, handle }: Held) {
  const { gltf, apply, objects } = await modelScene(bytes, !!source.build)
  apply(source.edits)
  const model = gltf.scene
  const box = new T.Box3().setFromObject(model, true)
  const span = Math.max(...box.getSize(new T.Vector3()).toArray())
  if (!span) throw new Error('물건의 크기를 잴 수 없습니다.')
  model.position.sub(box.getCenter(new T.Vector3())).divideScalar(span)
  model.scale.divideScalar(span)
  return { model, handle: handle ? objects.get(handle)?.mesh : undefined }
}
