import { Library } from '../src/core/library'
import { created, proposal } from './created'
import { test, expect } from '@playwright/test'
import { _electron as electron, type ElectronApplication } from 'playwright'
import { PNG } from 'pngjs'
import { resolve, join } from 'node:path'
import { mkdirSync, readFileSync, copyFileSync, readdirSync } from 'node:fs'

async function choose(app: ElectronApplication, file: string) {
  await app.evaluate(({ dialog }, path) => {
    Object.defineProperty(dialog, 'showOpenDialog', {
      configurable: true,
      value: async () => ({ canceled: false, filePaths: [path] })
    })
    Object.defineProperty(dialog, 'showSaveDialog', {
      configurable: true,
      value: async () => ({ canceled: false, filePath: path })
    })
  }, file)
}

test('등과 걷는 여울 · 판, 자동 저장, 두 창 잠금과 GLB 저장', async ({}, info) => {
  const root = info.outputPath('library')
  const shots = process.env.SHOTS || info.outputDir
  const files = join(shots, 'godot')
  mkdirSync(root, { recursive: true })
  mkdirSync(files, { recursive: true })
  // Compare camera pixels in the same color space as the Godot reference.
  const launch = (profile: string) =>
    electron.launch({
      args: ['.', '--force-color-profile=srgb', '--user-data-dir=' + info.outputPath(profile)]
    })
  let app = await launch('user')
  try {
    let w = await app.firstWindow()
    const button = (name: string) => w.getByRole('button', { name, exact: true })
    const shot = (name: string) => w.screenshot({ path: join(shots, name + '.png'), scale: 'css' })
    const select = (x: number, y: number) => w.locator('section canvas').click({ position: { x, y } })
    const roughness = () => w.getByRole('slider')
    const save = async (name: string) => {
      await choose(app, join(files, name))
      await button('GLB 저장').click()
      await expect(w.getByRole('status')).toHaveText(name + ' 저장함')
    }
    const load = async (name: string) => {
      const file = resolve('tests/fixtures', name + '.glb')
      copyFileSync(file, join(files, name + '.glb'))
      await choose(app, file)
      await button('GLB 열기 · 재질 편집').click()
      await expect(button('GLB 저장')).toBeEnabled()
    }

    await choose(app, root)
    await button('새 보관함 만들기').click()
    await load('lantern')
    await select(440, 277)
    const label = () => w.getByLabel('부위 이름')
    await expect(label()).toHaveValue('sea.003')
    await label().click()
    await label().fill('등갓')
    await save('rename.glb')
    await expect(w.locator('.parts [aria-current=true]')).toHaveText('등갓')
    await button('되돌리기').click()
    await expect(label()).toHaveValue('sea.003')
    await button('다시 하기').click()
    await expect(label()).toHaveValue('등갓')
    await expect(w.locator('.parts [aria-current=true]')).toHaveText('등갓')
    await shot('outline')
    await shot('names')
    const preview = async (name: string) => {
      const path = info.outputPath(name + '.png')
      await button('예시 장면').click()
      const image = await w.locator('.frame canvas').screenshot({ path, animations: 'disabled' })
      await w.keyboard.press('Escape')
      return PNG.sync.read(image).data
    }
    const camera = await preview('before')
    // Compositing the scaled canvas can round even static background channels by one.
    const cameraChanged = async (name: string) => {
      const next = await preview(name)
      expect(next.length).toBe(camera.length)
      return next.some((v, i) => Math.abs(v - camera[i]) > 1)
    }
    await w.mouse.move(500, 450)
    await w.mouse.down()
    await w.mouse.move(810, 420, { steps: 5 })
    await w.mouse.up()
    expect(await cameraChanged('rotated')).toBe(false)
    await button('시점 초기화').click()
    await button('#e35037').click()
    await expect(button('#e35037')).toHaveAttribute('aria-pressed', 'true')
    expect(await cameraChanged('painted')).toBe(true)
    const bounds = (await roughness().boundingBox())!
    await w.mouse.move(bounds.x + bounds.width * 0.52, bounds.y + 8)
    await w.mouse.down()
    await w.mouse.move(bounds.x + bounds.width * 0.83, bounds.y + 8, { steps: 8 })
    await w.mouse.up()
    await expect.poll(async () => Number(await roughness().inputValue())).toBeGreaterThan(0.75)
    const changed = await roughness().inputValue()
    await button('되돌리기').click()
    await expect(roughness()).toHaveValue('0.52')
    await button('다시 하기').click()
    await expect(roughness()).toHaveValue(changed)
    await button('판 기록').click()
    await button('1판 남기기').click()
    await button('#8d77d4').click()
    await expect(button('#8d77d4')).toHaveAttribute('aria-pressed', 'true')
    await button('판 기록').click()
    await w.getByLabel('판 불러오기').selectOption('1')
    await expect(button('#e35037')).toHaveAttribute('aria-pressed', 'true')
    await shot('edition')
    const other = await launch('second')
    try {
      const page = await other.firstWindow()
      await choose(other, root)
      await page.getByText('보관함 열기').click()
      await expect(page.getByRole('alert')).toContainText('다른 창')
      await page.screenshot({ path: join(shots, 'locked.png'), scale: 'css' })
    } finally {
      await other.close()
    }
    await app.close()
    app = await launch('user')
    w = await app.firstWindow()
    await choose(app, root)
    await button('보관함 열기').click()
    await w.locator('.asset').first().click()
    await expect(button('GLB 저장')).toBeEnabled()
    await select(440, 277)
    await expect(roughness()).toHaveValue(changed)
    await expect(button('#e35037')).toHaveAttribute('aria-pressed', 'true')
    await expect(label()).toHaveValue('등갓')
    await app.evaluate(({ dialog, ipcMain }, path) => {
      Object.defineProperty(dialog, 'showSaveDialog', {
        configurable: true,
        value: () =>
          new Promise((done) =>
            ipcMain.once('finish-choice', () => done({ canceled: false, filePath: path }))
          )
      })
    }, resolve('tests/fixtures/lantern.glb'))
    await button('GLB 저장').click()
    await expect(button('저장 중…')).toBeDisabled()
    await shot('saving')
    await app.evaluate(({ ipcMain }) => {
      ipcMain.emit('finish-choice')
    })
    await expect(w.getByRole('alert')).toContainText('원본')
    await shot('failed')
    await choose(app, join(files, 'lantern-new.glb'))
    await button('다른 곳에 저장').click()
    await expect(w.getByRole('status')).toContainText('lantern-new.glb')
    await button('보관함').click()
    await load('walk')
    await select(440, 225)
    await label().fill('모자 띠')
    await label().press('Enter')
    await expect(w.locator('.parts [aria-current=true]')).toHaveText('모자 띠')
    await shot('walk-before')
    await button('#8d77d4').click()
    await expect(button('#8d77d4')).toHaveAttribute('aria-pressed', 'true')
    await roughness().press('End')
    await expect(roughness()).toHaveValue('1')
    await shot('walk-after')
    await save('walk-new.glb')
    for (const file of ['lantern.glb', 'walk.glb']) {
      expect(readFileSync(join(files, file)).equals(readFileSync(resolve('tests/fixtures', file)))).toBe(true)
    }
  } finally {
    await app.close()
  }
})

