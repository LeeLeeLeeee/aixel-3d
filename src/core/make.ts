import type { BodyKind } from '../shared/modelRequest'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { delimiter, join } from 'node:path'
import { z } from 'zod'
import { prompt, readDesign, type Target } from './design'
import { family } from '../shared/shapes'
import { timing, gestureName, type Gesture } from '../shared/gesture'
import type { Progress } from '../shared/studio'
import { finish } from './materials'

function execute(program: string, args: string[], cwd: string, signal: AbortSignal, progress?: Progress, input?: string) {
  signal.throwIfAborted()
  const ai = input !== undefined
  return new Promise<string>((resolve, reject) => {
    const child = spawn(program, args, { cwd, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] })
    let output = '',
      error = '',
      reason = ''
    function stop() {
      if (!child.pid) return
      try {
        if (process.platform === 'win32') child.kill()
        else process.kill(-child.pid, 'SIGKILL')
      } catch {
        /* already exited */
      }
    }
    const timer = setTimeout(
      () => {
        reason = '시간이 너무 오래 걸려 멈췄습니다.'
        stop()
      },
      ai ? 360000 : 90000
    )
    signal.addEventListener('abort', stop, { once: true })
    child.on('error', () => {
      reason = ai
        ? 'Codex를 설치하고 로그인해 주세요.'
        : 'Blender를 설치한 뒤 다시 만들어 주세요. 기존 모델은 그대로 편집하고 저장할 수 있습니다.'
    })
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (output.length > 2_000_000) {
        reason = '답이 너무 깁니다. 부위를 줄여 주세요.'
        stop()
        return
      }
      if (progress) {
        progress.lastResponse = Date.now()
        if (ai) progress.stage = 'AI가 답하는 중'
      }
      output += chunk
    })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      error = (error + chunk).slice(-2000)
    })
    child.stdin.on('error', () => {})
    child.stdin.end(input)
    child.on('close', (code) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      if (signal.aborted) return reject(new Error('멈췄습니다.'))
      if (reason) return reject(new Error(reason))
      if (!code) return resolve(output)
      if (!ai) return reject(new Error('Blender가 모델을 만들지 못했습니다. 설치 버전과 도형을 확인해 주세요.'))
      reject(
        new Error(
          /quota|usage limit|rate.limit/i.test(error + output)
            ? 'Codex 사용 한도에 닿았습니다. 잠시 후 다시 시도해 주세요.'
            : 'Codex 답을 받지 못했습니다. 로그인과 연결을 확인해 주세요.'
        )
      )
    })
  })
}

// Clean only what the person typed. The fixed instructions contain slashes such as "높이/2".
export function privateText(text: string, user = userInfo().username) {
  const name = new RegExp('(?<![A-Za-z0-9_])' + user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z0-9_])', 'gi')
  return text
    .replaceAll(homedir(), '[개인 폴더]')
    .replace(/(^|[\s"'(])(?:[A-Za-z]:[\\/]|~?\/)[^\s"',)]+/g, '$1[경로]')
    .replace(name, '[사용자]')
}

// Text-only, standalone subset of aixel's codexArgs. No project, tools or file attachments.
const flags = [
  'plugins',
  'apps',
  'hooks',
  'skill_mcp_dependency_install',
  'shell_tool',
  'unified_exec',
  'image_generation'
]
const args = [
  'exec',
  '--json',
  '--skip-git-repo-check',
  '--ephemeral',
  '--ignore-user-config',
  '--no-subagents',
  '--no-read-memories',
  '-c',
  'developer_instructions="이 실행에는 개인 규칙과 개인 스킬을 적용하지 않습니다."',
  '-c',
  'skills.include_instructions=false',
  '-c',
  'model_reasoning_effort="medium"',
  '-c',
  'approval_policy="never"',
  '-c',
  'web_search="disabled"',
  ...flags.flatMap((f) => ['--disable', f]),
  '-s',
  'read-only',
  '--',
  '-'
]
const event = z.object({
  type: z.literal('item.completed'),
  item: z.object({ type: z.literal('agent_message'), text: z.string() })
})

function workspace() {
  return mkdtempSync(process.platform === 'win32' ? join(process.env.TEMP!, 'model-') : '/tmp/model-')
}
async function ask(cwd: string, signal: AbortSignal, instructions: string, progress?: Progress) {
  const output = await execute('codex', args, cwd, signal, progress, instructions)
  if (progress) progress.stage = '답 확인 중'
  let answer = ''
  for (const line of output.split('\n')) {
    if (!line.startsWith('{')) continue
    const parsed = event.safeParse(JSON.parse(line))
    if (parsed.success) answer = parsed.data.item.text
  }
  if (!answer) throw new Error('Codex가 답을 보내지 않았습니다.')
  return answer
}

export async function direct(request: string, current: Gesture, four: boolean, signal: AbortSignal, progress?: Progress) {
  const cwd = workspace()
  try {
    const answer = await ask(
      cwd,
      signal,
      `게임 동작 ${gestureName(four)} 조절. 현재 값 ${JSON.stringify(timing.parse(current))}
prepare 준비, peak 정점, recover 돌아오기는 각각 160~1600ms, 40ms 단위.
reach는 ${four ? '앞발 높이' : '팔을 내미는 정도'} 0~1.2, 0.05 단위. tilt는 고개 ${four ? '들기' : '숙이기'} -15~15도 정수.
요청한 값만 바꾸고 나머지는 유지. 다섯 값이 모두 든 JSON 객체 하나만 출력.
부탁: ${privateText(request)}`,
      progress
    )
    try {
      return { ...current, ...timing.parse(JSON.parse(answer)) }
    } catch {
      throw new Error('동작 값을 읽지 못했습니다. 박자나 자세를 다시 부탁해 주세요.')
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

export async function make(
  request: string,
  script: string,
  signal: AbortSignal,
  target?: Target,
  smooth = true,
  progress?: Progress,
  body?: BodyKind
) {
  const blender = [
    '/Applications/Blender.app/Contents/MacOS/Blender',
    '/opt/homebrew/bin/blender',
    ...(process.env.PATH || '')
      .split(delimiter)
      .filter(Boolean)
      .map((dir) => join(dir, process.platform === 'win32' ? 'blender.exe' : 'blender'))
  ].find((p) => existsSync(p))
  if (!blender)
    throw new Error('Blender를 설치한 뒤 다시 만들어 주세요. 기존 모델은 그대로 편집하고 저장할 수 있습니다.')
  const cwd = workspace()
  try {
    const answer = await ask(cwd, signal, prompt(privateText(request), target, smooth, body), progress)
    const design = readDesign(answer, target)
    const changed = target && family(design.parts, target.id)
    const built = { ...design, parts: design.parts.filter((p) => !changed || changed.has(p.id)) }
    for (const p of built.parts) p.smooth = smooth && (p.smooth ?? true)
    writeFileSync(
      join(cwd, 'parts.json'),
      JSON.stringify(built.parts.map(({ id, shape, profile }) => ({ id, shape, profile })))
    )
    if (progress) progress.stage = '입체 모델 만드는 중'
    await execute(
      blender,
      ['--background', '--factory-startup', '--disable-autoexec', '--python-exit-code', '1', '--python', script],
      cwd,
      signal,
      progress
    )
    if (progress) progress.stage = '모델 확인 중'
    const glb = finish(readFileSync(join(cwd, 'model.glb')), built)
    return { design, glb, request }
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}
