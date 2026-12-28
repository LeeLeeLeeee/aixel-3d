import { test, expect } from '@playwright/test'
import { _electron as electron, type ElectronApplication } from 'playwright'
import { PNG } from 'pngjs'
import { resolve, join } from 'node:path'
import { mkdirSync, readFileSync, copyFileSync } from 'node:fs'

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
  const launch = (profile: string) => electron.launch({ args: ['.', '--user-data-dir=' + info.outputPath(profile)] })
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
      await button('GLB 열기').click()
      await expect(button('GLB 저장')).toBeEnabled()
    }

    await choose(app, root)
    await button('새 보관함 만들기').click()
    await load('lantern')
    await select(480, 277)
    const label = () => w.getByLabel('부위 이름')
    await expect(label()).toHaveValue('sea.003')
    await label().click()
    await label().fill('등갓')
    await label().press('Enter')
    await expect(w.locator('.parts option:checked')).toHaveText('등갓')
    await button('되돌리기').click()
    await expect(label()).toHaveValue('sea.003')
    await button('다시 하기').click()
    await expect(label()).toHaveValue('등갓')
    await expect(w.locator('.parts button')).toHaveText('등갓')
    await shot('outline')
    await w.locator('.parts').click()
    await shot('names')
    await w.keyboard.press('Escape')
    const preview = async (name: string) => {
      const path = info.outputPath(name + '.png')
      const image = await w.locator('.frame canvas').screenshot({ path, animations: 'disabled' })
      return PNG.sync.read(image).data
    }
    const camera = await preview('before')
    await w.mouse.move(500, 450)
    await w.mouse.down()
    await w.mouse.move(810, 420, { steps: 5 })
    await w.mouse.up()
    expect((await preview('rotated')).equals(camera)).toBe(true)
    await button('시점 초기화').click()
    await button('#e35037').click()
    await expect(button('#e35037')).toHaveAttribute('aria-pressed', 'true')
    expect((await preview('painted')).equals(camera)).toBe(false)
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
    await button('1판 남기기').click()
    await button('#8d77d4').click()
    await expect(button('#8d77d4')).toHaveAttribute('aria-pressed', 'true')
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
    await select(480, 277)
    await expect(roughness()).toHaveValue(changed)
    await expect(button('#e35037')).toHaveAttribute('aria-pressed', 'true')
    await expect(label()).toHaveValue('등갓')
    await app.evaluate(({ dialog, ipcMain }, path) => {
      Object.defineProperty(dialog, 'showSaveDialog', {
        configurable: true,
        value: () =>
          new Promise((done) => ipcMain.once('finish-choice', () => done({ canceled: false, filePath: path })))
      })
    }, resolve('tests/fixtures/lantern.glb'))
    await button('GLB 저장').click()
    await expect(w.locator('header .primary')).toBeDisabled()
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
    await select(480, 225)
    await label().fill('모자 띠')
    await label().press('Enter')
    await expect(w.locator('.parts option:checked')).toHaveText('모자 띠')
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