test('새 모델 부탁 · 접어도 남고 실패하면 남고 만들면 비운다', async ({}, info) => {
  const root = info.outputPath('created')
  mkdirSync(root, { recursive: true })
  const lib = new Library(root, true)
  try {
    const { first, next } = created()
    for (let i = 0; i < 29; i++) lib.create(first)
    const { id } = lib.create(first)
    lib.propose(id, 1, next)
  } finally {
    lib.close()
  }
  const app = await electron.launch({ args: ['.', '--user-data-dir=' + info.outputPath('profile')] })
  try {
    const w = await app.firstWindow()
    const btn = (name: string) => w.getByRole('button', { name, exact: true })
    await choose(app, root)
    await btn('보관함 열기').click()
    await expect(w.locator('.asset')).toHaveCount(30)
    await expect(w.locator('.asset').first()).toBeInViewport()
    await expect(w.getByLabel('만들 모습')).toHaveCount(0)
    await btn('새 모델').click()
    await expect(btn('매끈하게')).toHaveAttribute('aria-pressed', 'true')
    await expect(btn('글에 맡기기')).toHaveAttribute('aria-pressed', 'true')
    await btn('각지게').click()
    await btn('두 발로 걷기').click()
    await w.getByLabel('만들 모습').fill('파란 장화를 신은 담비')
    await btn('새 모델 접기').click()
    await btn('새 모델').click()
    await expect(w.getByLabel('만들 모습')).toHaveValue('파란 장화를 신은 담비')
    await expect(btn('각지게')).toHaveAttribute('aria-pressed', 'true')
    await expect(btn('두 발로 걷기')).toHaveAttribute('aria-pressed', 'true')
    await expect(w.locator('.newModel p')).toContainText('두 발로 걷게 해 줘.')
    await btn('글에 맡기기').click()
    await expect(w.locator('.newModel p')).not.toContainText('두 발로 걷게 해 줘.')
    await btn('네 발로 걷기').click()
    // A finished request must not wait in the box to be sent again.
    await app.evaluate(({ ipcMain }) => {
      let tries = 0
      ipcMain.removeHandler('studio')
      ipcMain.handle('studio', (_, cmd) => {
        if (cmd.op !== 'make') return {}
        if (cmd.body !== 'quadruped' || cmd.smooth) return { error: '잘못된 선택' }
        return tries++ ? { model: { id: 9, name: '새 담비' } } : { error: '답이 없어요.' }
      })
    })
    await btn('모델 만들기').click()
    await expect(w.getByRole('alert')).toContainText('답이 없어요.')
    await expect(w.getByLabel('만들 모습')).toHaveValue('파란 장화를 신은 담비')
    await btn('모델 만들기').click()
    await expect(w.getByText('새 담비 만들었어요')).toBeVisible()
    await expect(w.getByRole('alert')).toHaveCount(0)
    await btn('새 모델').click()
    await expect(btn('글에 맡기기')).toHaveAttribute('aria-pressed', 'true')
    await expect(btn('매끈하게')).toHaveAttribute('aria-pressed', 'true')
    await expect(w.getByLabel('만들 모습')).toHaveValue('')
  } finally {
    await app.close()
  }
})

