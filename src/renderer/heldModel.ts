import * as T from 'three'
import type { Source } from '../shared/gesture'
import { modelScene } from './view'
import envelope from '../../resources/envelope.json'

export async function itemModel(source?: Source) {
  if (!source) return new T.ObjectLoader().parse(envelope)
  const result = await window.studio({ op: 'item', id: source.model, saved: source })
  if (!result.item) throw new Error(result.error || '물건을 열지 못했습니다.')
  const { gltf, apply } = await modelScene(result.item.bytes, !!source.build)
  apply(source.edits)
  const model = gltf.scene
  const box = new T.Box3().setFromObject(model, true)
  const span = Math.max(...box.getSize(new T.Vector3()).toArray())
  if (!span) throw new Error('물건의 크기를 잴 수 없습니다.')
  model.position.sub(box.getCenter(new T.Vector3())).divideScalar(span)
  model.scale.divideScalar(span)
  return model
}
