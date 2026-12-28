import { dragging, Tool, Status, ViewTools } from './Desk'
import { ToolIcon as Icon } from './common/ToolIcon'
import { GamePreview } from './GamePreview'
import type { Game } from '../shared/pictures'
import { templates } from '../shared/presets'
import { editable, solve, poseAt } from '../shared/solve'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Box3, Mesh, GridHelper, OrthographicCamera, WebGLRenderer, Vector3, MathUtils } from 'three'
import { createView, dispose } from './view'
import { itemModel, type Grips } from './heldModel'
import { Grip, ItemPanel, RangeBar, useChangedSource } from './Item'
import { firstWalk, fitPreset, rig, type Issue } from './pose'
import { frames, handOptions, joints, jointTip, linkParts, paws, parent, stepSize, type Joint, type Walk } from '../shared/walk'
import type { Model } from '../shared/studio'
import { FacePanel, description } from './Face'
import {
  expressionOf,
  type Expression,
  type Face,
  firstGesture,
  pairGesture,
  attached,
  type Item,
  attackPaces,
  farthestCut,
  gestureTimes,
  phases,
  type Gesture,
  custom,
  extraName,
  pairTitle,
  conflictsWithPair,
  renameClip,
  newClip,
  type Track,
  type Clip
} from '../shared/gesture'
import { performancePose } from './gesture'
import { rowKeys, putPose } from '../shared/tracks'
import { HoldTracks } from './HandHold'
import { label, PosePins, PosePanel, KeyTrack, type Controls } from './KeyPose'
import { arms, type Request, type Result } from './shoulder'
import './motion.css'

const humanNames: Record<Joint, string> = {
  Body: '몸통',
  Head: '머리',
  Tail: '꼬리',
  Hem: '옷자락',
  ArmL: '왼 어깨',
  ElbowL: '왼 팔꿈치',
  ArmR: '오른 어깨',
  ElbowR: '오른 팔꿈치',
  HipL: '왼 골반',
  KneeL: '왼 무릎',
  HipR: '오른 골반',
  KneeR: '오른 무릎'
}
const colors: Record<Joint, string> = {
  Body: '#293451',
  Head: '#efbd63',
  Tail: '#a37159',
  Hem: '#13bd9a',
  ArmL: '#8172bd',
  ElbowL: '#c98cdb',
  ArmR: '#d56753',
  ElbowR: '#fba988',
  HipL: '#3262a3',
  KneeL: '#689fe5',
  HipR: '#539133',
  KneeR: '#a4c447'
}
// The automatic hand follows the camera in the game. The stage holds it in the left one.
const holds = { left: ['ElbowL'], right: ['ElbowR'], auto: ['ElbowL'], mouth: ['Head'], neck: ['Body'] }
const walkControls = [
  ['stride', '보폭', 0.1, 2],
  ['rate', '빠르기', 1, 4],
  ['swing', '팔 흔들기', 0, 1.2],
  ['rise', '오르내림', 0, 0.3],
  ['sway', '뒤뚱거림', 0, 0.22],
  ['follow', '늦게 따라옴', 0, 1.5],
  ['flare', '옷자락 벌림', 0, 0.6]
] as const

function jumpRanges(jumps: number[]) {
  const ranges: string[] = []
  for (let i = 0; i < jumps.length; i++) {
    const start = jumps[i] + 1
    while (jumps[i + 1] === jumps[i] + 1) i++
    const end = jumps[i] + 1
    ranges.push(start === end ? String(start) : start + '~' + end)
  }
  return ranges.join(', ')
}

async function prepare(
  model: Model,
  initial: Walk,
  canvas: HTMLCanvasElement,
  game: HTMLCanvasElement,
  pick: (s: string) => void
) {
  const view = await createView(
    model.bytes,
    true,
    canvas,
    game,
    false,
    { angle: model.draft.walk && !initial.hop ? -Math.PI / 2 : 0.42, elevation: 0.12, zoom: 1 },
    pick
  )
  view.update(model.draft.edits, '', [], null, () => {})
  const objects = [...view.objects.values()]
  const base = objects.map((o) => o.material.color.clone())
  const skeleton = rig(objects.map((o) => o.mesh))
  const stage = performancePose(
    view.scene,
    objects.map((o) => o.mesh),
    model.parts,
    model.draft.walk ?? initial,
    skeleton.dress
  )
  const grid = new GridHelper(32, 32, 0x555555, 0x404040)
  grid.material.transparent = true
  grid.material.opacity = 0.45
  grid.layers.set(1)
  view.scene.add(grid)
  const origin = view.floor.position.clone()
  function shadow(w: Walk, g?: Gesture, frame = 0) {
    view.floor.position.copy(origin)
    if (!w.quadruped || !g || !custom(g)) return
    const key = poseAt(w, g, frame)
    const roll = key.turn.Body?.[2] ?? 0
    view.floor.position.x += (key.move.Body?.[0] ?? 0) - Math.sin(roll) * w.rest.Body[1] * 0.5
  }
  function paint(w: Walk, phase?: number, g?: Gesture, face?: Face, carrying?: Gesture) {
    const tracks = skeleton.pose(w, g ? undefined : phase)
    stage.act(w, g, (phase ?? 0) * frames, false, face, carrying, tracks?.Body.matrix)
    shadow(w, g, (phase ?? 0) * frames)
    const size = stepSize(w)
    grid.scale.setScalar(size)
    grid.position.z = g ? 0 : -(((phase ?? 0) * 2) % 1) * size
    view.draw()
  }
  return {
    ...skeleton,
    grid,
    stage,
    view,
    paint,
    shadow,
    show(w: Walk, setup: boolean) {
      objects.forEach(({ mesh, material }, i) =>
        material.color.set(setup ? colors[w.links[mesh.name]] : base[i])
      )
    }
  }
}