test('만든 모델 · 묶음과 부위 선택, 표면 바꾸기, 다시 연 제안의 비교와 적용', async ({}, info) => {
  const root = info.outputPath('created')
  mkdirSync(root, { recursive: true })
  const lib = new Library(root, true)
  try {
    const { first, next } = created()
    lib.create(first)
    const { id } = lib.create(first)
    lib.propose(id, 1, next)
  } finally {
    lib.close()
  }
  const app = await electron.launch({ args: ['.', '--user-data-dir=' + info.outputPath('profile')] })
  try {
    const w = await app.firstWindow()
    const btn = (name: string) => w.getByRole('button', { name, exact: true })
    await choose(app, root)
    await btn('보관함 열기').click()
    const previews = w.locator('.asset img[src]')
    await expect(previews).toHaveCount(2)
    const image = await previews.last().getAttribute('src')
    expect(image).toMatch(/^data:image\/webp/)
    await w.locator('.asset').last().click()
    await expect(w.locator('.checks')).toBeVisible()
    const pick = () => w.locator('section canvas').click({ position: { x: 440, y: 218 } })
    await pick()
    const current = w.locator('.parts [aria-current=true]')
    await expect(current).toHaveText('머리')
    await w.locator('.request button').first().click()
    await expect(btn('수정 요청')).toBeVisible()
    await pick()
    await expect(current).toHaveText('얼굴')
    await btn('이동').click()
    await expect(btn('이동')).toHaveAttribute('aria-pressed', 'true')
    for (const [key, tool] of [
      ['e', '회전'],
      ['r', '크기'],
      ['q', '고르기'],
      ['w', '이동']
    ]) {
      await w.keyboard.press(key)
      await expect(btn(tool)).toHaveAttribute('aria-pressed', 'true')
    }
    await w.getByLabel('전체 표면').selectOption('flat')
    await expect(w.getByLabel('전체 표면')).toHaveValue('flat')
    await btn('되돌리기').click()
    await expect(w.getByLabel('전체 표면')).toHaveValue('smooth')
    await btn('보관함').click()
    await expect(previews).toHaveCount(2)
    expect(await previews.last().getAttribute('src')).toBe(image)
    await w.locator('.asset').first().click()
    await expect(w.locator('footer')).toContainText('다른 부위 1개 그대로')
    await btn('고치기 전').click()
    await expect(w.locator('.children button')).toContainText(['얼굴', '눈'])
    await btn('고친 뒤').click()
    await btn('적용').click()
    await btn('머리').click()
    await expect(w.locator('.children button')).toContainText(['얼굴', '코'])
    await btn('되돌리기').click()
    await expect(w.locator('.children button')).toContainText(['얼굴', '눈'])
  } finally {
    await app.close()
  }
})

