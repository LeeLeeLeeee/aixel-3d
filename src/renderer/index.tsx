import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { APP_NAME } from '../shared/name'
import { type Command, type Change, type LibraryView, type Model, type Run } from '../shared/studio'
import { Ask } from './Ask'
import { PartName } from './PartName'
import { createView } from './view'
import './style.css'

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
  const [model, setModel] = useState<Model>()
  const [pending, setPending] = useState<Command['op']>()
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const [retry, setRetry] = useState(false)
  async function run(cmd: Command) {
    if (pending) return false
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
      if (result.model || result.library) setModel(result.model)
      if (result.draft && model) setModel({ ...model, draft: result.draft })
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
      <div className="app" inert={!!pending && pending !== 'make'}>
        {model ? (
          <Editor key={model.id} model={model} run={run} pending={pending} saved={saved} />
        ) : (
          <>
            <header inert={!!pending}>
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
                    3D 모델을 돌려 보며
                    <br />
                    색과 거칠기를 고쳐 보세요.
                  </h1>
                  <p>보관함에 GLB 원본과 고친 판을 함께 간직합니다.</p>
                </div>
              ) : (
                <>
                  <div className="row" inert={!!pending}>
                    <div>
                      <h1>내 보관함</h1>
                      <small>{library.path}</small>
                    </div>
                    <button className="primary" onClick={() => run({ op: 'import' })}>
                      <Icon name="plus" />
                      GLB 열기
                    </button>
                  </div>
                  <Ask
                    busy={pending === 'make'}
                    submit={(request) => run({ op: 'make', request })}
                    stop={() => void window.studio({ op: 'stop' })}
                  />
                  {!library.assets.length && !pending && (
                    <p className="empty">한 줄로 모델을 부탁하거나 GLB를 열어 보세요.</p>
                  )}
                  {library.assets.map((a) => (
                    <button
                      disabled={!!pending}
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
type EditorProps = { model: Model; run: (cmd: Command) => Promise<boolean>; pending?: string; saved: string }

function Editor({ model, run, pending, saved }: EditorProps) {
  const { id, name, draft, parts, bytes } = model
  const canvas = useRef<HTMLCanvasElement>(null)
  const game = useRef<HTMLCanvasElement>(null)
  const marker = useRef<HTMLDivElement>(null)
  const [view, setView] = useState<Awaited<ReturnType<typeof createView>>>()
  const [failure, setFailure] = useState('')
  const [key, setKey] = useState('')
  const [preview, setPreview] = useState<Change>()
  const part = parts.find((p) => p.key === key)
  const value = part && { ...part, ...draft.edits[key], ...preview }
  const rough = useRef<HTMLInputElement>(null)
  const color = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const creating = createView(bytes, !!model.creation, canvas.current!, game.current!, marker.current!, setKey)
    creating.then(setView).catch((e) => setFailure(String(e)))
    return () => {
      void creating.then(
        (v) => v.close(),
        () => {}
      )
    }
  }, [bytes])
  useEffect(() => {
    const edits = preview ? { ...draft.edits, [key]: { ...draft.edits[key], ...preview } } : draft.edits
    view?.update(edits, key)
  }, [view, draft, key, preview])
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
  return (
    <>
      <header>
        <Brand />
        <button className="back" onClick={() => run({ op: 'list' })}>
          <Icon name="back" />
          보관함
        </button>
        <b className="title">{name}</b>
        <strong className="tab">재질</strong>
        <div className="end">
          <small role="status">{saving ? 'GLB 저장 중' : pending ? '저장 중' : saved || '자동 저장됨'}</small>
          <button aria-label="되돌리기" disabled={!draft.undo} onClick={() => run({ op: 'undo', id })}>
            <Icon name="undo" />
          </button>
          <button aria-label="다시 하기" disabled={!draft.redo} onClick={() => run({ op: 'redo', id })}>
            <Icon name="redo" />
          </button>
          <button className="primary" disabled={!view || saving} onMouseDown={(e) => e.preventDefault()} onClick={save}>
            <Icon name="save" />
            {saving ? '저장 중…' : 'GLB 저장'}
          </button>
        </div>
      </header>
      <main className="editor">
        <aside>
          <h2>
            <Icon name="camera" />
            예시 장면
          </h2>
          <div className="frame">
            <canvas ref={game} aria-label="쿼터뷰" />
          </div>
          <div className="row">
            <b>쿼터뷰</b>
            <small>1920 × 1080　·　12.5%</small>
          </div>
          <hr />
          <h2>
            <Icon name="box" />
            고른 부위
          </h2>
          <select className="parts" aria-label="부위" value={key} onChange={(e) => setKey(e.target.value)}>
            <button type="button">
              {value && <i style={{ background: value.color }} />}
              {value ? value.label || value.name : '모델에서 부위를 누르세요'}
            </button>
            <option value="" disabled>
              모델에서 부위를 누르세요
            </option>
            {parts.map((p) => (
              <option value={p.key} key={p.key}>
                <i style={{ background: draft.edits[p.key]?.color ?? p.color }} />
                {draft.edits[p.key]?.label ?? p.name}
              </option>
            ))}
          </select>
          {part && value && (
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
          {model.creation?.explanation && (
            <div className="reason">
              <b>AI의 설명</b>
              {model.creation.explanation}
            </div>
          )}
          <h2>
            <Icon name="clock" />판 기록
          </h2>
          <div className="row">
            <b>{draft.current ? draft.current + '판' : '작업본'}</b>
            <button className="soft" disabled={!!draft.current || !view} onClick={() => run({ op: 'version', id })}>
              {draft.versions + 1}판 남기기
            </button>
          </div>
          <select
            aria-label="판 불러오기"
            value=""
            disabled={
              !!pending || (!draft.versions && !Object.keys(draft.edits).length && model.creation?.original !== false)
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
          <small className="stats">
            삼각형 {model.triangles.toLocaleString()}개　·　부위 {parts.length}개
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
            {value && (
              <PartName
                key={key + ':' + value.label}
                name={value.label || value.name}
                rename={(label) => {
                  rename.current = run({ op: 'edit', id, key, value: { label } }).finally(() => {
                    rename.current = null
                  })
                }}
              />
            )}
          </div>
          {!view && <div className="loading">{failure || '모델을 여는 중…'}</div>}
          <div className="guide">끌어서 돌리기　·　휠로 확대　·　눌러서 부위 고르기</div>
        </section>
        <footer>
          {!value ? (
            <b>{model.creation?.request || '모델에서 고칠 부위를 눌러 보세요.'}</b>
          ) : (
            <>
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
    </>
  )
}

createRoot(document.getElementById('app')!).render(<App />)
