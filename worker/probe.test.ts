import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { assert, test } from 'orca/testing'
import { compare } from './monitor'
import { parseReply, PROBE_SCRIPT, probeSource } from './probe'
import type { SourceError } from './source'

const GB = 1_024 ** 3
const reply = (change: object = {}): string =>
  JSON.stringify({
    name: [...'PC-1'].map((letter) => letter.charCodeAt(0)),
    cpu: { idle: 700, time: 1_000 },
    total: 64 * GB,
    free: 40 * GB,
    wsl: { run: { wsl: 50, whole: 300 }, memory: 8 * GB },
    ...change
  })

function fakeProcess() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: () => child.emit('close', null)
  })
  return child
}
const open = (child = fakeProcess()) => ({
  child,
  source: probeSource(child as never, (code, errors) => (code === 255 && errors.includes('denied') ? 'auth' : 'offline'))
})
const kindOf = (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => 'ok',
    (error: SourceError) => error.kind
  )

test('쉬는 시간의 증가분으로 사용 시간을, 남은 메모리로 사용량을 낸다', () => {
  assert.deepEqual(parseReply(reply()), {
    computer: 'PC-1',
    cpu: { busy: 300, total: 1_000, wraps: false },
    gpu: null,
    memory: { used: 24 * GB, total: 64 * GB },
    wsl: { run: { wsl: 50, whole: 300 }, memory: 8 * GB }
  })
})

test('작업 관리자와 같은 카운터가 있으면 그 누적값의 비율이 그대로 사용률이다', () => {
  assert.deepEqual(parseReply(reply({ cpu: { utility: 7_000, base: 200 } }))?.cpu, { busy: 70, total: 200, wraps: true })
  // WSL 부하 5초를 실제로 잰 값. 같은 구간의 % Processor Time은 7%였다.
  const from = parseReply(reply({ cpu: { utility: 1_000_000_000, base: 4_294_000_000 } }))!
  const to = parseReply(reply({ cpu: { utility: 1_220_000_000, base: 2_154_704 } }))!
  assert.equal(Math.round(compare({ at: 0, counters: from }, { at: 5_000, counters: to }).cpu), 70)
})

test('시간 기준에서는 전체 실행 시간이 음수여도 WSL 몫을 낸다', () => {
  const sample = (idle: number, time: number, wsl: number) => ({
    at: 0,
    counters: parseReply(reply({ cpu: { idle, time }, wsl: { run: { wsl, whole: time - idle }, memory: GB } }))!
  })
  const { cpu, wsl } = compare(sample(9_000, 100, 500), sample(9_060, 200, 510))
  assert.deepEqual([cpu, wsl?.cpu], [40, 10])
})

test('24H2 전에만 Utility를 쓰고, 그 카운터가 없으면 시간 기준으로 돌아간다', () => {
  const lines = PROBE_SCRIPT.split('\n')
  const at = (part: string): number => lines.findIndex((line) => line.includes(part))
  assert.match(lines[at('% Processor Utility')], /^if\(.*Build -lt 26100\)\{try\{.*\}catch\{\}\}$/)
  assert.match(lines[at('% Processor Time')], /^if\(!\$utility\)/)
  assert.ok(at('% Processor Utility') < at('% Processor Time'))
})

test('한글 컴퓨터 이름을 그대로 읽고, WSL CPU 권한이 없거나 WSL이 없으면 비워 둔다', () => {
  const name = [...'업무-PC'].map((letter) => letter.charCodeAt(0))
  assert.equal(parseReply(reply({ name }))?.computer, '업무-PC')
  assert.deepEqual(parseReply(reply({ wsl: { run: null, memory: GB } }))?.wsl, { run: null, memory: GB })
  assert.equal(parseReply(reply({ wsl: null }))?.wsl, null)
})

test('형식이 어긋난 답은 숫자로 바꾸지 않는다', () => {
  const broken = [{ total: 0 }, { free: 65 * GB }, { cpu: { idle: '700', time: 1_000 } }, { cpu: { idle: 700, time: null } }, { cpu: { utility: 1 } }, { cpu: null }, { total: undefined }]
  for (const change of broken) {
    assert.equal(parseReply(reply(change)), null, JSON.stringify(change))
  }
  assert.equal(parseReply('{'), null)
})

test('셸 인사말을 건너뛰고, 나뉘어 온 답을 이어 붙이며, 물을 때만 읽는다', async () => {
  const { child, source } = open()
  const first = source.sample()
  assert.equal(String(child.stdin.read()), `${PROBE_SCRIPT}Read-Counters\n`)
  const line = `Welcome\r\n@pc-monitor ${reply()}\r\n`
  child.stdout.write(line.slice(0, 40))
  child.stdout.write(line.slice(40))
  assert.equal((await first).computer, 'PC-1')
  const second = source.sample()
  assert.equal(String(child.stdin.read()), 'Read-Counters\n')
  child.stdout.write(`@pc-monitor ${reply({ cpu: { idle: 800, time: 2_000 } })}\n`)
  assert.equal((await second).cpu.busy, 1_200)
})

test('카운터를 못 읽었다는 답과 깨진 답은 측정 실패다', async () => {
  for (const line of ['@pc-monitor-failed\n', '@pc-monitor {"idle":1}\n']) {
    const { child, source } = open()
    const pending = source.sample()
    child.stdout.write(line)
    assert.equal(await kindOf(pending), 'probe')
  }
})

test('프로세스가 끝나면 기다리던 요청과 다음 요청이 같은 이유로 실패한다', async () => {
  const { child, source } = open()
  const pending = source.sample()
  child.stderr.write('Permission denied (publickey).')
  await new Promise((resolve) => setImmediate(resolve))
  child.emit('close', 255)
  assert.equal(await kindOf(pending), 'auth')
  assert.equal(await kindOf(source.sample()), 'auth')
  const missing = open()
  const lost = missing.source.sample()
  missing.child.emit('error', Object.assign(new Error('spawn'), { code: 'ENOENT' }))
  assert.equal(await kindOf(lost), 'no-program')
})

test('스크립트의 함수는 한 줄이고 원격 PC의 상태를 바꾸는 명령이 없다', () => {
  assert.equal(PROBE_SCRIPT.split('\n').filter((line) => line.includes('Read-Counters')).length, 1)
  assert.ok(!/\b(Set|Remove|Stop|Start|Invoke|Out|Restart|New-Item)-/.test(PROBE_SCRIPT.replace('$ErrorActionPreference', '')))
  assert.ok(/^[\x20-\x7e\n]*$/.test(PROBE_SCRIPT))
})

test('Windows GPU 값이 없거나 범위를 벗어나도 CPU와 RAM은 유효하다', () => {
  for (const gpu of [undefined, null, false, '0', -1, 101]) {
    const parsed = parseReply(reply({ gpu }))
    assert.equal(parsed?.gpu, null)
    assert.equal(parsed?.memory.used, 24 * GB)
    assert.equal(parsed?.cpu.busy, 300)
  }
  for (const gpu of [0, 35.5, 100]) {
    assert.equal(parseReply(reply({ gpu }))?.gpu, gpu)
  }
})