test('부위 숫자 입력과 드래그, 잠금과 숨김, 함께 선택과 되돌리기', async ({}, info) => {
  const root = info.outputPath('parts')
  mkdirSync(root, { recursive: true })
  const lib = new Library(root, true)
  try {
    lib.create(created().first)
  } finally {
    lib.close()
  }
  const app = await electron.launch({ args: ['.', '--user-data-dir=' + info.outputPath('profile')] })
  try {
    const w = await app.firstWindow()
    const btn = (name: string) => w.getByRole('button', { name, exact: true })
    const open = async () => {
      await w.locator('.asset').click()
      await btn('머리').click()
      await btn('얼굴').click()
    }
    await choose(app, root)
    await btn('보관함 열기').click()
    await open()
    const x = w.getByLabel('위치 X')
    const y = w.getByLabel('회전 Y')
    const z = w.getByLabel('크기 Z')
    // The same click that commits a field must also reach its target.
    const name = w.getByLabel('부위 이름')
    await name.fill('새 얼굴')
    await btn('눈').click()
    await expect(name).toHaveValue('눈')
    await btn('새 얼굴').click()
    await name.fill('얼굴')
    await btn('회전').click()
    await expect(btn('회전')).toHaveAttribute('aria-pressed', 'true')
    await expect(name).toHaveValue('얼굴')
    const slider = w.getByRole('slider')
    const before = await slider.inputValue()
    await name.fill('볼')
    await slider.click({ position: { x: 20, y: 8 } })
    await expect(name).toHaveValue('볼')
    await expect(slider).not.toHaveValue(before)
    await btn('되돌리기').click()
    await expect(slider).toHaveValue(before)
    await btn('되돌리기').click()
    await expect(name).toHaveValue('얼굴')
    await x.click()
    await w.keyboard.type('-0.12')
    await btn('눈').click()
    await expect(name).toHaveValue('눈')
    await btn('얼굴').click()
    await expect(x).toHaveValue('-0.12')
    await y.fill('44')
    await y.press('Tab')
    await expect(w.getByLabel('회전 Z')).toBeFocused()
    await expect(y).toHaveValue('44')
    await y.fill('45')
    await btn('이동').click()
    await expect(btn('이동')).toHaveAttribute('aria-pressed', 'true')
    await expect(y).toHaveValue('45')
    await z.fill('-2')
    await z.press('Enter')
    await expect(z).toHaveValue('1')
    const bounds = (await z.boundingBox())!
    await w.mouse.move(bounds.x + 10, bounds.y + 10)
    await w.mouse.down()
    await w.mouse.move(bounds.x + 60, bounds.y + 10, { steps: 4 })
    await expect(z).toHaveValue('1.05')
    await w.mouse.up()
    await btn('되돌리기').click()
    await expect(z).toHaveValue('1')
    await btn('다시 하기').click()
    await btn('보관함').click()
    await open()
    await expect(x).toHaveValue('-0.12')
    await expect(y).toHaveValue('45')
    await expect(z).toHaveValue('1.05')
    await btn('눈 잠그기').click()
    await expect(w.locator('.request button').first()).toBeDisabled()
    await btn('얼굴 잠그기').click()
    await expect(x).toBeDisabled()
    await expect(btn('이동')).toBeDisabled()
    await expect(w.locator('.material')).toHaveCount(0)
    await btn('머리 숨기기').click()
    await btn('모두 보이기 · 2').click()
    await expect(x).toBeDisabled()
    await btn('머리 잠금 해제').click()
    await expect(x).toBeEnabled()
    await btn('눈 잠그기').click()
    await btn('얼굴 숨기기').click()
    await btn('보관함').click()
    await open()
    await expect(btn('눈 잠그기')).toBeVisible()
    await expect(btn('얼굴 숨기기')).toBeVisible()
    const selected = w.locator('.parts [aria-current=true]')
    const shift = { modifiers: ['Shift' as const] }
    await btn('눈').click(shift)
    await expect(selected).toHaveCount(2)
    await x.fill('0.2')
    await x.press('Enter')
    await btn('얼굴').click()
    await expect(x).toHaveValue('0.08')
    await btn('되돌리기').click()
    await expect(x).toHaveValue('-0.12')
    await btn('눈').click()
    await expect(x).toHaveValue('0')
    await btn('다시 하기').click()
    await expect(x).toHaveValue('0.2')
    await btn('얼굴').click(shift)
    await btn('받침대').click(shift)
    await expect(selected).toHaveCount(3)
    await btn('받침대').click(shift)
    await btn('눈 잠그기').click()
    await btn('눈').click(shift)
    await expect(selected).toHaveCount(1)
    await expect(x).toHaveValue('0.08')
  } finally {
    await app.close()
  }
})

