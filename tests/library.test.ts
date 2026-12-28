import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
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
