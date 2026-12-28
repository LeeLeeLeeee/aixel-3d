import { Coordinates } from './Coordinates'
import { Gallery } from './Gallery'
import { GamePreview } from './GamePreview'
import type { Game } from '../shared/pictures'
import { useMemo, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { APP_NAME } from '../shared/name'
import { type Command, type Change, type LibraryView, type Model, type Run } from '../shared/studio'
import { Ask, clearDraft, Elapsed } from './Ask'
import { PartName } from './PartName'
import { family, type Pose } from '../shared/shapes'
import type { Inspection } from './inspect'
import { together } from './selection'
import { applyPose, createView, type CameraState, type Mode, type PartFlags } from './view'
import { ToolIcon as Icon } from './common/ToolIcon'
import { dragging, Status, Tool, ViewTools } from './Desk'
import './common/theme.css'
import './style.css'
import { FloorEditor } from './Floor'
import { Send } from './Send'
import { Motion } from './Motion'
import { allowsProp, suggest, suggestHop } from '../shared/walk'

declare global {
  interface Window {
    studio: Run
  }
}
document.title = APP_NAME

const logo = new URL('./icon.png', import.meta.url).href

function Brand() {
  return (
    <strong className="brand">
      <img src={logo} alt="" width={22} height={22} />
      {APP_NAME}
    </strong>
  )
}

const newModelDraft = (path: string) => 'new-model:' + path

function App() {
  const [library, setLibrary] = useState<LibraryView>()
  const [creating, newModel] = useState(false)
  const [floor, showFloor] = useState(false)
  const [model, setModel] = useState<Model>()
  const [pending, setPending] = useState<Command['op']>()
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const [fresh, setFresh] = useState(false)
  const [retry, setRetry] = useState(false)
  const [job, setJob] = useState<{ id?: number; label: string; started: number }>()
  const [notice, setNotice] = useState<{ id?: number; label: string }>()
  const waiting = !!model && job?.id === model.id

  async function ask(cmd: Extract<Command, { op: 'revise' | 'direct' | 'make' }>) {
    if (job) return false
    const id = cmd.op === 'make' ? undefined : cmd.id
    const what =
      cmd.op === 'make'
        ? '모델 만드는 중'
        : model?.name + (cmd.op === 'direct' ? ' 동작 고치는 중' : ' 부위 고치는 중')
    setJob({ id, started: Date.now(), label: what + ' · ' + cmd.request })
    setNotice(undefined)
    setError('')
    try {
      const result = await window.studio(cmd)
      if (result.error) {
        setError(result.error)
        return false
      }
      if (!result.model && !result.draft) return false
      if (cmd.op === 'make' && library) {
        // The request is done. Left in the box, it would be sent again by mistake.
        clearDraft(newModelDraft(library.path))
        newModel(false)
      }
      if (result.library) setLibrary(result.library)
      if (id)
        setModel((current) =>
          current?.id === id ? (result.model ?? { ...current, draft: result.draft! }) : current
        )
      const label =
        cmd.op === 'make'
          ? ' 만들었어요'
          : cmd.op === 'revise'
            ? ' 고친 모습을 비교해 보세요'
            : ' 동작을 고쳤어요'
      setNotice({ id: result.model?.id ?? id, label: (result.model?.name ?? model?.name) + label })
      return true
    } catch {
      setError('AI 요청을 마치지 못했습니다. 다시 시도해 주세요.')
      return false
    } finally {
      setJob(undefined)
    }
  }

  // Blur starts a field edit between pointerdown and click. Keep the target
  // interactive, but let the edit finish before running the next command.
  const writing = useRef<Promise<boolean> | null>(null)
  const blocking = !!pending && pending !== 'edit' && pending !== 'editMany'
  function run(cmd: Command): Promise<boolean> {
    if (blocking) return Promise.resolve(false)
    const last = writing.current
    const result = last ? last.then((ok) => ok && execute(cmd)) : execute(cmd)
    if (cmd.op === 'edit' || cmd.op === 'editMany') {
      writing.current = result
      void result.finally(() => {
        if (writing.current === result) writing.current = null
      })
    }
    return result
  }
  async function execute(cmd: Command) {
    if (cmd.op === 'revise' || cmd.op === 'make' || cmd.op === 'direct') return ask(cmd)
    setPending(cmd.op)
    setError('')
    setSaved('')
    setRetry(false)
    try {
      const result = await window.studio(cmd)
      if (result.error) {
        setRetry(cmd.op === 'save')
        setError(result.error)
      }
      if (result.library) setLibrary(result.library)
      if ((cmd.op === 'open' || cmd.op === 'create') && result.library) {
        setNotice(undefined)
        newModel(false)
      }
      if (result.model) {
        setFresh(result.model.id === notice?.id)
        if (result.model.id === notice?.id) setNotice(undefined)
      }
      if (result.model || result.library) setModel(result.model)
      if (result.draft) setModel((current) => current && { ...current, draft: result.draft! })
      if (result.sent) setSaved(result.sent + '판 보냄')
      if (result.sent && model && (cmd.op === 'send' || cmd.op === 'prop'))
        setModel({ ...model, prop: model.prop ?? cmd.op === 'prop' })
      if (result.saved) setSaved(result.saved + ' 저장함')
      return !result.error
    } catch {
      setError('작업을 마치지 못했습니다. 다시 시도해 주세요.')
      return false
    } finally {
      setPending(undefined)
    }
  }

  const libraryActions = (
    <div className="row" inert={!!pending || !!job}>
      <button onClick={() => run({ op: 'open' })}>보관함 열기</button>
      <button className={library ? '' : 'primary'} onClick={() => run({ op: 'create' })}>
        새 보관함 만들기
      </button>
    </div>
  )
  const status = (job || notice) && (
    <div className="job row" role="status">
      <b title={job?.label ?? notice?.label}>{job?.label ?? notice?.label}</b>
      {job ? (
        <>
          <Elapsed started={job.started} />
          {waiting && <button onClick={() => run({ op: 'list' })}>다른 모델 열기</button>}
          <button onClick={() => void window.studio({ op: 'stop' })}>멈추기</button>
        </>
      ) : (
        <>
          {!floor && !model && notice?.id && (
            <button onClick={() => run({ op: 'load', id: notice.id! })}>결과 열기</button>
          )}
          <button onClick={() => setNotice(undefined)}>닫기</button>
        </>
      )}
    </div>
  )
  return (
    <>
      {(floor || model) && status}
      <div className="app" inert={blocking || waiting}>
        {floor ? (
          <FloorEditor
            send={(floor) => run({ op: 'floor', floor })}
            header={(status, undo, redo, locked, publish) => (
              <header>
                <Brand />
                <button
                  className="back"
                  aria-label="보관함"
                  disabled={locked}
                  onClick={() => {
                    showFloor(false)
                    setSaved('')
                    setError('')
                  }}
                >
                  <Icon name="back" />
                  보관함
                </button>
                <strong>잔디와 흙길</strong>
                <div className="end">
                  <small role="status">{status || saved || '자동 저장됨'}</small>
                  <button title="되돌리기" aria-label="되돌리기" disabled={!undo} onClick={undo}>
                    <Icon name="undo" />
                  </button>
                  <button title="다시 하기" aria-label="다시 하기" disabled={!redo} onClick={redo}>
                    <Icon name="redo" />
                  </button>
                  <button className="primary" disabled={locked || !publish} onClick={publish}>
                    게임에 보내기
                  </button>
                </div>
              </header>
            )}
          />
        ) : model ? (
          <Workspace
            aiBusy={!!job}
            fresh={fresh}
            key={model.id}
            model={model}
            run={run}
            pending={waiting ? 'revise' : pending}
            saved={saved}
          />
        ) : (
          <>
            <header>
              <Brand />
              {status}
              {library && <div className="end">{libraryActions}</div>}
            </header>
            <main className="home">
              {!library ? (
                <div className="intro">
                  <Icon name="blocks" size={32} />
                  <h1>모델 보관함</h1>
                  {libraryActions}
                </div>
              ) : (
                <>
                  <div className="row" inert={!!pending}>
                    <div>
                      <h1>내 보관함</h1>
                      <small>{library.path}</small>
                    </div>
                    <button
                      style={{ marginLeft: 'auto' }}
                      onClick={() => {
                        showFloor(true)
                        setSaved('')
                      }}
                    >
                      마당 바닥
                    </button>
                    <button onClick={() => run({ op: 'import' })}>
                      <Icon name="drawer" />
                      GLB 열기 · 재질 편집
                    </button>
                    <button className={creating ? 'soft' : 'primary'} aria-expanded={creating} onClick={() => newModel(!creating)}>
                      {creating ? '새 모델 접기' : <><Icon name="plus" />새 모델</>}
                    </button>
                  </div>
                  {creating && (
                    <Ask
                      key={library.path}
                      draftKey={newModelDraft(library.path)}
                      busy={!!job}
                      submit={(request, smooth, body) => run({ op: 'make', request, smooth, body })}
                    />
                  )}
                  {!library.assets.length && !pending && !creating && (
                    <p className="empty">새 모델을 눌러 만들고 싶은 모습을 적어 보세요.</p>
                  )}
                  {!!library.assets.length && <h2>내 모델 <small>{library.assets.length}</small></h2>}
                  <Gallery
                    library={library}
                    pending={!!pending}
                    busy={job?.id}
                    load={(id) => run({ op: 'load', id })}
                  />
                </>
              )}
            </main>
          </>
        )}
      </div>
      {error && (
        <div role="alert">
          <div>
            <b>{retry ? 'GLB 저장 못 함' : '작업을 마치지 못했어요'}</b>
            <p>{error}</p>
          </div>
          {retry && model && (
            <button className="primary" onClick={() => run({ op: 'save', id: model.id })}>
              다른 곳에 저장
            </button>
          )}
          <button onClick={() => setError('')}>닫기</button>
        </div>
      )}
    </>
  )
}

const colors = ['#ffbd45', '#ef7720', '#e35037', '#09958d', '#155653', '#fff2c3', '#8d77d4']
type EditorProps = {
  aiBusy: boolean
  fresh: boolean
  model: Model
  run: (cmd: Command) => Promise<boolean>
  pending?: string
  saved: string
}

type Selection = { key: string; group: boolean; others?: string[] }
function Workspace(props: EditorProps) {
  const { model } = props
  const proposal = model.proposal
  const [before, setBefore] = useState(false)
  const [flags, setFlags] = useState<PartFlags>({})
  const [selection, select] = useState<Selection>({ key: '', group: false })
  const camera = useRef<CameraState>({ angle: 0.42, elevation: 0.125, zoom: 1 })
  const shown = proposal && !before ? proposal.model : model
  const selected = proposal
    ? {
        key: 'Part_' + proposal.target,
        group: model.parts.some((p) => p.shape?.id === proposal.target && !p.shape.parent)
      }
    : selection
  return (
    <Editor
      key={[shown.draft.build, shown.draft.smooth, !!proposal].join('/')}
      {...props}
      model={shown}
      camera={camera.current}
      flags={proposal ? {} : flags}
      setFlags={setFlags}
      selection={selected}
      select={select}
      proposal={proposal}
      before={before}
      setBefore={setBefore}
    />
  )
}
type PanelProps = EditorProps & {
  camera: CameraState
  flags: PartFlags
  setFlags: (flags: PartFlags) => void
  selection: Selection
  select: (s: Selection) => void
  proposal: Model['proposal']
  before: boolean
  setBefore: (b: boolean) => void
}
function Editor({
  aiBusy,
  fresh,
  model,
  run,
  pending,
  saved,
  camera,
  flags,
  setFlags,
  selection,
  select,
  proposal,
  before,
  setBefore
}: PanelProps) {
  const { id, name, draft, parts, bytes } = model
  const [tab, open] = useState('model')
  const motion = tab === 'joint' || tab === 'motion' || tab === 'sway' || tab === 'face' || tab === 'item'
  const [reason, openReason] = useState(fresh)
  const [report, setReport] = useState<Inspection>()
  const walking = useMemo(() => {
    const candidate = draft.walk ?? suggest(parts, draft.edits, report?.contacts, report?.ends)
    if (candidate) return model.prop && !allowsProp(candidate) ? undefined : candidate
    return model.creation && suggestHop(parts, draft.edits)
  }, [draft, parts, model.prop, model.creation, report])
  // Without the contact report, parts can be suggested for the wrong joint.
  const canMove = !!draft.walk || !model.creation || !!report
  const canProp = model.prop !== false && !!model.creation && (!walking || allowsProp(walking))
  const canSend = !!draft.walk || canProp
  const [sendSlot, setSendSlot] = useState<HTMLSpanElement | null>(null)
  const sending = tab === 'send' && canSend
  const [target, setTarget] = useState<Game>()
  const [sideGame, setSideGame] = useState<boolean>()
  useEffect(() => {
    if (sending) return
    let closed = false
    window.studio({ op: 'games', id, character: true }).then(({ games }) => {
      if (closed) return
      setTarget(games?.find((g) => g.gameId))
      setSideGame((side) => side ?? games?.[0]?.view === 'side')
    })
    return () => {
      closed = true
    }
  }, [id, sending])
  const canvas = useRef<HTMLCanvasElement>(null)
  const game = useRef<HTMLCanvasElement>(null)
  const [collapsed, collapse] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<Awaited<ReturnType<typeof createView>>>()
  const [failure, setFailure] = useState('')
  const { key, group } = selection
  const [mode, setMode] = useState<Mode | null>(null)
  const [asking, setAsking] = useState(false)
  const busy = pending === 'revise'
  const locked = busy || !!proposal
  const groups = useMemo(
    () =>
      parts
        .filter((p) => p.shape?.parent === 0)
        .map((root) => {
          const members = family(
            parts.map((p) => p.shape!),
            root.shape!.id
          )
          const children = parts.filter((p) => members.has(p.shape!.id))
          return { root, children, keys: children.map((p) => p.key) }
        }),
    [parts]
  )
  function rootOf(key: string) {
    return groups.find((g) => g.keys.includes(key))?.root
  }
  const hidden = parts.filter((p) => flags[p.key]?.hidden).length
  const pinnedKeys = parts.filter((p) => flags[p.key]?.locked).map((p) => p.key)
  const pinned = pinnedKeys.length
  const protectedPart = (k: string) => !!(flags[k]?.hidden || flags[k]?.locked)
  const blocked = protectedPart(key)
  const others = parts.some((p) => p.key === key)
    ? (selection.others?.filter((k) => !protectedPart(k) && parts.some((p) => p.key === k)) ?? [])
    : []
  const multiple = others.length > 0
  const root = rootOf(key)
  const choices = groups.find((g) => g.root === root)?.children ?? parts
  const part = parts.find((p) => p.key === key)
  // A revision replaces the selected shape and all of its descendants.
  const subtree =
    part?.shape && (pinned || hidden)
      ? family(
          choices.map((p) => p.shape!),
          part.shape.id
        )
      : null
  const canAsk =
    !locked &&
    !!part &&
    !blocked &&
    !multiple &&
    !choices.some((p) => protectedPart(p.key) && subtree?.has(p.shape!.id))
  const groupName = root?.shape?.group || root?.name
  function choose(key: string, group = false, others?: string[]) {
    if (locked) return
    collapse(false)
    openReason(false)
    setMode(null)
    setAsking(false)
    select({ key, group, others })
  }
  function chooseAll(keys: string[]) {
    choose(keys.at(-1) ?? '', false, keys.slice(0, -1))
  }
  function toggle(keys: string[]) {
    const allowed = keys.filter((k) => !protectedPart(k))
    if (!allowed.length) return
    const initial = group
      ? choices.map((p) => p.key).filter((k) => !protectedPart(k))
      : part && !blocked
        ? [...others, key]
        : []
    const remaining = initial.filter((k) => !allowed.includes(k))
    chooseAll(allowed.every((k) => initial.includes(k)) ? remaining : [...remaining, ...allowed])
  }
  const pick = useRef<(k: string, more: boolean) => void>(() => {})
  pick.current = (k, more) => {
    if (more) return toggle([k])
    const next = rootOf(k)
    if (next?.shape && root !== next) return choose(next.key, true)
    choose(k)
  }
  const [dragged, setDragged] = useState<Pose>()
  const [preview, setPreview] = useState<Change>()
  const value = part && { ...part, ...draft.edits[key], ...preview }
  const rough = useRef<HTMLInputElement>(null)
  const color = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (motion || sending) return
    let closed = false
    const creating = createView(
      bytes,
      !!model.creation,
      canvas.current!,
      game.current!,
      true,
      camera,
      (k, more) => pick.current(k, more)
    )
    creating
      .then((v) => {
        if (!closed) setView(v)
      })
      .catch((e) => setFailure(String(e)))
    return () => {
      closed = true
      setView(undefined)
      void creating.then(
        (v) => v.close(),
        () => {}
      )
    }
  }, [bytes, motion, sending])
  useEffect(() => {
    const edits = { ...draft.edits }
    if (preview) {
      for (const [k, patch] of Object.entries(together(model, key, others, preview)))
        edits[k] = { ...edits[k], ...patch }
    }
    view?.update(
      edits,
      key,
      group ? choices.map((p) => p.key) : part ? [...others, key] : [],
      locked || blocked || group || asking ? null : mode,
      (pose, done) => {
        setDragged(done ? undefined : pose)
        if (done) return edit({ pose })
        if (!multiple) return
        const changes = together(model, key, others, { pose })
        for (const k of others) applyPose(view.objects.get(k)!.mesh, changes[k].pose!)
      },
      flags
    )
  }, [view, draft, selection, preview, mode, locked, asking, pending, flags])
  useEffect(() => {
    if (view && model.creation) setReport(view.inspect(parts.filter((p) => p.shape?.eye).map((p) => p.key)))
  }, [view, draft])
  function show(keys: string[], gameAngle = false) {
    const next = keys[(keys.indexOf(key) + 1) % keys.length]
    choose(next)
    view?.focus(next, gameAngle)
  }
  const priority = (id: string) => {
    const joint = walking?.links[id]
    if (!joint || joint === 'Body' || joint === 'Head') return 2
    return joint === 'Hem' || joint === 'Tail' ? 1 : 0
  }
  const detached = [...(report?.detached ?? [])].sort((a, b) => priority(a) - priority(b))
  const position = detached.indexOf(key) + 1
  const contacts = report?.contacts.get(key) ?? []
  const names = (ids: string[]) =>
    ids.map((k) => draft.edits[k]?.label || parts.find((p) => p.key === k)?.name).join(', ')
  // Dragging back to the starting value fires no change event.
  useEffect(() => setPreview(undefined), [selection])
  function edit(value: Change) {
    const cmd: Command = multiple
      ? { op: 'editMany', id, values: together(model, key, others, value) }
      : { op: 'edit', id, key, value }
    // A slider pressed while a name or number is saving already shows its own preview.
    void run(cmd).finally(() =>
      setPreview((shown) => (shown && Object.keys(shown).some((k) => k in value) ? undefined : shown))
    )
  }
  useEffect(() => {
    const range = rough.current,
      picker = color.current
    if (!picker) return
    if (range) range.onchange = () => edit({ roughness: Number(range.value) })
    picker.onchange = () => edit({ color: picker.value })
    return () => {
      if (range) range.onchange = null
      picker.onchange = null
    }
  })
  const editable = !locked && !blocked && !group && !!part?.shape
  const pose = !group && (value?.pose ?? part?.shape)
  const transforms = [
    ['translate', '이동', 'move', 'w'],
    ['rotate', '회전', 'pivot', 'e'],
    ['scale', '크기', 'size', 'r']
  ] as const
  useEffect(() => {
    list.current
      ?.querySelector('[data-primary=true], [aria-expanded][aria-current=true]')
      ?.scrollIntoView({ block: 'nearest' })
  }, [key, group, collapsed, motion, sending])
  useEffect(() => {
    if (!editable || motion || sending || pending) return
    function shortcut(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || dragging()) return
      if (
        e.target instanceof Element &&
        e.target.closest('input:not([type=range],[type=color]),textarea,select,[contenteditable]')
      )
        return
      const action = transforms.find(([, , , hotkey]) => hotkey === e.code.slice(3).toLowerCase())
      if (!action && e.code !== 'KeyQ') return
      setAsking(false)
      setMode(action?.[0] ?? null)
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [editable, motion, sending, pending])
  const creation = proposal?.model.creation ?? model.creation
  function mark(keys: string[], field: 'hidden' | 'locked', enabled: boolean) {
    const next = { ...flags }
    for (const k of keys) next[k] = { ...next[k], [field]: enabled }
    if (enabled && multiple && keys.some((k) => k === key || others.includes(k)))
      chooseAll([...others, key].filter((k) => !keys.includes(k)))
    setFlags(next)
    setMode(null)
    setAsking(false)
  }
  function switches(name: string, keys: string[]) {
    if (proposal) return
    return (['hidden', 'locked'] as const).map((field) => {
      const active = keys.every((k) => flags[k]?.[field])
      const partial = !active && keys.some((k) => flags[k]?.[field])
      const visibility = field === 'hidden'
      const action = visibility ? (active ? '보이기' : '숨기기') : active ? '잠금 해제' : '잠그기'
      const title = name + ' ' + action
      return (
        <button
          key={field}
          className="partSwitch"
          disabled={locked}
          aria-pressed={partial ? 'mixed' : active}
          aria-label={title}
          title={title + ' · 모델 편집 화면에서만'}
          onClick={() => mark(keys, field, !active)}
        >
          <Icon name={visibility ? (active ? 'eye_off' : 'eye') : active ? 'lock' : 'unlock'} size={16} />
        </button>
      )
    })
  }
  function row(p: Model['parts'][number]) {
    const change = draft.edits[p.key]
    return (
      <div className="partRow" key={p.key}>
        <button
          aria-current={!group && (key === p.key || others.includes(p.key))}
          data-primary={!group && key === p.key}
          disabled={locked}
          onClick={(e) => (e.shiftKey || e.ctrlKey || e.metaKey ? toggle([p.key]) : choose(p.key))}
        >
          <i style={{ background: change?.color ?? p.color }} />
          <span>{change?.label || p.name}</span>
          {detached.includes(p.key) && (
            <small title="떠 있는 부위">
              <Icon name="alert" />
            </small>
          )}
          {report?.blockers.includes(p.key) && (
            <small title="눈 중심 가림">
              <Icon name="eye_off" />
            </small>
          )}
        </button>
        {switches(change?.label || p.name, [p.key])}
      </div>
    )
  }
  const saving = pending === 'save'
  const count = draft.clips?.length ?? 0
  const contents = count ? `걷기와 직접 만든 동작 ${count}개` : '걷기만'
  return (
    <>
      <header inert={busy}>
        <Brand />
        <button className="back" aria-label="보관함" onClick={() => run({ op: 'list' })}>
          보관함
        </button>
        <b className="title">{name}</b>
        {(walking || model.creation) && !proposal ? (
          <nav className="tab">
            <button aria-pressed={!motion && !sending} onClick={() => open('model')}>
              모델
            </button>
            {walking && (
              <button
                aria-pressed={motion}
                disabled={!canMove}
                onClick={() => open('motion')}
              >
                동작
              </button>
            )}
            <button
              aria-pressed={sending}
              disabled={!canSend}
              title={canSend ? '보내기 설정' : '동작에서 걷기를 먼저 만드세요'}
              onClick={() => open('send')}
            >
              게임 보기
            </button>
          </nav>
        ) : (
          <strong className="tab">{proposal ? '전후 비교' : model.creation ? '모델' : '재질'}</strong>
        )}
        <div className="end" inert={!!proposal} hidden={!!proposal}>
          <small role="status">
            <Icon name="check" size={14} />
            {busy
              ? '고치는 중'
              : saving
                ? 'GLB 저장 중'
                : pending
                  ? '저장 중'
                  : motion && !draft.walk
                    ? walking?.hop
                      ? '걷기로 쓰기를 누르면 저장됩니다'
                      : '걷기 만들기를 누르면 저장됩니다'
                    : saved || '자동 저장됨'}
          </small>
          <button
            title="되돌리기"
            aria-label="되돌리기"
            disabled={!draft.undo}
            onClick={() => run({ op: 'undo', id })}
          >
            <Icon name="undo" />
          </button>
          <button
            title="다시 하기"
            aria-label="다시 하기"
            disabled={!draft.redo}
            onClick={() => run({ op: 'redo', id })}
          >
            <Icon name="redo" />
          </button>
          {!motion && !sending && !proposal && (
            <>
              <button popoverTarget="versions" title="판 기록" aria-label="판 기록">
                <Icon name="history" />
              </button>
              <div id="versions" popover="auto" className="versions" inert={busy}>
                <h2>
                  <Icon name="history" />판 기록
                </h2>
                <div className="row">
                  <b>{draft.current ? draft.current + '판' : '작업본'}</b>
                  <button
                    className="soft"
                    disabled={!!draft.current || !view}
                    onClick={() => run({ op: 'version', id })}
                  >
                    {draft.versions + 1}판 남기기
                  </button>
                </div>
                <select
                  aria-label="판 불러오기"
                  value=""
                  disabled={
                    !!pending ||
                    (draft.smooth === null &&
                      !draft.walk &&
                      !draft.versions &&
                      !Object.keys(draft.edits).length &&
                      model.creation?.original !== false)
                  }
                  onChange={(e) => run({ op: 'restore', id, version: Number(e.target.value), locked: pinnedKeys })}
                >
                  <option value="" disabled>
                    작업본으로 불러오기
                  </option>
                  {Array.from({ length: draft.versions }, (_, i) => (
                    <option key={i} value={i + 1}>
                      {i + 1}판
                    </option>
                  ))}
                  <option value="0">{model.creation ? '처음 만든 모습' : '가져온 원본'}</option>
                </select>
              </div>
            </>
          )}
          <button
            aria-label={saving ? '저장 중…' : 'GLB 저장'}
            title={draft.walk ? contents + ' 저장 · 표정과 물건, 건네기와 반기기는 빠져요.' : 'GLB 저장'}
            disabled={(!view && !motion && !sending) || saving || (motion && !draft.walk)}
            onClick={() => run({ op: 'save', id })}
          >
            <Icon name="down" />
            GLB
          </button>
          {sending && <span ref={setSendSlot} />}
        </div>
      </header>
      {/\.glb 저장함$/i.test(saved) && draft.walk && (
        <div className="saveHint">Godot에서 발이 뜨면 가져오기 설정의 애니메이션 최적화를 꺼 보세요.</div>
      )}
      {sending ? (
        <Send
          slot={sendSlot}
          hidden={hidden}
          onSideGame={setSideGame}
          chooseKind={canProp && !!walking}
          onFront={(front) => {
            const walk = draft.walk
            if (walk?.hop) void run({ op: 'walk', id, walk: { ...walk, hop: { ...walk.hop, front } } })
          }}
          onHop={walking?.hop && !draft.walk ? () => open('motion') : undefined}
          onItem={() => open('item')}
          onFace={() => open('face')}
          onSway={() => open('sway')}
          onPart={(key) => {
            choose(key)
            open('model')
          }}
          model={model}
          saved={saved}
          send={(pictures) =>
            'motions' in pictures
              ? run({ op: 'send', id, pictures })
              : run({ op: 'prop', id, picture: pictures })
          }
        />
      ) : motion && walking ? (
        <Motion
          target={target}
          sideGame={!!sideGame}
          focusJoint={tab === 'joint'}
          focusItem={tab === 'item'}
          focusFace={tab === 'face'}
          focusSway={tab === 'sway'}
          key={JSON.stringify(draft.edits)}
          model={model}
          initial={walking}
          contacts={report?.contacts}
          direct={aiBusy ? undefined : (request) => run({ op: 'direct', id, request })}
          saveFace={(face) => run({ op: 'face', id, face })}
          saveClips={(clips) => run({ op: 'clips', id, clips })}
          saveGesture={(gesture) => run({ op: 'gesture', id, gesture })}
          save={(walk) => run({ op: 'walk', id, walk })}
        />
      ) : (
        <main className="editor">
          <nav className="rail" aria-label="모델 도구">
            <Tool
              icon="cursor"
              label="고르기"
              title="부위 고르기 (Q)"
              active={!mode && !asking}
              onClick={() => {
                setMode(null)
                setAsking(false)
              }}
            />
            {!!groups.length &&
              transforms.map(([type, label, icon, hotkey]) => (
                <Tool
                  key={type}
                  icon={icon}
                  label={label}
                  active={mode === type}
                  title={
                    editable ? label + ' (' + hotkey.toUpperCase() + ')' : '묶음 안에서 부위 하나를 고르세요'
                  }
                  onClick={
                    editable
                      ? () => {
                          setAsking(false)
                          setMode(mode === type ? null : type)
                        }
                      : undefined
                  }
                />
              ))}
            {walking && !locked && (
              <>
                <hr />
                {walking.hop ? (
                  <Tool icon="runs" label="통째로 뛰기" onClick={canMove ? () => open('motion') : undefined} />
                ) : (
                  <Tool icon="joint" label="관절" onClick={canMove ? () => open('joint') : undefined} />
                )}
                {draft.walk && !walking.hop && (
                  <>
                    <Tool icon="person" label="표정" onClick={() => open('face')} />
                    <Tool icon="blocks" label="들 물건" onClick={() => open('item')} />
                  </>
                )}
              </>
            )}
            {model.creation && !proposal && (
              <>
                <hr />
                <Tool
                  icon="wand"
                  label="부위 수정"
                  active={asking}
                  title={part ? '선택한 부위 수정 요청' : '고칠 부위를 먼저 고르세요'}
                  onClick={
                    part && canAsk
                      ? () => {
                          setMode(null)
                          setAsking(!asking)
                        }
                      : undefined
                  }
                />
              </>
            )}
          </nav>
          <ViewTools view={view} preview={<GamePreview canvas={game} target={target} view={view} />}>
            <b>자유 보기</b>
            {model.creation && !proposal && (
              <div className="row">
                <select
                  disabled={locked}
                  title="전체 표면"
                  aria-label="전체 표면"
                  value={(draft.smooth ?? parts.some((p) => p.shape?.smooth)) ? 'smooth' : 'flat'}
                  onChange={(e) => run({ op: 'shade', id, smooth: e.target.value === 'smooth' })}
                >
                  <option value="smooth">매끈하게</option>
                  <option value="flat">각지게</option>
                </select>
              </div>
            )}
          </ViewTools>
          <section>
            <canvas ref={canvas} aria-label="자유 보기" />
            <div className="crumb">
              {root?.shape && groupName}
              {!group && value && root?.shape && '　/　'}
              {!group && value && (value.label || value.name)}
            </div>
            {!view && <div className="loading">{failure || '모델을 여는 중…'}</div>}
            <small className="stats">
              직교 투영　·　삼각형 {model.triangles.toLocaleString()}개
              {model.clips.length > 0 && '　·　동작 ' + model.clips.length + '개'}
            </small>
          </section>
          <aside className="inspector">
            <h2>
              부위 <small>{parts.length}</small>
              {!proposal && hidden > 0 && (
                <button className="resetParts push" onClick={() => mark(Object.keys(flags), 'hidden', false)}>
                  모두 보이기 · {hidden}
                </button>
              )}
              {!proposal && pinned > 0 && (
                <button className="resetParts push" onClick={() => mark(Object.keys(flags), 'locked', false)}>
                  잠금 풀기 · {pinned}
                </button>
              )}
            </h2>
            <div className="parts" ref={list}>
              {!groups.length && parts.map(row)}
              {groups.map(({ root: p, keys, children }) => {
                const expanded = (root === p && !collapsed) || others.some((k) => keys.includes(k))
                const issues = detached.filter((k) => keys.includes(k)).length
                return (
                  <div key={p.key}>
                    <div className="partRow">
                      <button
                        aria-expanded={expanded}
                        aria-current={root === p && group}
                        disabled={locked}
                        onClick={(e) => {
                          if (e.shiftKey || e.ctrlKey || e.metaKey) return toggle(keys)
                          choose(p.key, true)
                          collapse(expanded && group)
                        }}
                      >
                        <Icon name={expanded ? 'fold_open' : 'fold_shut'} size={14} />
                        <Icon name="blocks" size={16} />
                        <span>{p.shape?.group || p.name}</span>
                        {issues > 0 && (
                          <small title="떠 있는 부위">
                            <Icon name="alert" size={14} />
                            {issues}
                          </small>
                        )}
                      </button>
                      {switches(p.shape?.group || p.name, keys)}
                    </div>
                    {expanded && <div className="children">{children.map(row)}</div>}
                  </div>
                )
              })}
            </div>
            {value && (
              <div className="properties">
                <div className="row">
                  <b>{multiple ? others.length + 1 + '개 선택' : group ? '묶음' : '이름'}</b>
                  {value &&
                    (locked || blocked || group || multiple ? (
                      <input
                        aria-label="선택"
                        readOnly
                        value={group ? groupName : (multiple ? '기준 · ' : '') + (value.label || value.name)}
                      />
                    ) : (
                      <PartName
                        key={key + ':' + value.label}
                        name={value.label || value.name}
                        rename={(label) => edit({ label })}
                      />
                    ))}
                </div>
                {pose && (
                  <Coordinates
                    key={key}
                    pose={dragged ?? pose}
                    disabled={!editable}
                    preview={(pose) => setPreview(pose && { pose })}
                    save={(pose) => edit({ pose })}
                  />
                )}
                {part && !group && (
                  <small title={names(contacts)}>
                    겹치거나 닿음 ·{' '}
                    {contacts.length
                      ? names(contacts.slice(0, 2)) +
                        (contacts.length > 2 ? ' 외 ' + (contacts.length - 2) + '개' : '')
                      : '없음'}
                  </small>
                )}
              </div>
            )}
            {!locked && !blocked && !group && value && part && !asking && (
              <div className="material">
                <h2>
                  재질 <i style={{ background: value.color }} />
                  {value.color.toUpperCase()}
                  <small className="push">원본</small>
                  <i style={{ background: part.color }} />
                </h2>
                <div className="palette">
                  {colors.map((c) => (
                    <button
                      key={c}
                      aria-label={c}
                      aria-pressed={c === value.color}
                      style={{ background: c }}
                      onClick={() => edit({ color: c })}
                    >
                      {c === value.color && <Icon name="check" />}
                    </button>
                  ))}
                  <label title="다른 색">
                    <Icon name="plus" />
                    <input
                      type="color"
                      aria-label="다른 색"
                      ref={color}
                      value={value.color}
                      onInput={(e) => setPreview({ color: e.currentTarget.value })}
                      readOnly
                    />
                  </label>
                </div>
                {value.unlit ? (
                  <small>빛을 받지 않는 재질입니다.</small>
                ) : (
                  <div className="slider">
                    거칠기
                    <input
                      type="range"
                      ref={rough}
                      aria-label="거칠기"
                      min="0"
                      max="1"
                      step=".01"
                      value={value.roughness}
                      onInput={(e) => setPreview({ roughness: Number(e.currentTarget.value) })}
                      readOnly
                    />
                    <span>{value.roughness.toFixed(2)}</span>
                  </div>
                )}
              </div>
            )}
            {creation && (
              <div className="request">
                <div className="row">
                  {!proposal && (
                    <button
                      disabled={!value || !canAsk}
                      aria-expanded={asking}
                      onClick={() => {
                        setMode(null)
                        setAsking(!asking)
                      }}
                    >
                      <Icon name={asking ? 'fold_open' : 'fold_shut'} size={14} />
                      <Icon name="wand" />
                      부위 수정
                    </button>
                  )}
                  <button className="push" aria-expanded={reason} onClick={() => openReason(!reason)}>
                    요청 기록 <Icon name="history" size={16} />
                  </button>
                </div>
                {asking && canAsk && value && !proposal && (
                  <Ask
                    key={key}
                    part={(group ? groupName : value.label) || value.name}
                    busy={aiBusy}
                    submit={(request) => run({ op: 'revise', id, key, request })}
                  />
                )}
                {reason && (
                  <div className="reason">
                    <b>{creation.request}</b>
                    {creation.explanation && <p>{creation.explanation}</p>}
                  </div>
                )}
              </div>
            )}
          </aside>
          <footer className="modelFoot">
            {proposal ? (
              <>
                <div className="row">
                  <button className={before ? 'soft' : ''} onClick={() => setBefore(true)}>
                    고치기 전
                  </button>
                  <button className={!before ? 'soft' : ''} onClick={() => setBefore(false)}>
                    고친 뒤
                  </button>
                </div>
                <b>다른 부위 {proposal.untouched}개 그대로</b>
                {proposal.model.draft.faceLost && (
                  <small role="alert">적용하면 표정에 쓸 눈과 입을 다시 짚어야 해요.</small>
                )}
                <div className="row">
                  {(['discard', 'apply'] as const).map((op) => (
                    <button
                      key={op}
                      className={op === 'apply' ? 'primary' : ''}
                      disabled={!view}
                      onClick={async () => {
                        if (await run({ op, id })) setBefore(false)
                      }}
                    >
                      {op === 'apply' ? '적용' : '버리기'}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                {walking && (
                  <button disabled={!canMove} onClick={() => open('motion')}>
                    <Icon name="chev_r" />
                    동작
                  </button>
                )}
                {draft.walk && (
                  <button onClick={() => open('motion')}>
                    <Icon name="play" />
                    {draft.walk.hop ? '통째로 뛰기' : '걷기'}
                  </button>
                )}
                {report && (
                  <div className="checks">
                    <button
                      disabled={!detached.length || locked}
                      title={names(detached)}
                      onClick={() => show(detached)}
                    >
                      <Icon name="alert" size={16} />떠 있는 부위{' '}
                      {position ? `${position}/${detached.length}` : `${detached.length}개`}
                    </button>
                    {!!report.blockers.length && (
                      <button
                        disabled={locked}
                        onClick={() => show([...new Set(report.blockers)], true)}
                        title={names([...new Set(report.blockers)])}
                      >
                        눈 중심 가림 {report.blockers.length}개
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </footer>
          <Status view={view}>
            <b>드래그</b> 시점 회전 <b>휠</b> 확대
            {editable && (
              <>
                <b>W E R</b> 이동 · 회전 · 크기
              </>
            )}
            {!locked && (
              <>
                <b>Shift + 클릭</b> 여러 부위 선택
              </>
            )}
            {group && <span>묶음 안에서 한 번 더 눌러 부위 고르기</span>}
            {!group && blocked && <span>{flags[key].hidden ? '숨긴 부위' : '잠긴 부위'}</span>}
          </Status>
        </main>
      )}
    </>
  )
}

createRoot(document.getElementById('app')!).render(<App />)