test('보관함 저장 한도가 차면 가장 오래된 그림부터 지우고 새 그림을 담는다', async ({}, info) => {
  const root = info.outputPath('cache')
  mkdirSync(root, { recursive: true })
  const lib = new Library(root, true)
  try {
    lib.create(created().first)
  } finally {
    lib.close()
  }
  const app = await electron.launch({ args: ['.', '--user-data-dir=' + info.outputPath('profile')] })
  try {
    const w = await app.firstWindow()
    await choose(app, root)
    await w.evaluate(() => {
      localStorage.setItem('thumbnail:newer', '200:' + 'a'.repeat(50000))
      localStorage.setItem('thumbnail:oldest', '100:' + 'b'.repeat(4_949_900))
      localStorage.setItem('preference', 'keep')
    })
    await w.getByRole('button', { name: '보관함 열기' }).click()
    await expect(w.locator('.asset img[src]')).toBeVisible()
    expect(await w.evaluate(() => localStorage.getItem('thumbnail:oldest') === null)).toBe(true)
    expect(await w.evaluate(() => localStorage.getItem('thumbnail:newer')?.length)).toBe(50004)
    expect(await w.evaluate(() => localStorage.getItem('preference'))).toBe('keep')
    const cached = await w.evaluate(() =>
      Object.keys(localStorage).some(
        (k) => k.startsWith('thumbnail:') && localStorage.getItem(k)?.includes('data:image/webp')
      )
    )
    expect(cached).toBe(true)
  } finally {
    await app.close()
  }
})

