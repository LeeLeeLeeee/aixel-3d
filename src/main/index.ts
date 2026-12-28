import { app, BrowserWindow, dialog, ipcMain, Menu } from 'electron'
import { join, basename } from 'node:path'
import { APP_NAME } from '../shared/name'
import { command, type Command, type Progress, type Reply } from '../shared/studio'
import { firstGesture } from '../shared/gesture'
import { direct, make } from '../core/make'
import { Library } from '../core/library'

app.setName(APP_NAME)
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', join(app.getPath('appData'), APP_NAME))
let library: Library | undefined
let busy = false
let task: { controller: AbortController; progress: Progress; id?: number } | undefined
const filters = [{ name: 'GLB', extensions: ['glb'] }]

async function run(win: BrowserWindow, cmd: Command): Promise<Reply> {
  if (cmd.op === 'create' || cmd.op === 'open') {
    const choice = await dialog.showOpenDialog(win, {
      title: cmd.op === 'create' ? '새 3D 보관함을 둘 폴더' : '3D 보관함 열기',
      properties: cmd.op === 'create' ? ['openDirectory', 'createDirectory'] : ['openDirectory']
    })
    if (choice.canceled) return {}
    const next = new Library(choice.filePaths[0], cmd.op === 'create')
    library?.close()
    library = next
    return { library: library.list() }
  }
  if (!library) throw new Error('보관함을 먼저 열어 주세요.')
  if (cmd.op === 'apply' || cmd.op === 'discard') return { model: library.resolve(cmd.id, cmd.op === 'apply') }
  if (cmd.op === 'make' || cmd.op === 'revise' || cmd.op === 'direct') {
    const target = cmd.op === 'revise' ? library.target(cmd.id, cmd.key) : undefined
    const lib = library
    const controller = new AbortController()
    const progress = { stage: 'AI에 요청 중' }
    task = { controller, progress, id: cmd.op === 'make' ? undefined : cmd.id }
    try {
      if (cmd.op === 'direct') {
        const draft = library.model?.draft
        if (!draft?.walk || library.model?.id !== cmd.id) throw new Error('걷기를 먼저 만들어 주세요.')
        const gesture = await direct(
          cmd.request,
          draft.gesture ?? firstGesture,
          !!draft.walk.quadruped,
          controller.signal,
          progress
        )
        controller.signal.throwIfAborted()
        return { draft: lib.finishRequest(cmd.id, () => lib.change({ op: 'gesture', id: cmd.id, gesture })) }
      }
      const result = await make(
        cmd.request,
        join(app.getAppPath(), 'resources/model.py'),
        controller.signal,
        target,
        cmd.op === 'make'
          ? cmd.smooth
          : (library.model?.draft.smooth ?? target?.current.parts.some((p) => p.smooth) ?? true),
        progress,
        cmd.op === 'make' ? cmd.body : undefined
      )
      controller.signal.throwIfAborted()
      if (cmd.op === 'revise')
        return { model: lib.finishRequest(cmd.id, () => lib.propose(cmd.id, target!.id, result)) }
      return { model: lib.finishRequest(undefined, () => lib.create(result)), library: library.list() }
    } catch (error) {
      if (controller.signal.aborted) return {}
      throw error
    } finally {
      task = undefined
    }
  }
  if (cmd.op === 'list') return { library: library.list() }
  if (cmd.op === 'import') {
    const choice = await dialog.showOpenDialog(win, { properties: ['openFile'], filters })
    if (choice.canceled) return {}
    return { model: library.import(choice.filePaths[0]), library: library.list() }
  }
  if (cmd.op === 'item') return { item: library.item(cmd.id, cmd.saved) }
  if (cmd.op === 'thumbnail') return { model: library.thumbnail(cmd.id) }
  if (cmd.op === 'load') return { model: library.load(cmd.id) }
  if (cmd.op === 'games') return { games: library.games(cmd.id, cmd.character) }
  if (cmd.op === 'paint') {
    library.paint(cmd.floor)
    return {}
  }
  if (cmd.op === 'floor') return { sent: library.floor(cmd.floor) }
  if (cmd.op === 'prop') return { sent: library.prop(cmd.id, cmd.picture) }
  if (cmd.op === 'send') return { sent: library.send(cmd.id, cmd.pictures) }
  if (cmd.op === 'save') {
    const asset = library.list().assets.find((a) => a.id === cmd.id)
    const choice = await dialog.showSaveDialog(win, {
      filters,
      defaultPath: basename(asset?.name || '모델') + '-수정.glb'
    })
    if (choice.canceled) return {}
    try {
      library.save(cmd.id, choice.filePath)
      return { saved: basename(choice.filePath) }
    } catch (e) {
      return { error: basename(choice.filePath) + ' · ' + message(e) }
    }
  }
  if ('id' in cmd) {
    const coat = cmd.op === 'walk' ? library.needsCoatFormat(cmd.walk)
      : cmd.op === 'clips' && library.needsCoatFormat(null, cmd.clips)
    if ((cmd.op === 'walk' && (coat || library.needsHandFormat(cmd.walk))) ||
        (cmd.op === 'clips' && library.needsTrackFormat(cmd.clips))) {
      const what = coat ? '옷자락 벌림을' : cmd.op === 'walk' ? '손끝 위치를' : cmd.clips.some(c => c.handHolds) ? '손 자세 고정을' : cmd.clips.some(c => c.pace) ? '공격 빠르기를' : '부위별 박자와 반복 설정을'
      const result = dialog.showMessageBoxSync(win, {
        type: 'warning',
        message: '이 보관함을 새 형식으로 저장할까요?',
        detail: `${what} 저장하면 이전 버전에서는 이 보관함 전체를 열 수 없어요. 되돌려도 형식은 유지돼요.`,
        buttons: ['새 형식으로 저장', '취소'],
        defaultId: 1,
        cancelId: 1
      })
      if (result !== 0) return { error: '새 형식으로 저장하지 않았어요.' }
    }
    const before = library.model?.draft
    const draft = library.change(cmd)
    return before?.build === draft.build && before.smooth === draft.smooth ? { draft } : { model: library.model }
  }
  return {}
}