type Props = {
  target?: Game
  sideGame: boolean
  focusSway: boolean
  focusJoint: boolean
  focusItem: boolean
  focusFace: boolean
  model: Model
  initial: Walk
  contacts?: ReadonlyMap<string, string[]>
  direct?: (request: string) => Promise<boolean>
  saveFace: (face: Face) => Promise<boolean>
  saveClips: (clips: Clip[]) => Promise<boolean>
  saveGesture: (g: Gesture | null) => Promise<boolean>
  save: (w: Walk | null) => Promise<boolean>
}
function Gallery({
  sideGame,
  ready,
  w,
  face,
  item,
  loaded,
  clips,
  choose
}: {
  ready: Awaited<ReturnType<typeof prepare>>
  w: Walk
  face?: Face
  item?: Item
  loaded: string
  sideGame: boolean
  clips: Clip[]
  choose: (rows: { clip: Clip; note: string }[]) => void
}) {
  const grid = useRef<HTMLDivElement>(null)
  const [sideView, setSideView] = useState(sideGame)
  const [selected, select] = useState<string[]>([])
  function toggle(kind: string) {
    select(selected.includes(kind) ? selected.filter((name) => name !== kind) : [...selected, kind])
  }
  const choices = useMemo(
    () =>
      templates
        .filter((kind) => !w.quadruped || kind === '맞기' || kind === '폴짝' || kind === '쓰러지기')
        .map((kind) => {
          let basis: NonNullable<Clip['basis']> = kind
          if (sideView && kind === '폴짝') basis = '옆뷰 점프'
          if (sideView && !w.quadruped && kind === '쓰러지기') basis = '옆뷰 쓰러지기'
          const base = newClip(kind === '휘두르기' ? '공격' : basis === '옆뷰 점프' ? '점프' : kind)
          const { best, amount, issues } = fitPreset(w, ready.stage.ends, ready, basis, base, item)
          const reduction = {
            휘두르기: '내딛는 폭과 몸 기울기',
            맞기: '몸 젖히기',
            쓰러지기: '몸 눌림',
            폴짝: '몸 눌림과 늘어남',
            '손 흔들기': '몸 기울기'
          }
          const note =
            (amount < 1
              ? (basis === '옆뷰 점프' && !w.quadruped ? '다리 당김과 몸 기울기' : reduction[kind]) +
                ' 줄임 · '
              : '') + (issues.length ? '표시한 컷을 확인하세요' : amount < 1 ? '몸과 옷에 맞췄어요' : '')
          return { kind, clip: best, note, times: gestureTimes(best) }
        }),
    [ready, w, item, sideView]
  )
  useEffect(() => {
    const canvases = grid.current!.querySelectorAll('canvas')
    const renderer = new WebGLRenderer({ alpha: true, antialias: true })
    renderer.setSize(336, 336)
    const span = ready.view.span
    const r = span * 0.85
    const camera = new OrthographicCamera(-r, r, r, -r, 0.01 * span, span * 10)
    const last: number[] = []
    const start = performance.now()
    function draw() {
      const time = performance.now() - start
      ready.pose(w)
      ready.show(w, false)
      ready.view.floor.scale.setScalar(0.55)
      choices.forEach(({ clip, times, kind }, i) => {
        let t = time % (times.reduce((a, b) => a + b) + 390)
        const n = times.findIndex((duration) => (t -= duration) < 0)
        if (last[i] === n) return
        last[i] = n
        const center =
          kind === '쓰러지기' && !w.quadruped ? -0.32 * span : kind === '휘두르기' ? 0.23 * span : 0
        const wave = kind === '손 흔들기'
        camera.position.set(
          (kind === '휘두르기' ? -3.9 : wave ? (clip.keys[1].move.ElbowR ? 1 : -1) * 0.86 : 2.6) * span,
          1.9 * span,
          3 * span + center
        )
        camera.lookAt(0, (kind === '쓰러지기' ? 0.34 : 0.57) * span, center)
        ready.stage.act(w, clip, n < 0 ? 23 : n, false, face)
        ready.shadow(w, clip, n < 0 ? 23 : n)
        renderer.render(ready.view.scene, camera)
        const ctx = canvases[i].getContext('2d')!
        ctx.clearRect(0, 0, 336, 336)
        ctx.drawImage(renderer.domElement, 0, 0)
      })
      ready.shadow(w)
      ready.view.floor.scale.setScalar(1)
    }
    draw()
    const tick = setInterval(draw, 32)
    return () => {
      clearInterval(tick)
      renderer.dispose()
      // The browser drops the oldest context once 16 are open, and that is the stage.
      renderer.forceContextLoss()
    }
  }, [w, ready, choices, face, loaded])
  return (
    <div className="presets" ref={grid}>
      <header>
        <label title="높이는 게임에서 정하고 자세만 바꿉니다">
          <input type="checkbox" checked={sideView} onChange={(e) => setSideView(e.currentTarget.checked)} />
          옆뷰용{sideView ? ' · 점프 높이는 게임에서' : ''}
        </label>
        {selected.length ? (
          <button
            className="primary"
            onClick={() => choose(choices.filter((c) => selected.includes(c.kind)))}
          >
            {selected.length}개 만들기
          </button>
        ) : (
          <small>여럿 만들려면 오른쪽 위에 체크하세요</small>
        )}
      </header>
      {choices.map(({ kind, clip, note }) => {
        const made = clips.some((c) => (c.basis ? c.basis === clip.basis : c.name === clip.name))
        const checked = selected.includes(kind)
        return (
          <div key={kind}>
            <button
              aria-pressed={checked}
              onClick={() => (selected.length ? toggle(kind) : choose([{ clip, note }]))}
            >
              <canvas width="336" height="336" />
              <b>{clip.basis}</b>
            </button>
            {made && <small>이미 있음</small>}
            <input
              type="checkbox"
              checked={checked}
              aria-label={clip.basis + ' 함께 만들기'}
              onChange={() => toggle(kind)}
            />
          </div>
        )
      })}
      <button disabled={!!selected.length} onClick={() => choose([{ clip: newClip('새 동작'), note: '' }])}>
        <span aria-hidden="true">＋</span>
        <b>빈 동작</b>
      </button>
    </div>
  )
}

function DeleteClip({ remove }: { remove: () => void }) {
  const [confirm, ask] = useState(false)
  if (!confirm) return <button onClick={() => ask(true)}>동작 삭제…</button>
  return (
    <>
      <button onClick={remove}>이 동작 삭제</button>
      <button onClick={() => ask(false)}>취소</button>
    </>
  )
}