test('모델과 미리보기를 여러 번 닫아도 WebGL 연결이 쌓이지 않는다', async ({}, info) => {
  const root = info.outputPath('views')
  mkdirSync(root, { recursive: true })
  const lib = new Library(root, true)
  try {
    lib.create(created().first)
  } finally {
    lib.close()
  }
  const app = await electron.launch({ args: ['.', '--user-data-dir=' + info.outputPath('profile')] })
  try {
    const w = await app.firstWindow()
    type Canvas = HTMLCanvasElement & { getContext(kind: string): { isContextLost(): boolean } }
    const warnings: string[] = []
    w.on('console', (m) => {
      if (m.text().includes('Too many active WebGL contexts')) warnings.push(m.text())
    })
    await choose(app, root)
    await w.getByRole('button', { name: '보관함 열기' }).click()
    for (let i = 0; i < 20; i++) {
      await w.locator('.asset').click()
      await expect(w.getByRole('button', { name: 'GLB 저장', exact: true })).toBeEnabled()
      const canvases = await w.locator('section canvas, .frame canvas').elementHandles()
      expect(canvases).toHaveLength(2)
      await w.getByRole('button', { name: '보관함', exact: true }).click()
      await expect(w.locator('.asset')).toBeVisible()
      for (const canvas of canvases) {
        expect(await canvas.evaluate((c) => (c as Canvas).getContext('webgl2').isContextLost())).toBe(true)
        await canvas.dispose()
      }
    }
    await expect(w.locator('.asset img[src]')).toBeVisible()
    expect(warnings).toEqual([])
  } finally {
    await app.close()
  }
})

test('다리 없는 모델 · 통째로 뛰기, 컷 이동과 앞 방향 저장', async ({}, info) => {
  const root = info.outputPath('hop')
  mkdirSync(root, { recursive: true })
  const lib = new Library(root, true)
  try {
    lib.create(created().first)
  } finally {
    lib.close()
  }
  const app = await electron.launch({ args: ['.', '--user-data-dir=' + info.outputPath('profile')] })
  try {
    const w = await app.firstWindow()
    const btn = (name: string) => w.getByRole('button', { name, exact: true })
    await choose(app, root)
    await btn('보관함 열기').click()
    await w.locator('.asset').click()
    await w.locator('.rail').getByRole('button', { name: '통째로 뛰기' }).click()
    await expect(btn('관절')).toHaveCount(0)
    const frame = w.locator('.ticks button').nth(9)
    await frame.click()
    await expect(frame).toHaveAttribute('aria-pressed', 'true')
    await btn('재생').focus()
    await w.keyboard.press('Tab')
    await expect(btn('다음 컷')).toBeFocused()
    await w.keyboard.press('Space')
    await expect(w.locator('.ticks button').nth(10)).toHaveAttribute('aria-pressed', 'true')
    await expect(btn('재생')).toBeVisible()
    await btn('걷기로 쓰기').click()
    await btn('게임 보기').click()
    await w.getByLabel('앞 방향').selectOption('1')
    await btn('보관함').click()
    await w.locator('.asset').click()
    await btn('게임 보기').click()
    await expect(w.getByLabel('앞 방향')).toHaveValue('1')
  } finally {
    await app.close()
  }
})

