import { GamePreview } from './GamePreview'
import type { Game } from '../shared/pictures'
import { useMemo, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { APP_NAME } from '../shared/name'
import { type Command, type Change, type LibraryView, type Model, type Run } from '../shared/studio'
import { Ask, Elapsed } from './Ask'
import { PartName } from './PartName'
import { family } from '../shared/shapes'
import type { Inspection } from './inspect'
import { createView, type CameraState, type Mode } from './view'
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

function Brand() {
  return (
    <strong className="brand">
      <svg width="32" height="32" viewBox="0 0 32 32">
        <path fill="#51af94" d="M1 9 14 2 27 9 14 16Z" />
        <path fill="#116959" d="M1 9 14 16V30L1 23Z" />
        <path fill="#218872" d="M14 16 27 9V23L14 30Z" />
        <circle cx="23" cy="6" r="5" fill="#ffbd45" />
      </svg>
      {APP_NAME}
    </strong>
  )
}

const icons = {
  back: 'M15 5l-7 7 7 7',
  undo: 'M9 5l-6 6 6 6M3 11h9q9 0 9 8',
  redo: 'M15 5l6 6-6 6m6-6h-9q-9 0-9 8',
  camera: 'M2 7h5l2-3h6l2 3h5v13H2ZM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  frame: 'M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6',
  save: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  box: 'M3 7l9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5m-9 5v10',
  check: 'M5 12l4 4 10-11',
  plus: 'M5 12h14M12 5v14',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l4 2'
}
function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d={icons[name]}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function App() {
  const [library, setLibrary] = useState<LibraryView>()
  const [floor, showFloor] = useState(false)
  const [model, setModel] = useState<Model>()
  const [pending, setPending] = useState<Command['op']>()
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const [fresh, setFresh] = useState(false)
  const [retry, setRetry] = useState(false)
  const [job, setJob] = useState<{ id?: number; label: string }>()
  const [notice, setNotice] = useState<{ id?: number; label: string }>()
  const waiting = !!model && job?.id === model.id

  async function ask(cmd: Extract<Command, { op: 'revise' | 'direct' | 'make' }>) {
    if (job) return false
    const id = cmd.op === 'make' ? undefined : cmd.id
    const what =
      cmd.op === 'make' ? '모델 만드는 중' : model?.name + (cmd.op === 'direct' ? ' 동작 고치는 중' : ' 부위 고치는 중')
    setJob({ id, label: what + ' · ' + cmd.request })
    setNotice(undefined)
    try {
      const result = await window.studio(cmd)
      if (result.error) {
        setError(result.error)
        return false
      }
      if (!result.model && !result.draft) return false
      if (result.library) setLibrary(result.library)
      if (id)
        setModel((current) => (current?.id === id ? (result.model ?? { ...current, draft: result.draft! }) : current))
      const label =
        cmd.op === 'make' ? ' 만들었어요' : cmd.op === 'revise' ? ' 고친 모습을 비교해 보세요' : ' 동작을 고쳤어요'
      setNotice({ id: result.model?.id ?? id, label: (result.model?.name ?? model?.name) + label })
      return true
    } catch {
      setError('AI 요청을 마치지 못했습니다. 다시 시도해 주세요.')
      return false
    } finally {
      setJob(undefined)
    }
  }

  async function run(cmd: Command) {
    if (pending) return false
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
      if ((cmd.op === 'open' || cmd.op === 'create') && result.library) setNotice(undefined)
      if (result.model) {
        setFresh(result.model.id === notice?.id)
        if (result.model.id === notice?.id) setNotice(undefined)
      }
      if (result.model || result.library) setModel(result.model)
      if (result.draft && model) setModel({ ...model, draft: result.draft })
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

  return (
    <>
      {(job || notice) && (
        <div className="job row" role="status">
          <b title={job?.label}>{job?.label ?? notice?.label}</b>
          {job ? (
            <>
              <Elapsed />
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
      )}
      <div className="app" inert={!!pending || waiting}>
        {floor ? (
          <FloorEditor
            send={(floor) => run({ op: 'floor', floor })}
            header={(status, undo, redo, locked) => (
              <header>
                <Brand />
                <button
                  className="back"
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
                  <button aria-label="되돌리기" disabled={!undo} onClick={undo}>
                    <Icon name="undo" />
                  </button>
                  <button aria-label="다시 하기" disabled={!redo} onClick={redo}>
                    <Icon name="redo" />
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
            <header inert={!!pending || !!job}>
              <Brand />
              <div className="end">
                <button onClick={() => run({ op: 'open' })}>보관함 열기</button>
                <button className={library ? '' : 'primary'} onClick={() => run({ op: 'create' })}>
                  새 보관함 만들기
                </button>
              </div>
            </header>
            <main className="home">
              {!library ? (
                <div className="intro">
                  <div className="emblem">
                    <Icon name="box" />
                  </div>
                  <h1>
                    한 줄로 3D 모델을 만들고
                    <br />
                    돌려 보며 고쳐 보세요.
                  </h1>
                  <p>직접 만든 모델과 가져온 GLB를 판별로 보관합니다.</p>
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
                    <button className="primary" onClick={() => run({ op: 'import' })}>
                      <Icon name="plus" />
                      GLB 열기
                    </button>
                  </div>
                  <Ask busy={!!job} submit={(request, smooth) => run({ op: 'make', request, smooth })} />
                  {!library.assets.length && !pending && (
                    <p className="empty">한 줄로 모델을 부탁하거나 GLB를 열어 보세요.</p>
                  )}
                  {library.assets.map((a) => (
                    <button
                      disabled={!!pending || a.id === job?.id}
                      className="asset"
                      key={a.id}
                      onClick={() => run({ op: 'load', id: a.id })}
                    >
                      <Icon name="box" />
                      {a.name}
                      <small>
                        #{a.id}　·　{a.versions ? a.versions + '판까지 남김' : '작업본'}
                      </small>
                    </button>
                  ))}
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

type Selection = { key: string; group: boolean }
function Workspace(props: EditorProps) {
  const { model } = props
  const proposal = model.proposal
  const [before, setBefore] = useState(false)
  const [selection, select] = useState<Selection>({ key: '', group: false })
  const camera = useRef<CameraState>({ angle: 0.48, elevation: 0.23, zoom: 1 })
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
  selection,
  select,
  proposal,
  before,
  setBefore
}: PanelProps) {
  const { id, name, draft, parts, bytes } = model
  const [tab, open] = useState('model')
  const motion = tab === 'motion' || tab === 'sway' || tab === 'face' || tab === 'item'
  const [reason, openReason] = useState(fresh)
  const [report, setReport] = useState<Inspection>()
  const walking = useMemo(() => {
    const candidate = draft.walk ?? suggest(parts, draft.edits, report?.contacts)
    if (candidate) return model.prop && !allowsProp(candidate) ? undefined : candidate
    return model.creation && suggestHop(parts, draft.edits)
  }, [draft, parts, model.prop, model.creation, report])
  const canProp = model.prop !== false && !!model.creation && (!walking || allowsProp(walking))
  const canSend = !!draft.walk || canProp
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
  const marker = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<Awaited<ReturnType<typeof createView>>>()
  const [failure, setFailure] = useState('')
  const { key, group } = selection
  const [mode, setMode] = useState<Mode | null>(null)
  const [asking, setAsking] = useState(false)
  const busy = pending === 'revise'
  const locked = busy || !!proposal
  const groups = parts.filter((p) => p.shape?.parent === 0)
  function rootOf(key: string) {
    let p = parts.find((p) => p.key === key)
    while (p?.shape?.parent) p = parts.find((x) => x.shape?.id === p?.shape?.parent)
    return p
  }
  const root = rootOf(key)
  const members = root?.shape
    ? family(
        parts.map((p) => p.shape!),
        root.shape.id
      )
    : null
  const choices = members ? parts.filter((p) => members.has(p.shape!.id)) : parts
  const groupName = root?.shape?.group || root?.name
  function choose(key: string, group = false) {
    if (locked) return
    openReason(false)
    setMode(null)
    setAsking(false)
    select({ key, group })
  }
  const pick = useRef<(k: string) => void>(() => {})
  pick.current = (k) => {
    const next = rootOf(k)
    if (next?.shape && root !== next) return choose(next.key, true)
    choose(k)
  }
  const [preview, setPreview] = useState<Change>()
  const part = parts.find((p) => p.key === key)
  const value = part && { ...part, ...draft.edits[key], ...preview }
  const rough = useRef<HTMLInputElement>(null)
  const color = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (motion || sending) return
    let closed = false
    const creating = createView(bytes, !!model.creation, canvas.current!, game.current!, marker.current!, camera, (k) =>
      pick.current(k)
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
    const edits = preview ? { ...draft.edits, [key]: { ...draft.edits[key], ...preview } } : draft.edits
    view?.update(
      edits,
      key,
      group ? choices.map((p) => p.key) : part ? [key] : [],
      locked || group || asking ? null : mode,
      (pose) => edit({ pose })
    )
  }, [view, draft, key, group, preview, mode, locked, asking, pending])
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
  useEffect(() => setPreview(undefined), [key])
  function edit(value: Change) {
    void run({ op: 'edit', id, key, value }).finally(() => setPreview(undefined))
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
  const rename = useRef<Promise<boolean> | null>(null)
  async function save() {
    // Let the click finish before blur makes the editor inert.
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur()
    if (rename.current && !(await rename.current)) return
    await run({ op: 'save', id })
  }
  const saving = pending === 'save'
  const count = draft.clips?.length ?? 0
  const contents = count ? `걷기와 직접 만든 동작 ${count}개` : '걷기만'
  return (
    <>
      <header inert={busy}>
        <Brand />
        <button className="back" onClick={() => run({ op: 'list' })}>
          <Icon name="back" />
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
                disabled={!draft.walk && !!model.creation && !report}
                onClick={() => open('motion')}
              >
                동작
              </button>
            )}
            <button
              aria-pressed={sending}
              disabled={!canSend}
              title={canSend ? '게임에 보내기' : '동작에서 걷기를 먼저 만드세요'}
              onClick={() => open('send')}
            >
              보내기
            </button>
          </nav>
        ) : (
          <strong className="tab">{proposal ? '전후 비교' : model.creation ? '모델' : '재질'}</strong>
        )}
        <div className="end" inert={!!proposal} hidden={!!proposal}>
          <small role="status">
            {busy
              ? '고치는 중'
              : saving
                ? 'GLB 저장 중'
                : pending
                  ? '저장 중'
                  : motion && !draft.walk
                    ? (walking?.hop ? '걷기로 쓰기를 누르면 저장됩니다' : '걷기 만들기를 누르면 저장됩니다')
                    : saved || '자동 저장됨'}
          </small>
          <button aria-label="되돌리기" disabled={!draft.undo} onClick={() => run({ op: 'undo', id })}>
            <Icon name="undo" />
          </button>
          <button aria-label="다시 하기" disabled={!draft.redo} onClick={() => run({ op: 'redo', id })}>
            <Icon name="redo" />
          </button>
          <button
            aria-label={saving ? '저장 중…' : 'GLB 저장'}
            title={draft.walk ? `${contents} 저장 · 표정과 물건, 건네기와 반기기는 빠져요.` : undefined}
            className={sending ? 'soft' : 'primary'}
            disabled={(!view && !motion && !sending) || saving || (motion && !draft.walk)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={save}
          >
            <Icon name="save" />
            {saving ? (
              '저장 중…'
            ) : draft.walk ? (
              <span>
                GLB 저장 · {contents}
                {count > 0 && (
                  <small style={{ display: 'block', color: 'inherit' }}>몸만 저장 · 표정과 물건 제외</small>
                )}
              </span>
            ) : (
              'GLB 저장'
            )}
          </button>
        </div>
      </header>
      {/\.glb 저장함$/i.test(saved) && draft.walk && (
        <div className="saveHint">Godot에서 발이 뜨면 가져오기 설정의 애니메이션 최적화를 꺼 보세요.</div>
      )}
      {sending ? (
        <Send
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
            'motions' in pictures ? run({ op: 'send', id, pictures }) : run({ op: 'prop', id, picture: pictures })
          }
        />
      ) : motion && walking ? (
        <Motion
          target={target}
          sideGame={!!sideGame}
          focusItem={tab === 'item'}
          focusFace={tab === 'face'}
          focusSway={tab === 'sway'}
          key={JSON.stringify(draft.edits)}
          model={model}
          initial={walking}
          direct={aiBusy ? undefined : (request) => run({ op: 'direct', id, request })}
          saveFace={(face) => run({ op: 'face', id, face })}
          saveClips={(clips) => run({ op: 'clips', id, clips })}
          saveGesture={(gesture) => run({ op: 'gesture', id, gesture })}
          save={(walk) => run({ op: 'walk', id, walk })}
        />
      ) : (
        <main className="editor">
          <aside>
            <h2>
              <Icon name="camera" />
              예시 장면
            </h2>
            <GamePreview canvas={game} target={target} view={view} />
            {model.creation && !proposal && (
              <div className="row">
                <b>전체 표면</b>
                <select
                  disabled={locked}
                  className="surface"
                  aria-label="전체 표면"
                  value={(draft.smooth ?? parts.some((p) => p.shape?.smooth)) ? 'smooth' : 'flat'}
                  onChange={(e) => run({ op: 'shade', id, smooth: e.target.value === 'smooth' })}
                >
                  <option value="smooth">매끈하게</option>
                  <option value="flat">각지게</option>
                </select>
              </div>
            )}
            <hr />
            <h2>
              <Icon name="box" />
              고른 부위
            </h2>
            {!!groups.length && (
              <select
                className="parts"
                disabled={locked}
                aria-label="묶음"
                value={root?.key ?? ''}
                onChange={(e) => choose(e.target.value, true)}
              >
                <button type="button">
                  {root && <i style={{ background: draft.edits[root.key]?.color ?? root.color }} />}
                  {groupName || '모델에서 묶음을 누르세요'}
                </button>
                <option value="" disabled>
                  묶음을 고르세요
                </option>
                {groups.map((p) => (
                  <option key={p.key} value={p.key}>
                    <i style={{ background: draft.edits[p.key]?.color ?? p.color }} />
                    {p.shape?.group || p.name}
                  </option>
                ))}
              </select>
            )}
            {(!groups.length || root) && (
              <select
                disabled={locked}
                className="parts"
                aria-label="부위"
                value={group ? '' : key}
                onChange={(e) => (e.target.value ? choose(e.target.value) : choose(root!.key, true))}
              >
                <button type="button">
                  {!group && value && <i style={{ background: value.color }} />}
                  {group
                    ? '묶음 전체 · ' + choices.length + '개'
                    : value
                      ? value.label || value.name
                      : '모델에서 부위를 누르세요'}
                </button>
                <option value="" disabled={!groups.length}>
                  {groups.length ? '묶음 전체' : '모델에서 부위를 누르세요'}
                </option>
                {choices.map((p) => (
                  <option value={p.key} key={p.key}>
                    <i style={{ background: draft.edits[p.key]?.color ?? p.color }} />
                    {draft.edits[p.key]?.label ?? p.name}
                  </option>
                ))}
              </select>
            )}
            {!group && !proposal && part && value && (
              <div className="compare">
                <div>
                  <i style={{ background: part.color }} />
                  원본
                </div>
                →
                <div>
                  <i style={{ background: value.color }} />
                  지금
                </div>
              </div>
            )}
            <hr />
            {report && (
              <div className="checks">
                <b>앱 검사</b>
                <button
                  disabled={!detached.length || locked}
                  title={names(detached)}
                  onClick={() => show(detached)}
                >
                  떠 있는 부위 {position ? `${position}/${detached.length}` : `${detached.length}개`}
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
                {part && !group && (
                  <small title={names(contacts)}>
                    겹치거나 닿음 ·{' '}
                    {contacts.length
                      ? names(contacts.slice(0, 2)) + (contacts.length > 2 ? ' 외 ' + (contacts.length - 2) + '개' : '')
                      : '없음'}
                  </small>
                )}
              </div>
            )}
            {(proposal?.model.creation ?? model.creation)?.explanation && (
              <>
                <button className="why" aria-expanded={reason} onClick={() => openReason(!reason)}>
                  AI의 설명 {reason ? '접기' : '보기'}
                </button>
                {reason && (
                  <div className="reason">
                    <button onClick={() => openReason(false)}>닫기</button>
                    <b>AI의 설명</b>
                    {(proposal?.model.creation ?? model.creation)?.explanation}
                  </div>
                )}
              </>
            )}
            {!proposal && (
              <div className="versions" inert={busy}>
                <h2>
                  <Icon name="clock" />판 기록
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
                  onChange={(e) => run({ op: 'restore', id, version: Number(e.target.value) })}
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
            )}
            <small className="stats">
              삼각형 {model.triangles.toLocaleString()}개　·　부위 {parts.length}개{draft.walk && '　·　걷기'}
              {model.clips.length > 0 && '　·　동작 ' + model.clips.length + '개'}
            </small>
          </aside>
          <section>
            <canvas ref={canvas} aria-label="자유 보기" />
            <div className="tools">
              <b>자유 보기</b>
              <button onClick={() => view?.rotate(0)}>정면</button>
              <button onClick={() => view?.rotate(Math.PI / 2)}>옆</button>
              <button onClick={() => view?.rotate(Math.PI)}>뒤</button>
              <button className="fit" aria-label="시점 초기화" onClick={() => view?.rotate()}>
                <Icon name="frame" />
              </button>
            </div>
            <div ref={marker} hidden={!part} className="marker">
              {value &&
                (locked || group ? (
                  <input aria-label="선택" readOnly value={group ? groupName : value.label || value.name} />
                ) : (
                  <PartName
                    key={key + ':' + value.label}
                    name={value.label || value.name}
                    rename={(label) => {
                      rename.current = run({ op: 'edit', id, key, value: { label } }).finally(() => {
                        rename.current = null
                      })
                    }}
                  />
                ))}
            </div>
            {!view && <div className="loading">{failure || '모델을 여는 중…'}</div>}
            {part?.shape && !group && !locked && !asking ? (
              <div className="tools modes">
                {(
                  [
                    ['translate', '이동'],
                    ['rotate', '회전'],
                    ['scale', '크기']
                  ] as const
                ).map(([k, label]) => (
                  <button key={k} aria-pressed={mode === k} onClick={() => setMode(mode === k ? null : k)}>
                    {label}
                  </button>
                ))}
              </div>
            ) : (
              <div hidden={reason && !!model.creation} className="modelGuide">
                끌어서 돌리기　·　휠로 확대　·　{group ? '한 번 더 눌러 부위 고르기' : '눌러서 부위 고르기'}
              </div>
            )}
          </section>
          <footer>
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
            ) : !value ? (
              <b className="request" title={model.creation?.request}>
                {model.creation?.request || '모델에서 고칠 부위를 눌러 보세요.'}
              </b>
            ) : group || asking ? (
              <>
                {!group && !busy && <button onClick={() => setAsking(false)}>재질</button>}
                <Ask
                  key={key}
                  part={(group ? groupName : value.label) || value.name}
                  busy={aiBusy}
                  submit={(request) => run({ op: 'revise', id, key, request })}
                />
              </>
            ) : (
              <>
                {part?.shape && (
                  <button className="soft" onClick={() => setAsking(true)}>
                    AI로 고치기
                  </button>
                )}
                <div className="palette">
                  <b>색</b>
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
                    매끈하게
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
                    거칠게
                  </div>
                )}
              </>
            )}
          </footer>
        </main>
      )}
    </>
  )
}

createRoot(document.getElementById('app')!).render(<App />)
