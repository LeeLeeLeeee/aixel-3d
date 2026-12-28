import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, test } from 'vitest'
import { Library } from '../src/core/library'

test('이름과 재질을 함께 복원하고, 되돌린 뒤 새로 편집해도 남긴 판은 유지한다', () => {
  const path = mkdtempSync(join(tmpdir(), 'studio-'))
  const file = join(path, 'lantern.glb')
  copyFileSync('tests/fixtures/lantern.glb', file)
  let lib = new Library(path, true)
  try {
    const { id } = lib.import(file)
    const part = { id, op: 'edit', key: '10:0' } as const
    const value = { label: '등갓', roughness: 0, color: '#010203' }
    lib.change({ ...part, value })
    expect(lib.change({ op: 'version', id }).current).toBe(1)
    expect(lib.change({ op: 'restore', version: 0, id }).edits).toEqual({})
    expect(lib.change({ op: 'undo', id }).current).toBe(1)
    expect(lib.change({ ...part, value: { label: '다른 이름' } }).redo).toBe(false)
    expect(lib.change({ op: 'version', id }).current).toBe(2)
    lib.close()
    lib = new Library(path, false)
    expect(lib.load(id).draft.current).toBe(2)
    expect(lib.change({ op: 'restore', version: 1, id }).edits).toEqual({ [part.key]: value })
    expect(() => lib.change({ op: 'restore', version: 3, id })).toThrow(/해당 판/)
    expect(() => lib.save(id, file)).toThrow(/원본/)
    expect(() => lib.save(id + 1, join(path, 'wrong.glb'))).toThrow(/다시 열어/)
    lib.change({ op: 'restore', id, version: 0 })
    const output = join(path, 'copy.glb')
    lib.save(id, output)
    expect(readFileSync(output).equals(readFileSync(file))).toBe(true)
  } finally {
    lib.close()
    rmSync(path, { recursive: true })
  }
})

test('만들다 멈춘 빈 보관함을 다시 만들고, 이름 표기가 달라도 원본을 지키며, 지워진 보관함에는 저장하지 않는다', () => {
  const path = mkdtempSync(join(tmpdir(), 'studio-'))
  writeFileSync(join(path, 'aixel-3d.sqlite'), '')
  const lib = new Library(path, true)
  try {
    const file = join(path, '등.glb'.normalize('NFD'))
    copyFileSync('tests/fixtures/lantern.glb', file)
    const { id } = lib.import(file)
    const edit = { id, op: 'edit', key: '10:0', value: { roughness: 0 } } as const
    lib.change(edit)
    // Only macOS treats both spellings as one file.
    if (process.platform === 'darwin') {
      expect(() => lib.save(id, join(path, '등.glb'.normalize('NFC')))).toThrow(/원본/)
    }
    rmSync(join(path, 'aixel-3d.sqlite'))
    expect(() => lib.change(edit)).toThrow(/지워져/)
  } finally {
    lib.close()
    rmSync(path, { recursive: true })
  }
})

test('게임의 기준 키는 소수도 읽고, 비어 있으면 시점만 읽는다', () => {
  const root = mkdtempSync(join(tmpdir(), 'studio-'))
  const library = new Library(root, true)
  try {
    const folder = join(root, 'profiles')
    mkdirSync(folder, { recursive: true })
    const game = { schemaVersion: 1, gameId: 'top', version: 1, camera: 'top-down', tileSize: { width: 16 }, screenHeight: 540 }
    for (const referenceHeight of [72.5, null, undefined, 0, -1]) {
      writeFileSync(join(folder, 'top.json'), JSON.stringify({ ...game, referenceHeight }))
      const first = library.games(1)[0]
      expect(first).toMatchObject({ view: 'top-down', screenHeight: 540 })
      expect(first.referenceHeight).toBe(referenceHeight === 72.5 ? 72.5 : undefined)
    }
  } finally {
    library.close()
    rmSync(root, { recursive: true, force: true })
  }
})