test('옆뷰 바탕 여러 개를 한 번에 만들고 함께 되돌린다', async ({}, info) => {
  const root = info.outputPath('send')
  mkdirSync(root, { recursive: true })
  const lib = new Library(root, true)
  try {
    const { id } = lib.create(created().first)
    const walk = proposal()
    walk.links = { Part_1: 'Head', Part_2: 'Head', Part_3: 'Body' }
    lib.change({ op: 'walk', id, walk })
  } finally {
    lib.close()
  }
  const app = await electron.launch({ args: ['.', '--user-data-dir=' + info.outputPath('profile')] })
  try {
    const w = await app.firstWindow()
    const btn = (name: string) => w.getByRole('button', { name, exact: true })
    await choose(app, root)
    await btn('보관함 열기').click()
    await w.locator('.asset').click()
    await btn('게임 보기').click()
    await w.getByLabel('시점').selectOption('side')
    await btn('동작').click()
    await btn('＋ 새 동작').click()
    await expect(w.getByRole('checkbox', { name: /^옆뷰용 ·/ })).toBeChecked()
    for (const kind of ['휘두르기', '맞기', '옆뷰 점프']) await w.getByLabel(kind + ' 함께 만들기').check()
    await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 0 })
    await btn('3개 만들기').click()
    const options = w.getByLabel('동작 고르기').locator('button')
    await expect(options).toHaveCount(5)
    await options.filter({ hasText: '공격' }).click()
    const position = w.getByText(/^\d+ \/ 24컷/).first()
    const stopped = await position.innerText()
    await w.keyboard.press('Space')
    await expect(position).not.toHaveText(stopped)
    await w.keyboard.press('Space')
    await expect(w.locator('.pace button[aria-pressed=true]')).toHaveText('보통')
    await expect(w.locator('.pace button')).toHaveCount(3)
    await expect(w.locator('.ticks [data-skipped]')).toHaveCount(8)
    // This model has no hands to measure.
    await expect(w.locator('.reachHint')).toHaveCount(0)
    await btn('확대').click()
    const zoomed = await w.locator('.statusBar b').filter({ hasText: '%' }).textContent()
    await btn('빠르게').click()
    await expect(w.locator('.ticks [data-skipped]')).toHaveCount(14)
    await btn('다음 컷').click()
    await expect(w.locator('.statusBar b').filter({ hasText: '%' })).toHaveText(zoomed!)
    await expect(w.locator('.diamonds [data-skipped]')).toHaveCount(1)
    await btn('되돌리기').click()
    await expect(w.locator('.ticks [data-skipped]')).toHaveCount(8)
    await btn('＋ 새 동작').click()
    await expect(w.getByText('이미 있음')).toHaveCount(3)
    await btn('취소').click()
    await btn('되돌리기').click()
    await btn('＋ 새 동작').click()
    await expect(w.getByText('이미 있음')).toHaveCount(0)
    await btn('옆뷰 점프').click()
    await expect(options).toHaveCount(3)
    await expect(options.last()).toHaveText('점프')
  } finally {
    await app.close()
  }
})