export function Motion({
  target,
  sideGame,
  model,
  initial,
  contacts,
  save,
  saveFace,
  saveClips,
  saveGesture,
  direct,
  focusSway,
  focusJoint,
  focusItem,
  focusFace
}: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const game = useRef<HTMLCanvasElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const coatDialog = useRef<HTMLDialogElement>(null)
  const [hasCoat, setHasCoat] = useState(false)
  const [amount, setAmount] = useState<number>()
  const [ready, setReady] = useState<Awaited<ReturnType<typeof prepare>>>()
  const [error, setError] = useState('')
  const [setup, setSetup] = useState(!initial.hop && (focusJoint || !model.draft.walk))
  const paired = pairGesture(model.draft)
  const pairedItem = attached(paired, initial.quadruped)
  const itemFrame = pairedItem ? MathUtils.clamp(11, pairedItem.start, pairedItem.release) : 0
  const [playing, play] = useState(!setup && !focusFace && !focusItem)
  const [frame, seek] = useState(focusItem ? itemFrame : 0)
  const [part, pick] = useState(model.parts[0].key)
  const [preview, change] = useState<Walk>()
  const [jumps, setJumps] = useState<number[]>([])
  const [issues, setIssues] = useState<Issue[]>([])
  const [issue, showIssue] = useState<Issue>()
  const [joint, select] = useState<Joint>('Body')
  const [editing, edit] = useState(focusFace || focusItem)
  const [request, setRequest] = useState('')
  const [temp, adjust] = useState<Gesture>()
  // The publication identity survives a rename, undo and redo, even when the old name is reused.
  const [clipId, choose] = useState(focusItem && custom(paired) ? paired.origin ?? paired.name : '')
  const [creating, start] = useState<'new' | 'rename'>()
  const [note, notify] = useState('')
  const [shifted, markShifted] = useState('')
  const [nameInput, typeName] = useState('')
  // Text pasted from a file name can hold decomposed Hangul.
  const typed = nameInput.trim().normalize('NFC')
  const [controls, update] = useState<Controls>({ id: 'ElbowR', rotate: false, jump: false })
  const [expanded, expand] = useState(false)
  const [row, selectRow] = useState<Track>()
  const [sample, sampleAt] = useState<{ clip: Clip; frame: number }>()
  const clips = model.draft.clips ?? []
  const selected = clips.find((c) => (c.origin ?? c.name) === clipId)
  const g = !setup && editing ? (temp ?? selected ?? model.draft.gesture ?? firstGesture) : undefined
  const clip = custom(g) ? g : undefined
  const duplicate =
    !!(pairedItem?.pair && conflictsWithPair(typed, pairTitle(pairedItem))) ||
    clips.some(
      (c) => (creating !== 'rename' || c !== selected) && c.name.toLowerCase() === typed.toLowerCase()
    )
  const invalid = duplicate || !extraName.safeParse(typed).success
  const w = preview ?? initial
  const hop = w.hop
  const title = w.quadruped ? '반기기' : '건네기'
  const activeMotion = clip?.name ?? (g ? title : '걷기')
  const activeButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    activeButton.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeMotion, creating, setup, hop])
  const [panel, setPanel] = useState<'pose' | 'item' | 'face'>(
    focusFace ? 'face' : focusItem ? 'item' : 'pose'
  )
  const facePick = useRef<((key: string) => void) | null>(null)
  const [remap, setRemap] = useState(false)
  const mapping = !!g && panel === 'face' && (remap || !model.draft.face)
  const [hover, previewFace] = useState<Expression>()
  const expression = expressionOf(g, w.quadruped)
  const [rotate, rotation] = useState(false)
  const item = attached(g, w.quadruped)
  const latest = useChangedSource(item?.source)
  const refresh = item && latest ? () => changeItem({ ...item, source: latest }, true) : undefined
  const carrying = !setup && !editing && pairedItem?.carry ? paired : undefined
  const held = creating === 'new' ? pairedItem : (item ?? attached(carrying, w.quadruped))
  const key = held ? JSON.stringify(held.source ?? null) : ''
  const [grips, setGrips] = useState<Grips>()
  const [reach, setReach] = useState<number>()
  const [loaded, setLoaded] = useState('')
  useEffect(() => {
    if (!ready || !key) return
    let closed = false
    setError('')
    const holder = ready.stage.holder
    void itemModel(held?.source, (v) => {
      if (!closed) setGrips(v)
    })
      .then((o) => {
        if (closed) return dispose(o)
        holder.add(o)
        setLoaded(key)
      })
      .catch((e) => {
        if (!closed) setError(String(e))
      })
    return () => {
      closed = true
      dispose(holder)
      holder.clear()
      setGrips(undefined)
      setLoaded('')
      setError('')
    }
  }, [ready, key])
  const names = w.quadruped
    ? {
        ...humanNames,
        ArmL: '왼 앞다리',
        ElbowL: '왼 앞발',
        ArmR: '오른 앞다리',
        ElbowR: '오른 앞발',
        HipL: '왼 뒷다리',
        KneeL: '왼 뒷발',
        HipR: '오른 뒷다리',
        KneeR: '오른 뒷발'
      }
    : humanNames
  const options = useMemo(
    () => setup && contacts ? handOptions(w, model.parts, model.draft.edits, contacts) : [],
    [setup, contacts, w, model.parts, model.draft.edits]
  )
  const links = Object.values(w.links)
  const active = joints.filter((j) => (j !== 'Tail' && j !== 'Hem') || links.includes(j))
  const name = (key: string) => model.draft.edits[key]?.label || model.parts.find((p) => p.key === key)?.name
  const [coords, setCoords] = useState<Partial<Record<Joint, number[]>>>({})
  const [spot, setSpot] = useState<number[]>()
  useEffect(() => {
    let closed = false
    const creating = prepare(model, initial, canvas.current!, game.current!, (key) =>
      facePick.current ? facePick.current(key) : pick(key)
    )
    creating
      .then((v) => {
        if (closed) return
        if (focusItem) v.view.rotate(0.48)
        setReady(v)
      })
      .catch((e) => setError(String(e)))
    return () => {
      closed = true
      void creating.then(
        (v) => v.view.close(),
        () => {}
      )
    }
  }, [])
  useEffect(() => {
    change(undefined)
    showIssue(undefined)
    if (!model.draft.walk && !initial.hop) {
      edit(false)
      setSetup(true)
      play(false)
    }
  }, [initial])
  useEffect(() => {
    if (!ready || mapping) return
    if (w.hop) {
      ready.pose(w)
      ready.view.scene.updateMatrixWorld(true)
      const bounds = new Box3()
      for (const { mesh } of ready.view.objects.values()) bounds.expandByObject(mesh, true)
      bounds.max.y += w.hop.size * w.hop.height
      return ready.view.fitMotion(bounds)
    }
    if (!clip || setup) return ready.view.fitMotion()
    ready.pose(w)
    const bounds = new Box3()
    for (let n = 0; n < frames; n++) {
      ready.stage.act(w, clip, n, false, model.draft.face)
      ready.view.scene.updateMatrixWorld()
      ready.view.scene.traverseVisible((o) => {
        if (o instanceof Mesh && o !== ready.view.floor) bounds.expandByObject(o)
      })
    }
    ready.view.fitMotion(bounds)
  }, [ready, setup, clip?.name, loaded, mapping, w.hop])
  // Apart from the framing above, so that an edit keeps the zoom.
  useEffect(() => {
    setReach(undefined)
    if (!ready || setup || mapping || selected?.strike === undefined) return
    const { item, strike } = selected
    const from = item ? holds[item.hand] : ['ElbowL', 'ElbowR']
    const tips = Array.from({ length: frames }, (_, n) => {
      if (item && (n < item.start || n > item.release)) return
      ready.stage.act(w, selected, n, false, model.draft.face)
      ready.view.scene.updateMatrixWorld()
      const tip = new Box3()
      for (const { mesh } of ready.view.objects.values())
        if (from.includes(w.links[mesh.name])) tip.expandByObject(mesh, true)
      if (item) tip.expandByObject(ready.stage.holder, true)
      return tip.isEmpty() ? undefined : { front: tip.max.z, low: tip.min.y }
    })
    setReach(farthestCut(tips, strike, w.rest.Body[1]))
  }, [ready, setup, selected, loaded, mapping, w])
  useEffect(() => {
    if (!ready || setup || mapping) return
    const authored = editing && selected
    const checked = authored
      ? ready.check(
          initial,
          false,
          (n) => solve(initial, ready.stage.ends, poseAt(initial, authored, n, ready.stage.ends)).matrices,
          authored.basis === '옆뷰 점프',
          authored.hemFollow
        )
      : editing || initial.hop
        ? []
        : ready.check(initial)
    setHasCoat(!initial.hop && !initial.quadruped && !!ready.coat(initial))
    setJumps(checked.filter((i) => i.jump).map((i) => i.frame))
    setIssues(checked.filter((i) => !i.jump))
    showIssue(undefined)
    ready.show(initial, false)
    const source = canvas.current!
    strip.current?.querySelectorAll('canvas').forEach((c, i) => {
      ready.paint(
        initial,
        i / 8,
        editing ? (selected ?? model.draft.gesture ?? firstGesture) : undefined,
        model.draft.face,
        carrying
      )
      const size = Math.min(source.width, source.height)
      const ctx = c.getContext('2d')!
      ctx.clearRect(0, 0, c.width, c.height)
      ctx.drawImage(
        source,
        (source.width - size) / 2,
        (source.height - size) / 2,
        size,
        size,
        0,
        0,
        c.width,
        c.height
      )
    })
  }, [
    ready,
    initial,
    setup,
    editing,
    selected,
    model.draft.gesture,
    model.draft.face,
    loaded,
    carrying,
    mapping,
    creating
  ])
  useEffect(() => {
    if (!ready) return
    ready.show(w, setup)
    const shown = g && hover ? { ...g, expression: { ...hover, start: -7, last: 23 } } : g
    ready.paint(
      w,
      mapping || setup ? undefined : (sample?.frame ?? frame) / frames,
      mapping ? undefined : (sample?.clip ?? shown),
      model.draft.face,
      carrying
    )
    ready.view.renderGame()
  }, [
    ready,
    w,
    setup,
    frame,
    sample,
    g,
    loaded,
    carrying,
    model.draft.gesture,
    model.draft.face,
    hover,
    mapping,
    creating
  ])
  useEffect(() => {
    if (!ready || !mapping) return
    const head = new Vector3(...w.rest.Head)
    head.y += ready.view.span * 0.1
    ready.view.portrait(head)
    return () => ready.view.rotate(0.55)
  }, [ready, mapping])
  useEffect(() => {
    if (!playing || setup) return
    const start = performance.now()
    let timer = 0
    const times = g && gestureTimes(g)
    const cycle = clip?.loop && times && times.reduce((a, b) => a + b, 0)
    function tick(now: number) {
      if (times) {
        let elapsed = now - start
        let current = frame
        if (cycle) {
          elapsed = (elapsed + times.slice(0, frame).reduce((a, b) => a + b, 0)) % cycle
          current = 0
        }
        while (current < frames && elapsed >= times[current]) elapsed -= times[current++]
        seek(Math.min(frames - 1, current))
        if (current === frames) {
          play(false)
          return
        }
      } else seek((frame + Math.floor(((now - start) * w.rate * frames) / 2000)) % frames)
      timer = requestAnimationFrame(tick)
    }
    timer = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(timer)
  }, [playing, setup, w.rate, g])
  useEffect(() => {
    if (!ready || (!setup && !issue)) return
    let timer = 0,
      last = ''
    const source = canvas.current!
    function update() {
      const camera = ready!.view.camera
      const state = [
        ...camera.matrixWorld.elements,
        camera.top,
        source.clientWidth,
        source.clientHeight
      ].join(',')
      if (state !== last) {
        last = state
        const project = (p: Vector3) => {
          const v = p.clone().project(camera)
          return [((1 + v.x) * source.clientWidth) / 2, ((1 - v.y) * source.clientHeight) / 2]
        }
        if (setup) setCoords(Object.fromEntries(joints.map((j) => [j, project(new Vector3(...w.rest[j]))])))
        if (issue) setSpot(project(issue.at))
      }
      timer = requestAnimationFrame(update)
    }
    update()
    return () => cancelAnimationFrame(timer)
  }, [ready, setup, w, issue])
  const [checking, setChecking] = useState(false)
  const [adjustment, remember] = useState<Result & { original: Walk }>()
  const savedMotion = !!(model.draft.gesture || clips.length)
  const showAdjustment =
    adjustment &&
    model.draft.walk &&
    !savedMotion &&
    adjustment.affected.every((arm) => w.rest[arm].every((v, i) => v === adjustment.walk.rest[arm][i]))
  const side = adjustment?.affected.length === 2 ? '양쪽' : adjustment?.affected[0] === 'ArmR' ? '오른쪽' : '왼쪽'
  function restoreShoulders() {
    if (!adjustment) return
    const rest = { ...w.rest }
    for (const arm of adjustment.affected) rest[arm] = adjustment.original.rest[arm]
    // The notice hides while the shoulders differ, and returns if this is undone.
    void save({ ...w, rest })
  }
  useEffect(() => {
    if (!checking || !ready) return
    if (model.draft.walk) return setChecking(false)
    async function finish(result?: Result) {
      if (!ready) return
      setChecking(false)
      if (!(await save(result?.walk ?? firstWalk(w, ready.check)))) return
      remember(result?.affected.length ? { ...result, original: w } : undefined)
      setSetup(false)
      play(true)
      ready.view.rotate(-Math.PI / 2)
    }
    if (w.quadruped || w.hop || savedMotion) {
      void finish()
      return
    }
    const worker = new Worker(new URL('./shoulder.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }: MessageEvent<Result | null>) => void finish(data ?? undefined)
    worker.onerror = () => void finish()
    worker.postMessage({
      bytes: model.bytes,
      parts: model.parts,
      edits: model.draft.edits,
      walk: w,
      placed: arms.filter((arm) => w.rest[arm].some((v, i) => v !== initial.rest[arm][i]))
    } satisfies Request)
    return () => worker.terminate()
  }, [checking, ready, w, model.draft, savedMotion])
  function commit(value: Walk) {
    if (!model.draft.walk) {
      change(value)
      return
    }
    void save(value).finally(() => change(undefined))
  }
  function link(keys: string[], to: Joint) {
    if (!ready) return
    const { ends } = ready.stage
    const next = linkParts(w, keys, to, ends)
    const moved = (['ElbowL', 'ElbowR'] as const).some(
      (j) => JSON.stringify(jointTip(w, ends, j)) !== JSON.stringify(jointTip(next, ends, j))
    )
    if (moved && (clips.length || model.draft.gesture)) markShifted(JSON.stringify(next.links))
    commit(next)
  }
  function stopAt(n: number) {
    play(false)
    seek(n)
    showIssue(g && !clip ? undefined : issues.find((i) => i.frame === n))
  }
  function changeItem(value: Item | null, finished: boolean) {
    if (!g) return
    play(false)
    applyGesture({ ...g, item: value }, finished)
  }
  // An older gesture keeps its letter and smile implicit. Spelling them out is not an edit.
  const chosen = (v: Gesture) => JSON.stringify([attached(v, w.quadruped), expressionOf(v, w.quadruped)])
  function applyGesture(next: Gesture | Clip, finished: boolean) {
    const saved = model.draft.gesture
    if (finished && custom(next) && JSON.stringify(selected) === JSON.stringify(next))
      return adjust(undefined)
    if (finished && !custom(next) && saved && chosen(saved) === chosen(next)) return adjust(undefined)
    adjust(next)
    if (finished)
      void (
        custom(next) ? saveClips(clips.map((c) => (c.name === next.name ? next : c))) : saveGesture(next)
      ).finally(() => adjust(undefined))
  }
  function openPanel(next: typeof panel) {
    previewFace(undefined)
    setRemap(false)
    setPanel(next)
    stopAt(clip ? frame : next === 'item' && item ? MathUtils.clamp(11, item.start, item.release) : 11)
  }
  const drag = useRef<{ x: number; y: number; start: Vector3 } | undefined>(undefined)
  function switchMotion(name: string, list = clips) {
    selectRow(undefined)
    notify('')
    choose(list.find((c) => c.name === name)?.origin ?? name)
    edit(name !== '걷기')
    adjust(undefined)
    setPanel('pose')
    previewFace(undefined)
    setRemap(false)
    sampleAt(undefined)
    stopAt(0)
    ready?.view.rotate(name === '걷기' ? -Math.PI / 2 : 0.48)
  }
  function togglePlayback() {
    showIssue(undefined)
    if (g && frame === frames - 1) seek(0)
    play(!playing)
  }
  function step(delta: number) {
    stopAt((frame + delta + frames) % frames)
  }
  useEffect(() => {
    if (setup || creating || amount !== undefined) return
    function shortcut(e: KeyboardEvent) {
      if (e.altKey || e.metaKey || e.ctrlKey || e.isComposing || dragging()) return
      if (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable],[inert]'))
        return
      // The chosen motion keeps focus after a click. Space plays it, as the footer says.
      if (e.code === 'Space' && e.target instanceof Element &&
          e.target.closest('button:not(.clipModes [aria-pressed=true]),summary')) return
      if (e.code === 'ArrowLeft') step(-1)
      else if (e.code === 'ArrowRight') step(1)
      else if (e.code === 'Space' && !e.repeat) togglePlayback()
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  })
  function chooseRow(id?: Track) {
    openPanel('pose')
    selectRow(id)
    if (id && id !== 'Tail') update({ ...controls, id })
  }
  const durations = g && gestureTimes(g)
  const poses = clip ? rowKeys(clip) : []
  function tickTitle(i: number) {
    const notes = issues
      .filter((issue) => issue.frame === i)
      .map((issue) => (issue.key ? name(issue.key) + ' ' : '') + issue.text)
    if (durations?.[i] === 0)
      notes.unshift(poses.some(k => k.frame === i) ? '자세는 남고 재생·보내기에서 빠져요' : '재생·보내기에서 빠져요')
    return notes.join(' · ')
  }
  const original = !clip?.pace || clip.originalTiming
  const paces = ['fast', 'normal', 'heavy'] as const
  const poseProps = clip && { c: clip, frame, row, seek: stopAt, change: applyGesture }
  const selection = {
    controls,
    update: (next: Controls) => {
      if (expanded) selectRow(next.id)
      update(next)
    },
    w
  }
  const savedAmount = (clip ?? w).hemFollow ?? 0
  const coatButton = (hasCoat || savedAmount > 0) && (
    <button className="coatButton" onClick={() => {
      const hit = issue?.text === '옷 뚫림' ? issue : issues.find(i => i.text === '옷 뚫림')
      stopAt(hit?.frame ?? frame)
      if (hit) ready?.view.rotate(Math.atan2(hit.at.x, hit.at.z))
      setAmount(savedAmount || 1)
      coatDialog.current?.showModal()
    }}>
      옷자락 벌림{savedAmount > 0 && ' ' + Math.round(savedAmount * 100) + '%'}
    </button>
  )
  useEffect(() => {
    const source = canvas.current
    if (!source || amount === undefined || !ready) return
    const side = Math.min(source.width, source.height)
    coatDialog.current?.querySelectorAll('canvas').forEach((c, i) => {
      const hemFollow = i ? amount || undefined : undefined
      const action = clip && { ...clip, hemFollow }
      ready.paint(clip ? w : { ...w, hemFollow }, frame / frames, action, model.draft.face, carrying)
      const ctx = c.getContext('2d')!
      ctx.clearRect(0, 0, c.width, c.height)
      ctx.drawImage(source, (source.width - side) / 2, (source.height - side) / 2, side, side, 0, 0, c.width, c.height)
    })
    ready.paint(w, frame / frames, clip, model.draft.face, carrying)
  }, [amount, ready, w, clip, frame, model.draft.face, carrying])
  const warnings = g && !clip ? [] : [...new Set(issues.map((i) => i.frame))]
  return (
    <main className="editor motion" inert={checking}>
      <nav className="rail" aria-label="동작 도구">
        {hop ? (
          <Tool icon="runs" label="통째로 뛰기" active onClick={() => stopAt(0)} title="처음 컷으로" />
        ) : (
          <Tool
            icon="joint"
            label="관절"
            active={setup}
            title={setup ? '관절 놓기' : '관절 고치기'}
            onClick={
              !setup && !creating
                ? () => {
                    switchMotion('걷기')
                    setSetup(true)
                    ready?.view.rotate(0.42)
                  }
                : undefined
            }
          />
        )}
        {model.draft.walk && !hop && (
          <>
            <Tool
              icon="runs"
              label="걷기"
              active={!g && !setup}
              title="걷기 보기"
              onClick={
                !creating
                  ? () => {
                      setSetup(false)
                      switchMotion('걷기')
                      play(true)
                    }
                  : undefined
              }
            />
            {!setup && !creating && (
              <>
                <hr />
                <Tool
                  icon="skeleton"
                  label="자세"
                  active={!!g && panel === 'pose'}
                  onClick={() => {
                    edit(true)
                    openPanel('pose')
                  }}
                />
                <Tool
                  icon="person"
                  label="표정"
                  active={!!g && panel === 'face'}
                  onClick={() => {
                    edit(true)
                    openPanel('face')
                  }}
                />
                <Tool
                  icon="blocks"
                  label="들 물건"
                  active={!!g && panel === 'item'}
                  onClick={() => {
                    edit(true)
                    openPanel('item')
                  }}
                />
              </>
            )}
          </>
        )}
      </nav>
      <ViewTools
        view={ready?.view}
        grid={ready?.grid}
        preview={<GamePreview canvas={game} target={target} view={ready?.view} />}
      >
        {setup && <b>관절 놓기</b>}
        {creating && <b>{creating === 'new' ? '새 동작' : '이름 바꾸기'}</b>}
        {hop ? (
          <b>통째로 뛰기</b>
        ) : (
          !setup &&
          !creating &&
          (clips.length ? (
            <div role="group" className="modes clipModes" aria-label="동작 고르기">
              {['걷기', title, ...clips.map((c) => c.name)].map((n) => (
                <button
                  key={n}
                  title={n}
                  ref={n === activeMotion ? activeButton : undefined}
                  aria-pressed={n === activeMotion}
                  onClick={() => switchMotion(n)}
                >
                  {n}
                </button>
              ))}
            </div>
          ) : (
            <div className="modes">
              <button
                aria-pressed={!g}
                onClick={() => {
                  edit(false)
                  stopAt(0)
                  ready?.view.rotate(-Math.PI / 2)
                }}
              >
                걷기
              </button>
              <button
                aria-pressed={!!g}
                onClick={() => {
                  edit(true)
                  stopAt(0)
                  play(true)
                  ready?.view.rotate(0.55)
                }}
              >
                {title}
              </button>
            </div>
          ))
        )}
      </ViewTools>
      <aside>
        {!setup && !hop && (
          <>
            <div className="head">
              <h2>동작</h2>
              {clip && !creating && (
                <button
                  onClick={() => {
                    start('rename')
                    typeName(clip.name)
                    play(false)
                  }}
                >
                  이름 바꾸기
                </button>
              )}
              {clip && panel === 'pose' && !creating && (
                <DeleteClip
                  key={clip.name}
                  remove={async () => {
                    if (await saveClips(clips.filter((c) => c !== selected))) switchMotion('걷기')
                  }}
                />
              )}
              <button
                className="newClip"
                onClick={() => {
                  start(creating ? undefined : 'new')
                  typeName('')
                  play(false)
                }}
              >
                {creating ? '취소' : '＋ 새 동작'}
              </button>
            </div>
            {creating ? (
              <>
                {creating === 'new' && <b>빈 동작에 이름 붙이기</b>}
                <form
                  className="direction"
                  onSubmit={async (e) => {
                    e.preventDefault()
                    const name = typed
                    if (invalid) return
                    const rename = creating === 'rename'
                    const next = rename
                      ? clips.map((c) => (c === selected ? renameClip(c, name) : c))
                      : [...clips, newClip(name, clips)]
                    if (!(await saveClips(next))) return
                    start(undefined)
                    if (!rename) switchMotion(name, next)
                  }}
                >
                  <input
                    aria-label="동작 이름"
                    maxLength={20}
                    autoFocus
                    placeholder="예) 손 흔들기"
                    value={nameInput}
                    onChange={(e) => typeName(e.target.value)}
                  />
                  <button className="soft" disabled={invalid}>
                    {creating === 'rename' ? '바꾸기' : '만들기'}
                  </button>
                </form>
              </>
            ) : null}
            {creating && invalid && nameInput && (
              <small>
                {duplicate
                  ? '이미 쓴 이름이에요. 영문 대소문자는 구별하지 않아요.'
                  : '한글, 영문, 숫자로 다른 이름을 적어 주세요.'}
              </small>
            )}
          </>
        )}
        {hop ? (
          <>
            <h2>통째로 뛰기</h2>
            <small>몸 전체가 함께 뛰어요. 게임에는 걷기로 보내요.</small>
            {(
              [
                ['height', '높이', 5, 45],
                ['squash', '눌림', 0, 25]
              ] as const
            ).map(([key, label, min, max]) => {
              const adjust = (n: number) => ({ ...w, hop: { ...hop, [key]: n / 100 } })
              const value = Math.round(hop[key] * 100)
              return (
                <label key={key} className="knob">
                  {label}
                  <input
                    type="range"
                    aria-label={label}
                    min={min}
                    max={max}
                    value={value}
                    onChange={(e) => change(adjust(+e.target.value))}
                    onPointerUp={(e) => commit(adjust(+e.currentTarget.value))}
                    onKeyUp={(e) => commit(adjust(+e.currentTarget.value))}
                    onPointerCancel={() => change(undefined)}
                  />
                  <small>{value}%</small>
                </label>
              )
            })}
            {model.draft.walk ? (
              <button className="remove" onClick={() => save(null)}>
                걷기 빼기
              </button>
            ) : (
              <button className="primary" onClick={() => save(w)}>
                걷기로 쓰기
              </button>
            )}
          </>
        ) : creating === 'new' ? (
          initial.quadruped && <small>네 발로 서는 몸에는 손을 쓰는 바탕이 없어요.</small>
        ) : g ? (
          <>
            {note && <small>{note}</small>}
            {panel === 'face' ? (
              <FacePanel
                model={model}
                mark={ready?.view.markFace}
                pick={facePick}
                mapping={mapping}
                map={(active) => {
                  setRemap(active)
                  stopAt(11)
                }}
                save={saveFace}
                value={expression}
                preview={previewFace}
                change={(value) => {
                  stopAt(value ? MathUtils.clamp(frame, value.start, value.last) : frame)
                  applyGesture({ ...g, expression: value }, true)
                }}
              />
            ) : panel === 'item' ? (
              <ItemPanel
                key={selected?.origin ?? selected?.name ?? title}
                attack={selected?.strike !== undefined}
                four={!!w.quadruped}
                grips={grips}
                busy={!direct}
                paired={
                  !(pairedItem?.pair || pairedItem?.carry) || (selected ?? model.draft.gesture) === paired
                }
                names={clips.map((c) => c.name)}
                id={model.id}
                item={item}
                refresh={item && item.release - item.start < 6 ? refresh : undefined}
                rotate={rotate}
                rotation={rotation}
                change={changeItem}
              />
            ) : poseProps ? (
              <PosePanel
                key={poseProps.c.name}
                ends={ready?.stage.ends}
                {...poseProps}
                {...selection}
                preview={(clip, frame) => sampleAt(clip && frame !== undefined ? { clip, frame } : undefined)}
              />
            ) : (
              <>
                <small>앱이 자세를 잇는 동작이에요. 직접 잡으려면 ＋ 새 동작을 누르세요.</small>
                {(
                  [...phases, ['reach', w.quadruped ? '앞발 높이' : '내밀기'], ['tilt', '고개 각도']] as const
                ).map(([key, label]) => {
                  const timing = key !== 'reach' && key !== 'tilt'
                  return (
                    <label key={key} className="knob">
                      {label}
                      <input
                        type="range"
                        aria-label={label}
                        min={timing ? 160 : key === 'tilt' ? -15 : 0}
                        max={timing ? 1600 : key === 'tilt' ? 15 : 1.2}
                        step={timing ? 40 : key === 'tilt' ? 1 : 0.05}
                        value={g[key]}
                        onChange={(e) => {
                          stopAt(key === 'prepare' ? 4 : key === 'recover' ? 19 : 11)
                          adjust({ ...g, [key]: +e.currentTarget.value })
                        }}
                        onPointerUp={() => {
                          if (temp) void saveGesture(temp).finally(() => adjust(undefined))
                        }}
                        onKeyUp={() => {
                          if (temp) void saveGesture(temp).finally(() => adjust(undefined))
                        }}
                        onPointerCancel={() => adjust(undefined)}
                      />
                      <small>
                        {timing
                          ? (g[key] / 1000).toFixed(2) + '초'
                          : key === 'tilt'
                            ? g[key] + '°'
                            : Math.round(g[key] * 100) + '%'}
                      </small>
                    </label>
                  )
                })}
                <details>
                  <summary>
                    <Icon name="wand" /> 동작 부탁
                  </summary>
                  <form
                    className="direction"
                    onSubmit={async (event) => {
                      event.preventDefault()
                      if (!direct || !request.trim()) return
                      stopAt(0)
                      if (await direct(request)) play(true)
                    }}
                  >
                    <input
                      aria-label="동작 부탁"
                      placeholder="정점을 더 길게"
                      value={request}
                      maxLength={500}
                      onChange={(e) => setRequest(e.currentTarget.value)}
                    />
                    <button className="soft" disabled={!direct || !request.trim()}>
                      AI로 고치기
                    </button>
                  </form>
                </details>
                {model.draft.gesture ? (
                  <button
                    className="remove"
                    onClick={() => {
                      edit(false)
                      stopAt(0)
                      void saveGesture(null)
                    }}
                  >
                    {title} 빼기
                  </button>
                ) : (
                  <button className="primary" onClick={() => saveGesture(g)}>
                    {title} 넣기
                  </button>
                )}
              </>
            )}
          </>
        ) : (
          <>
            <div className="row">
              <h2>{setup ? '관절 놓기' : '걷기'}</h2>
            </div>
            {setup ? (
              <>
                <small>점을 끌어 관절을 옮기세요. 부위를 누르면 따라갈 관절을 고를 수 있습니다.</small>
                <div className="bones">
                  {active.map((j) => (
                    <button key={j} aria-pressed={joint === j} onClick={() => select(j)}>
                      <i style={{ background: colors[j] }} />
                      {names[j]}
                    </button>
                  ))}
                </div>
                <hr />
                {options.filter((o) => o.isolated || o.keys.includes(part)).map(({ root, keys, hand }) => (
                  <button
                    key={root.key + hand}
                    title={keys.map(name).join(', ')}
                    onClick={() => {
                      pick(root.key)
                      link(keys, hand)
                    }}
                  >
                    {model.draft.edits[root.key]?.label || root.shape?.group || root.name} · {hand === 'ElbowL' ? '왼손' : '오른손'}에 붙이기
                  </button>
                ))}
                <b>이 부위가 따라갈 관절</b>
                <select aria-label="부위" value={part} onChange={(e) => pick(e.target.value)}>
                  {model.parts.map((p) => (
                    <option key={p.key} value={p.key}>
                      {name(p.key)}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="따라갈 관절"
                  value={w.links[part]}
                  onChange={(e) => link([part], e.target.value as Joint)}
                >
                  {joints.map((j) => (
                    <option key={j} value={j}>
                      {names[j]}
                    </option>
                  ))}
                </select>
                {shifted === JSON.stringify(w.links) && (
                  <small role="status">손끝 위치가 바뀌어 저장한 동작의 팔 자세가 달라졌어요. 되돌리면 원래 자세로 돌아가요.</small>
                )}
                {!model.draft.walk && (
                  <button
                    className="primary"
                    disabled={!ready}
                    onClick={() => setChecking(true)}
                  >
                    {checking ? '관절 확인 중…' : '걷기 만들기'}
                  </button>
                )}
              </>
            ) : (
              <>
                <small>걷기는 자동이에요. 직접 잡으려면 ＋ 새 동작</small>
                {pairedItem && (
                  <button
                    className="carryRow"
                    onClick={() => {
                      switchMotion(custom(paired) ? paired.name : title)
                      setPanel('item')
                      stopAt(itemFrame)
                    }}
                  >
                    물건 · 대기와 걷기에 들기 ›
                  </button>
                )}
                {walkControls
                  .filter(
                    ([k]) => (k !== 'flare' || links.includes('Hem')) && (k !== 'swing' || !w.quadruped)
                  )
                  .map(([k, label, min, max]) => (
                    <label key={k} className="knob">
                      {k === 'flare' ? '고정 벌림' : label}
                      <input
                        type="range"
                        autoFocus={focusSway && k === 'sway'}
                        aria-label={label}
                        min={min}
                        max={max}
                        step={k === 'rate' ? 0.1 : 0.01}
                        value={w[k]}
                        onChange={(e) => {
                          change({ ...w, [k]: +e.target.value })
                          showIssue(undefined)
                        }}
                        onPointerUp={(e) => commit({ ...w, [k]: +e.currentTarget.value })}
                        onKeyUp={(e) => commit({ ...w, [k]: +e.currentTarget.value })}
                        onPointerCancel={() => change(undefined)}
                      />
                      <small>
                        {k === 'stride'
                          ? stepSize(w).toFixed(2) + ' m'
                          : k === 'rate'
                            ? w.quadruped
                              ? (2 / w.rate).toFixed(2) + '초/바퀴'
                              : w.rate.toFixed(1) + ' 보/초'
                            : Math.round(w[k] * 100) + '%'}
                      </small>
                    </label>
                  ))}
                <small>{links.includes('Tail') ? '머리와 꼬리가' : '머리가'} 몸을 따라옵니다.</small>
                <hr />
                {hasCoat && <small>밑단 위로 다리나 장화가 튀어나오는지 확인해요.</small>}
                {issues.length ? (
                  <button
                    className="warning"
                    onClick={() => {
                      const next = issues[(issues.indexOf(issue!) + 1) % issues.length]
                      play(false)
                      seek(next.frame)
                      showIssue(next)
                      ready?.view.rotate(Math.atan2(next.at.x, next.at.z))
                    }}
                  >
                    {issue
                      ? issue.frame + 1 + '컷 · ' + issue.text + ' ›'
                      : '확인할 컷 ' + warnings.length + '개 ›'}
                  </button>
                ) : (
                  <b>
                    {!ready
                      ? '검사하는 중…'
                      : hasCoat
                        ? '24컷 검사 · 걸린 곳 없음'
                        : '24컷 발 닿음 검사 · 걸린 곳 없음'}
                  </b>
                )}
                {coatButton}
                <button className="remove" onClick={() => save(null)}>
                  {clips.length
                    ? '걷기와 모든 동작 빼기'
                    : model.draft.gesture
                      ? '걷기와 ' + title + ' 빼기'
                      : '걷기 빼기'}
                </button>
              </>
            )}
          </>
        )}
      </aside>
      <section>
        <canvas ref={canvas} aria-label="걷기 무대" />
        {showAdjustment && !g && !creating && (
          <div role="status" className="shoulderNotice">
            {adjustment.reason ? (
              <>팔을 들 때 {side} 어깨가 벌어져요. {adjustment.reason}. 어깨 점을 끌어 맞춰 보세요.</>
            ) : (
              <>
                팔을 들 때 벌어져 {side} 어깨를 몸 쪽으로 옮겼어요
                <button className="soft" onClick={restoreShoulders}>원래 자리로</button>
              </>
            )}
          </div>
        )}
        {!setup && (
          <div className="crumb">
            {hop ? '통째로 뛰기' : (clip?.name ?? (g ? title : '걷기'))}
          </div>
        )}
        {creating === 'new' && ready && (
          <Gallery
            sideGame={sideGame}
            ready={ready}
            w={initial}
            item={pairedItem}
            face={model.draft.face}
            loaded={loaded}
            clips={clips}
            choose={async (rows) => {
              const all = [...clips]
              const notes: string[] = []
              for (const { clip: c, note } of rows) {
                let name = c.name
                for (
                  let i = 2;
                  all.some((v) => v.name.toLowerCase() === name.toLowerCase()) ||
                  (pairedItem?.pair && conflictsWithPair(name, pairTitle(pairedItem)));
                  i++
                )
                  name = c.name + ' ' + i
                all.push({ ...c, name, origin: newClip(name, all).origin })
                if (note) notes.push(rows.length > 1 ? name + ': ' + note : note)
              }
              if (!(await saveClips(all))) return
              start(undefined)
              switchMotion(all[clips.length].name, all)
              notify(notes.join(' / '))
              play(true)
            }}
          />
        )}
        {ready && poseProps && panel === 'pose' && !playing && !sample && (
          <PosePins {...poseProps} {...selection} view={ready.view} ends={ready.stage.ends} />
        )}
        {ready && item && panel === 'item' && !playing && (
          <Grip
            stage={ready.stage}
            view={ready.view}
            item={item}
            change={changeItem}
            rotate={rotate}
            unit={w.rest.Body[1]}
            frame={frame}
          />
        )}
        {ready && error && (
          <small className="speed" role="alert">
            {error}
          </small>
        )}
        {!ready && <div className="loading">{error || '모델을 여는 중…'}</div>}
        {setup && (
          <svg className="skeleton">
            {active.map((j) => {
              const p = parent[j]
              const a = p && coords[p],
                b = coords[j]
              return (
                a &&
                b && <line key={j} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke="white" strokeWidth="3" />
              )
            })}
          </svg>
        )}
        {setup &&
          active.map(
            (j) =>
              coords[j] && (
                <button
                  key={j}
                  aria-label={names[j] + ' 옮기기'}
                  className="joint"
                  aria-pressed={joint === j}
                  style={{ left: coords[j]![0], top: coords[j]![1], background: colors[j] }}
                  onPointerDown={(e) => {
                    select(j)
                    e.currentTarget.setPointerCapture(e.pointerId)
                    drag.current = {
                      x: e.clientX,
                      y: e.clientY,
                      start: new Vector3(...w.rest[j]).project(ready!.view.camera)
                    }
                  }}
                  onPointerMove={(e) => {
                    const d = drag.current
                    if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return
                    const p = d.start.clone()
                    p.x += (2 * (e.clientX - d.x)) / canvas.current!.clientWidth
                    p.y -= (2 * (e.clientY - d.y)) / canvas.current!.clientHeight
                    p.unproject(ready!.view.camera)
                    p.y = MathUtils.clamp(p.y, 0.01, ready!.view.span * 2)
                    change({ ...w, rest: { ...w.rest, [j]: p.toArray() } })
                  }}
                  onPointerUp={() => {
                    drag.current = undefined
                    commit(w)
                  }}
                  onPointerCancel={() => {
                    drag.current = undefined
                    change(undefined)
                  }}
                >
                  {joint === j && <span>{names[j]}</span>}
                </button>
              )
          )}
        {issue && (!clip || panel === 'pose') && !temp && !sample && issue.frame === frame && spot && (
          <div className="spot" style={{ left: spot[0], top: spot[1] }}>
            <span>
              {issue.frame + 1}컷　{issue.key && name(issue.key)} {issue.text}
            </span>
          </div>
        )}
        {!setup && !g && (
          <small className="speed">
            눈금 한 칸 {stepSize(w).toFixed(2)} m　·　{(stepSize(w) * w.rate).toFixed(2)} m/s
          </small>
        )}
      </section>
      {!setup && creating !== 'new' && (
        <div className={'timeline' + (clip && expanded ? ' expanded' : '')}>
          <div className="row">
            <button className="icon" aria-label="이전 컷" title="이전 컷 (←)" onClick={() => step(-1)}>
              <Icon name="cut_prev" />
            </button>
            <button
              className="icon soft"
              aria-label={playing ? '멈춤' : '재생'}
              title="재생 · 멈춤 (Space)"
              onClick={togglePlayback}
            >
              <Icon name={playing ? 'stop' : 'play'} />
            </button>
            <button className="icon" aria-label="다음 컷" title="다음 컷 (→)" onClick={() => step(1)}>
              <Icon name="cut_next" />
            </button>
            <b>{frame + 1} / 24컷</b>
            {durations ? (
              <small>
                {clip?.strike !== undefined && `재생·보내기 ${durations.filter(Boolean).length}컷 · `}
                {(durations.reduce((a, b) => a + b) / 1000).toFixed(2)}초{!clip && '　·　한 번'}
              </small>
            ) : (
              <small>
                {w.hop ? '한 번 뛰기' : w.quadruped ? '한 바퀴' : '두 걸음'} {(2 / w.rate).toFixed(2)}
                초　·　반복
              </small>
            )}
            {clip && (
              <button
                className="cycle"
                aria-pressed={!!clip.loop}
                title="한 번 재생 / 반복 재생"
                onClick={() => {
                  const { loop, ...rest } = clip
                  applyGesture(loop ? rest : { ...clip, loop: true }, true)
                }}
              >
                {clip.loop ? '반복 ↻' : '한 번 ↻'}
              </button>
            )}
            {clip?.strike !== undefined ? (
              <>
                <div className="pace" role="group" aria-label="공격 빠르기">
                  {(original ? [undefined, ...paces] : paces).map((pace) => (
                    <button
                      key={pace ?? 'original'}
                      aria-pressed={pace === clip.pace}
                      title="자세는 그대로 두고 재생과 보내기의 박자만 바꿔요"
                      onClick={() => {
                        if (pace === clip.pace) return
                        const { pace: previous, originalTiming, ...base } = clip
                        stopAt(0)
                        if (!pace) return applyGesture(base, true)
                        applyGesture({ ...base, pace, ...((!previous || originalTiming) && { originalTiming: true }) }, true)
                      }}
                    >
                      {pace ? attackPaces[pace] : '원래'}
                    </button>
                  ))}
                </div>
                {reach !== undefined && (
                  <button
                    className="reachHint"
                    title="손이나 손에 든 물건이 가장 앞으로 나온 컷에 타격을 맞춰요"
                    onClick={() => {
                      stopAt(reach)
                      applyGesture({ ...clip, strike: reach }, true)
                    }}
                  >
                    가장 뻗은 {reach + 1}컷에 맞추기
                  </button>
                )}
              </>
            ) : g && (
              <small className="dragNote">
                {clip && expanded ? '◆ 전체 자세　◇ 일부 부위' : '구간 양끝을 끌어 때를 맞춰요'}
              </small>
            )}
          </div>
          {g && (
            <>
              {poseProps && (
                <>
                  {expanded && <span style={{ gridArea: '2 / 1' }} />}
                  <div className="poseName">
                    <button
                      aria-label="부위별 자세"
                      aria-expanded={expanded}
                      title="부위별 자세 펼치기 / 접기"
                      onClick={() => {
                        expand(!expanded)
                        chooseRow()
                      }}
                    >
                      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                        <path d={expanded ? 'M3 6l5 5 5-5' : 'M6 3l5 5-5 5'} fill="none" stroke="currentColor" strokeWidth="2" />
                      </svg>
                    </button>
                    <button
                      className="trackName"
                      aria-pressed={panel === 'pose' && !row}
                      onClick={() => chooseRow()}
                    >
                      자세
                    </button>
                  </div>
                  <KeyTrack {...poseProps} w={w} expanded={expanded} select={chooseRow} />
                </>
              )}
              <button className="trackName" aria-pressed={panel === 'item'} onClick={() => openPanel('item')}>
                물건
              </button>
              {item ? (
                <RangeBar
                  refresh={item.release - item.start >= 6 ? refresh : undefined}
                  label={item.source?.name ?? '편지 봉투'}
                  start={item.start}
                  last={item.release}
                  tail={item.tail}
                  change={(from, release, tail, finish) => {
                    // Letting go of the default pair here would swap which set the game calls 대기 and 걷기.
                    const start = item.carry && item.pair ? 0 : from
                    changeItem(
                      { ...item, start, release, tail, ...(start && item.carry && { carry: false }) },
                      finish
                    )
                  }}
                />
              ) : (
                <div className="track">
                  <button className="add" onClick={() => openPanel('item')}>
                    ＋ 물건 고르기
                  </button>
                </div>
              )}
              <button
                className="trackName f"
                aria-pressed={panel === 'face'}
                onClick={() => openPanel('face')}
              >
                표정
              </button>
              {model.draft.faceLost ? (
                <div className="track f">
                  <button className="add" onClick={() => openPanel('face')}>
                    눈과 입 다시 짚기
                  </button>
                </div>
              ) : expression ? (
                <RangeBar
                  label={description(expression)}
                  start={expression.start}
                  last={expression.last}
                  change={(start, last, _, finish) => {
                    stopAt(start !== expression.start ? start : last)
                    applyGesture({ ...g, expression: { ...expression, start, last } }, finish)
                  }}
                />
              ) : (
                <div className="track f">
                  <button className="add" onClick={() => openPanel('face')}>
                    ＋ 표정 고르기
                  </button>
                </div>
              )}
            </>
          )}
          {!clip && (
            <div className="strip" ref={strip}>
              {Array.from({ length: 8 }, (_, i) => (
                <button key={i} aria-label={3 * i + 1 + '컷'} onClick={() => stopAt(3 * i)}>
                  <canvas width="184" height="184" />
                  {g
                    ? (i === 0 || i === 3 || i === 6) && <b>{phases[i / 3][1]}</b>
                    : w.hop
                      ? i % 4 === 0 && <b>{i ? '꼭대기' : '바닥'}</b>
                      : w.quadruped
                        ? i % 2 === 0 && <b>{paws[i / 2].name} 디딤</b>
                        : i % 4 === 0 && <b>{i ? '오른발' : '왼발'} 디딤</b>}
                </button>
              ))}
              <i style={{ left: ((frame + 0.5) * 100) / frames + '%' }} />
            </div>
          )}
          <div className="ticks">
            {clip && <i style={{ left: ((frame + 0.5) * 100) / frames + '%' }} />}
            {Array.from({ length: frames }, (_, i) => (
              <button
                key={i}
                data-skipped={durations?.[i] === 0 || undefined}
                title={tickTitle(i)}
                className={warnings.includes(i) ? 'bad' : jumps.includes(i) ? 'air' : ''}
                aria-pressed={i === frame}
                onClick={() => stopAt(i)}
              >
                {i + 1}
              </button>
            ))}
          </div>
          {clip?.handHolds && !w.quadruped && <HoldTracks c={clip} change={applyGesture} select={(hand, n) => {
            chooseRow(expanded ? hand : undefined)
            update({ ...controls, id: hand })
            stopAt(n)
          }} />}
          {clip && (
            <div className="insert">
              <button
                disabled={rowKeys(clip, row).some((k) => k.frame === frame)}
                onClick={() => applyGesture(putPose(clip, row, editable(w, clip, frame, undefined, ready?.stage.ends)), true)}
              >
                ＋ {row ? label(w, row) : '이 컷에'} 자세 넣기
              </button>
              {warnings.length > 0 && (
                <button
                  className="warning"
                  onClick={() => {
                    const next = issues[(issues.indexOf(issue!) + 1) % issues.length]
                    stopAt(next.frame)
                    showIssue(next)
                  }}
                >
                  {issue ? issue.frame + 1 + '컷 · ' + issue.text : '확인할 컷 ' + warnings.length + '개'} ›
                </button>
              )}
              {coatButton}
              <small>
                {jumps.length ? jumpRanges(jumps) + '컷 · 뛰는 중' : '◆ 정한 자세 · 좌우로 끌어 때를 바꿔요'}
              </small>
            </div>
          )}
        </div>
      )}
      <dialog className="coatDialog" ref={coatDialog} onClose={() => setAmount(undefined)}>
        <b>옷자락 벌림 · {activeMotion} · {frame + 1}컷</b>
        <div className="coatShots">
          <div>보정 전<canvas width="620" height="620" /></div>
          <div>보정 후<canvas width="620" height="620" /></div>
        </div>
        <label>발 따라 벌리기
          <input type="range" min="0" max="100" value={Math.round((amount ?? 0) * 100)}
            onChange={e => setAmount(+e.target.value / 100)} />
          {Math.round((amount ?? 0) * 100)}%
        </label>
        <div>
          <small>{!clip && links.includes('Hem') && w.flare ? '0%로 내리면 걷기의 고정 벌림만 남아요.' : '0%로 내리면 보정이 꺼져요.'}</small>
          <button onClick={() => coatDialog.current?.close()}>취소</button>
          <button className="primary" disabled={amount === savedAmount} onClick={() => {
            const next = { ...(clip ?? w), hemFollow: amount }
            if (!amount) delete next.hemFollow
            coatDialog.current?.close()
            if ('keys' in next) applyGesture(next, true)
            else commit(next)
          }}>이 동작에 적용</button>
        </div>
      </dialog>
      <Status view={ready?.view}>
        <b>드래그</b> {setup ? '관절 이동' : '시점 회전'} <b>휠</b> 확대
        {!setup && !creating && (
          <>
            <b>Space</b> 재생 · 멈춤 <b>← →</b> 컷 이동
          </>
        )}
      </Status>
    </main>
  )
}