function message(error: unknown) {
  if (!(error instanceof Error)) return '다시 시도해 주세요.'
  if ('code' in error && error.code === 'EEXIST') return '이미 보관함이 있습니다. 보관함 열기를 선택해 주세요.'
  if (/EACCES|EPERM|EROFS|readonly database/.test(error.message)) return '이 폴더에 쓸 권한이 없습니다.'
  if (/ENOSPC|disk is full/.test(error.message)) return '디스크 공간이 부족합니다.'
  return error.message
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    useContentSize: true,
    minWidth: 1024,
    minHeight: 720,
    title: APP_NAME,
    backgroundColor: '#000000',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  ipcMain.handle('studio', async (event, value: unknown) => {
    if (event.senderFrame !== win.webContents.mainFrame) return { error: '앱에서 다시 시도해 주세요.' }
    let foreground = false
    try {
      const cmd = command.parse(value)
      if (cmd.op === 'progress') return { progress: task?.progress }
      if (cmd.op === 'stop') {
        task?.controller.abort()
        return {}
      }
      const ai = cmd.op === 'revise' || cmd.op === 'make' || cmd.op === 'direct'
      if (busy || (task && (ai || cmd.op === 'open' || cmd.op === 'create')))
        return { error: '앞 작업이 끝나면 다시 시도해 주세요.' }
      if (task?.id && 'id' in cmd && cmd.id === task.id && cmd.op !== 'item')
        return { error: 'AI가 고치는 모델은 답이 오면 다시 열어 주세요.' }
      foreground = !ai
      if (foreground) busy = true
      return await run(win, cmd)
    } catch (error) {
      return { error: message(error) }
    } finally {
      if (foreground) busy = false
    }
  })
  const url = process.env.ELECTRON_RENDERER_URL
  if (url && !app.isPackaged) void win.loadURL(url)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
})
app.on('window-all-closed', () => app.quit())
app.on('will-quit', () => {
  task?.controller.abort()
  library?.close()
})