test('보내기 · 첫 방향 대기부터 네 방향 모두 배경이 투명하다', async ({}, info) => {
  const root = info.outputPath('send')
  mkdirSync(root, { recursive: true })
  const lib = new Library(root, true)
  try {
    const { id } = lib.create(created().first)
    const walk = proposal()
    walk.links = { Part_1: 'Head', Part_2: 'Head', Part_3: 'Body' }
    lib.change({ op: 'walk', id, walk })
  } finally {
    lib.close()
  }
  const app = await electron.launch({ args: ['.', '--user-data-dir=' + info.outputPath('profile')] })
  try {
    const w = await app.firstWindow()
    const btn = (name: string) => w.getByRole('button', { name, exact: true })
    await choose(app, root)
    await btn('보관함 열기').click()
    await w.locator('.asset').click()
    await btn('게임 보기').click()
    await btn('대기').click()
    await expect(btn('24')).toBeVisible()
    const frame = w.locator('.sheets canvas').first()
    const width = (await frame.boundingBox())!.width
    await btn('3배').click()
    await expect.poll(async () => (await frame.boundingBox())?.width).toBe(width * 3)
    await expect(w.locator('header').getByRole('button', { name: '게임에 보내기' })).toBeInViewport()
    await btn('기준 정하기').click()
    await expect(btn('게임에 보내기')).toBeEnabled()
    await w.getByLabel('게임 기준').fill('150')
    await expect(btn('게임에 보내기')).toBeDisabled()
    await btn('취소').click()
    await btn('게임에 보내기').click()
    await expect(w.locator('.stats')).toContainText('1판 보냄')
    const exports = join(root, 'exports')
    const dir = join(exports, readdirSync(exports)[0])
    const idle = JSON.parse(readFileSync(join(dir, 'asset.json'), 'utf8')).motions['대기']
    expect(idle.frameCount).toBe(24)
    expect(idle.durations.at(-1)).toBe(100)
    expect(idle.durations.reduce((a: number, b: number) => a + b, 0)).toBe(3000)
    const files = readdirSync(dir).filter((f) => f.endsWith('.png'))
    expect(files).toHaveLength(12)
    const original = files.map((file) => readFileSync(join(dir, file)))
    await btn('모델').click()
    await btn('받침대 잠그기').click()
    await btn('머리 숨기기').click()
    await expect(btn('머리 보이기')).toBeVisible()
    await btn('게임 보기').click()
    await expect(w.getByRole('note')).toContainText('숨긴 부위 2개')
    await btn('게임에 보내기').click()
    await expect(w.locator('.stats')).toContainText('2판 보냄')
    for (const [index, file] of files.entries()) {
      expect(readFileSync(join(dir, file)).equals(original[index]), file).toBe(true)
      const { data } = PNG.sync.read(readFileSync(join(dir, file)))
      // Nearest-neighbour reduction of a multisampled render leaves at most five alpha levels.
      expect(new Set(data.filter((_, i) => i % 4 === 3)).size, file).toBeGreaterThan(5)
      expect(data[3], file).toBe(0)
      expect(
        data.some((v, i) => i % 4 === 3 && v === 255),
        file
      ).toBe(true)
    }
  } finally {
    await app.close()
  }
})

test('마당 바닥 · 색과 명암을 되돌리고 보관함에서 다시 연다', async ({}, info) => {
  const root = info.outputPath('yard')
  mkdirSync(root, { recursive: true })
  const app = await electron.launch({ args: ['.', '--user-data-dir=' + info.outputPath('profile')] })
  try {
    const w = await app.firstWindow()
    const btn = (name: string) => w.getByRole('button', { name, exact: true })
    await choose(app, root)
    await btn('새 보관함 만들기').click()
    await btn('마당 바닥').click()
    await btn('잔디 3').click()
    await btn('흙길 4').click()
    const slider = w.getByRole('slider')
    const box = (await slider.boundingBox())!
    await w.mouse.move(box.x + box.width * 0.73, box.y + box.height / 2)
    await w.mouse.down()
    await w.mouse.move(box.x + 1, box.y + box.height / 2, { steps: 6 })
    await w.mouse.up()
    await expect(slider).toHaveValue('0')
    await btn('되돌리기').click()
    await expect(slider).toHaveValue('12')
    await btn('되돌리기').click()
    await expect(btn('흙길 1')).toHaveAttribute('aria-pressed', 'true')
    await btn('다시 하기').click()
    await btn('다시 하기').click()
    await w.getByRole('checkbox').uncheck()
    await expect(w.getByRole('status')).toHaveText('자동 저장됨')
    await btn('보관함').click()
    await btn('마당 바닥').click()
    await expect(btn('잔디 3')).toHaveAttribute('aria-pressed', 'true')
    await expect(btn('흙길 4')).toHaveAttribute('aria-pressed', 'true')
    await expect(slider).toHaveValue('0')
    await expect(w.getByRole('checkbox')).not.toBeChecked()
    await btn('게임에 보내기').click()
    await expect(w.getByRole('status')).toHaveText('1판 보냄')
  } finally {
    await app.close()
  }
})
