import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, assert, beforeEach, mockHost, mountWorker, test, type TestWorker } from 'orca/testing'
import { DEFAULT_DISPLAY, PRESETS } from '../src/display'
import type { MonitorState } from '../src/protocol'
import * as main from './main'
import { remoteSource } from './remote'
import { SourceError, type Source } from './source'

// 실제 Orca는 매니페스트 기본값을 합쳐 주지만 모의 호스트는 그러지 않는다.
const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'))
type Settings = Record<string, string | number | boolean>
const DEFAULTS: Settings = Object.fromEntries(
  manifest.contributes.settings.map((setting: { key: string; default: Settings[string] }) => [setting.key, setting.default])
)
const REMOTE = { ...DEFAULTS, target: 'remote', sshHost: 'my-pc', remoteName: '작업용 PC' }

// PATH에 놓는 가짜 ssh. 요청마다 CPU 40%, GPU 27%, RAM 85%인 PC처럼 답하거나, 정한 오류로 끝난다.
const FAKE_SSH = `#!${process.execPath}
const { appendFileSync, existsSync } = require('node:fs')
appendFileSync(__dirname + '/calls', process.argv.slice(2).join(' ') + '\\n')
if (existsSync(__dirname + '/down')) {
  process.stderr.write('ssh: connect to host my-pc port 22: Connection refused')
  process.exit(255)
}
let reads = 0
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  if (line !== 'Read-Counters') return
  reads += 1
  appendFileSync(__dirname + '/reads', '.')
  const wsl = { run: { wsl: reads * 10, whole: reads * 40 }, memory: 8 * 2 ** 30 }
  const reply = { name: [80, 67], cpu: { utility: reads * 4000, base: reads * 100 }, gpu: 27, total: 100 * 2 ** 30, free: 15 * 2 ** 30, wsl }
  console.log('@pc-monitor ' + JSON.stringify(reply))
})
`
const posix = process.platform !== 'win32'
const path = process.env.PATH
let folder: string
let worker: TestWorker | undefined

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'pc-monitor-test-'))
  writeFileSync(join(folder, 'ssh'), FAKE_SSH)
  chmodSync(join(folder, 'ssh'), 0o755)
  // 진짜 ssh와 설정 패널을 여는 진짜 Orca CLI가 테스트에서 실행되지 않게 한다.
  process.env.PATH = folder
  process.env.ORCA_APP_RESOURCES_PATH = '/nonexistent'
})
afterEach(async () => {
  await worker?.deactivate()
  worker = undefined
  process.env.PATH = path
  rmSync(folder, { recursive: true, force: true })
})

function fakePc(computer = '노트북', cpu = 12): Source {
  let reads = 0
  return {
    async sample() {
      reads += 1
      return {
        computer,
        cpu: { busy: reads * cpu, total: reads * 100, wraps: false },
        gpu: cpu === 12 ? 32 : 47,
        memory: { used: 8 * 2 ** 30, total: 16 * 2 ** 30 },
        wsl: null
      }
    },
    close() {}
  }
}

async function start(settings: Settings, local = () => fakePc(), remote = remoteSource): Promise<TestWorker> {
  const host = mockHost({ capabilities: ['settings:own'], settings })
  worker = await mountWorker({ default: (orca) => main.default(orca, { local, remote }), deactivate: main.deactivate }, { host })
  return worker
}
type Item = { id: string; text: string; tone: string; tooltip: string; icon?: string; visible?: boolean }
const sent = (): Item[] => worker!.host.callsOf('statusBar.update') as Item[]
const updates = (): Item[] => sent().filter((item) => item.text !== undefined)
/** 보낸 갱신을 Orca처럼 항목마다 겹쳐, 지금 상태바에 보이는 항목만 왼쪽부터 돌려준다. */
function bar(): Item[] {
  const items = new Map<string, Item>(manifest.contributes.statusBarItems.map((item: Item) => [item.id, item]))
  for (const update of sent()) {
    items.set(update.id, { ...items.get(update.id)!, ...update })
  }
  return [...items.values()].filter(({ visible, text, icon }) => visible !== false && (text || icon))
}
const drawnBar = (): string[] => bar().map(({ icon, text }) => [icon && `[${icon}]`, text].filter(Boolean).join(' '))
const saved = (): Settings => (worker!.host.data() as { settings: Settings }).settings
const preset = (id: string) => ({ ...DEFAULT_DISPLAY, ...PRESETS.find((candidate) => candidate.id === id)?.display })
const settle = () => new Promise((resolve) => setTimeout(resolve, 800))
async function until(pattern: RegExp): Promise<Item> {
  for (const limit = Date.now() + 8_000; Date.now() < limit; ) {
    const last = bar()[0]
    if (last && pattern.test(bar().map(({ text }) => text).join(' '))) {
      return last
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error(`${pattern}가 나오지 않음: ${JSON.stringify(updates().map(({ text }) => text))}`)
}
const calls = (): string[] => readFileSync(join(folder, 'calls'), 'utf8').trim().split('\n')
const state = (): Promise<MonitorState> => worker!.request('monitor.state')

test('처음 켜면 내 PC만 재어 컴퓨터 이름과 함께 상태바에 그린다', async () => {
  await start(DEFAULTS)
  const item = await until(/CPU \d+% · GPU \d+% · RAM [\d.]+\/[\d.]+ GB \(\d+%\)$/)
  assert.equal(item.text, '노트북 CPU 12% · GPU 32% · RAM 8.0/16.0 GB (50%)')
  assert.throws(calls)
  assert.deepEqual(worker!.refusals, [])
})

if (posix) {
  test('원격 PC를 고르면 이름, 전체 수치, 경고색, WSL 몫을 그리고 연결 하나로 잰다', async () => {
    await start(REMOTE)
    const item = await until(/CPU/)
    assert.equal(item.text, '작업용 PC CPU 40% · GPU 27% · RAM 85.0/100.0 GB (85%)')
    assert.equal(item.tone, 'warning')
    assert.match(item.tooltip, /그중 WSL CPU 10% · RAM 8\.0 GB/)
    assert.equal(calls().length, 1)
  })

  test('연결이 안 되면 Offline으로 바꾸고, PC가 돌아오면 저절로 다시 잰다', async () => {
    writeFileSync(join(folder, 'down'), '')
    await start(REMOTE)
    assert.equal((await until(/Offline/)).text, '작업용 PC Offline')
    rmSync(join(folder, 'down'))
    await until(/CPU 40%/)
  })

  test('패널에서 대상을 바꾸면 저장하고, 새 이름으로 이전 대상의 수치를 보이지 않는다', async () => {
    await start(REMOTE)
    await until(/CPU/)
    const { form } = await state()
    const seen = updates().length
    assert.deepEqual(await worker!.request('monitor.saveSettings', { ...form, sshHost: 'other-pc', remoteName: '' }), { ok: true })
    assert.equal(updates()[seen].text, 'other-pc 연결 중…')
    await until(/^PC CPU/)
    assert.equal(saved().sshHost, 'other-pc')
    assert.equal(calls().length, 2)
  })

  test('기준만 바꾸면 다시 연결하지 않고 바로 색을 바꾼다', async () => {
    await start(REMOTE)
    await until(/CPU/)
    const { form } = await state()
    await worker!.request('monitor.saveSettings', { ...form, dangerPercent: '85' })
    assert.equal(bar()[0].tone, 'danger')
    assert.equal(calls().length, 1)
  })

  test('1.0에서 업데이트하면 표시와 연결, 기준, 주기가 그대로다', async () => {
    const before = { target: 'remote', sshHost: 'my-pc', remoteName: '작업용 PC', intervalSeconds: 7, warnPercent: 86, dangerPercent: 95 }
    await start(before)
    const item = await until(/CPU/)
    assert.deepEqual(drawnBar(), ['[activity] 작업용 PC CPU 40% · GPU 27% · RAM 85.0/100.0 GB (85%)'])
    assert.equal(item.tone, 'neutral')
    const { form, display, interval } = await state()
    assert.deepEqual(display, DEFAULT_DISPLAY)
    const { intervalSeconds, ...connection } = before
    assert.deepEqual(form, { ...connection, warnPercent: '86', dangerPercent: '95' })
    assert.equal(interval, intervalSeconds)
    assert.deepEqual(saved(), before)
  })

  test('표시를 바꾸면 다시 연결하지 않고 바로 그리며, 연결값은 건드리지 않고 다시 켜도 남는다', async () => {
    const before = { ...REMOTE, intervalSeconds: 7, warnPercent: 70, dangerPercent: 95 }
    await start(before)
    const { tooltip } = await until(/CPU/)
    assert.deepEqual(await worker!.request('monitor.saveDisplay', preset('icons')), { ok: true })
    assert.deepEqual(drawnBar(), ['[database]', '[gauge] 40% · GPU 27%', '[layers] 85.0/100.0 GB (85%)'])
    assert.deepEqual(bar().map((item) => [item.tone, item.tooltip]), Array(3).fill(['warning', tooltip]))
    assert.deepEqual(saved(), { ...before, ...preset('icons'), showGpu: 'on' })

    await worker!.request('monitor.saveDisplay', preset('cpu'))
    assert.deepEqual(drawnBar(), ['CPU 40%'])
    await worker!.request('monitor.saveDisplay', preset('minimal'))
    assert.deepEqual(drawnBar(), ['[database]'])
    assert.match(bar()[0].tooltip, /작업용 PC \(PC\) 전체 · CPU 40% · GPU 27% · RAM 85\.0\/100\.0 GB \(85%\) · 그중 WSL .* 측정$/)
    // 설정 변경 알림이 뒤늦게 다시 읽어도 연결은 그대로다.
    await settle()
    assert.equal(calls().length, 1)
    assert.deepEqual(worker!.refusals, [])

    const kept = saved()
    await worker!.deactivate()
    await start(kept)
    await until(/^$/)
    assert.deepEqual(drawnBar(), ['[database]'])
  })

  test('간격을 바꾸면 기다리던 측정부터 다시 연결하지 않고 적용하고, 다른 설정을 저장해도 남는다', async () => {
    const before = { ...REMOTE, ...preset('compact'), intervalSeconds: 300, warnPercent: 70, dangerPercent: 95 }
    await start(before)
    await until(/CPU/)
    const measured = (): number => readFileSync(join(folder, 'reads'), 'utf8').length
    assert.equal(measured(), 2)
    assert.deepEqual(await worker!.request('monitor.saveInterval', '2'), { ok: true })
    await new Promise((resolve) => setTimeout(resolve, 2_500))
    assert.equal(measured(), 3)
    assert.equal(calls().length, 1)
    assert.deepEqual(saved(), { ...before, intervalSeconds: 2 })
    await worker!.request('monitor.saveSettings', { ...(await state()).form, warnPercent: '75' })
    await worker!.request('monitor.saveDisplay', preset('cpu'))
    assert.equal(saved().intervalSeconds, 2)
    assert.equal((await state()).interval, 2)
  })

  test('최소 표시에서도 끊기면 Offline이라고 적고, 돌아오면 다시 아이콘만 남긴다', async () => {
    writeFileSync(join(folder, 'down'), '')
    await start({ ...REMOTE, ...preset('minimal') })
    const item = await until(/Offline/)
    assert.deepEqual(drawnBar(), ['[database] Offline'])
    assert.equal(item.tone, 'warning')
    assert.match(item.tooltip, /^작업용 PC: SSH로 .*다시 시도$/)
    rmSync(join(folder, 'down'))
    await until(/^$/)
    assert.deepEqual(drawnBar(), ['[database]'])
    assert.match(bar()[0].tooltip, /CPU 40%/)
  })
}

test('원격을 골랐지만 호스트가 없거나 잘못되면 연결하지 않고 설정하라고 알린다', async () => {
  await start({ ...REMOTE, sshHost: '' })
  assert.deepEqual(drawnBar(), ['[activity] PC 모니터 설정 필요'])
  // 연결 설정이 틀려도 표시는 따로 저장된다.
  assert.deepEqual(await worker!.request('monitor.saveDisplay', preset('cpu')), { ok: true })
  assert.deepEqual(drawnBar(), ['PC 설정 필요'])
  assert.equal(saved().sshHost, '')
  // 간격도 연결 설정과 따로 저장되고, 지원 범위를 벗어나면 저장하지 않는다.
  assert.deepEqual(await worker!.request('monitor.saveInterval', ' 7 '), { ok: true })
  for (const input of ['1', '301', '5.5', '', 'abc']) {
    const refused = await worker!.request('monitor.saveInterval', input)
    assert.match(refused.ok ? '' : refused.message, /2~300/, input)
  }
  assert.equal(saved().intervalSeconds, 7)
  const { form } = await state()
  const outcome = await worker!.request('monitor.saveSettings', { ...form, sshHost: '-oProxyCommand=x' })
  assert.equal(outcome.ok, false)
  assert.throws(calls)
})

test('패널을 열지 못하면 여는 방법을 알려 준다', async () => {
  await start({ ...DEFAULTS, ...preset('icons') })
  await until(/%/)
  assert.match(String(await worker!.command('open-settings')), /오른쪽 사이드바/)
  assert.equal(bar().length, 3)
  assert.ok(bar().every(({ tooltip }) => /오른쪽 사이드바/.test(tooltip)))
})

test('두 PC의 값과 색, 툴팁을 따로 그리고 표시와 대상은 다시 켜도 남는다', async () => {
  let localStarts = 0
  let remoteStarts = 0
  const local = () => {
    localStarts += 1
    return fakePc()
  }
  const remote = () => {
    remoteStarts += 1
    return fakePc('DESKTOP', 92)
  }
  await start({ ...REMOTE, intervalSeconds: 7 }, local, remote)
  await until(/CPU 92%/)
  assert.equal(localStarts, 0)
  const { form } = await state()
  await worker!.request('monitor.saveSettings', { ...form, target: 'both' })
  assert.deepEqual(drawnBar(), ['내 PC 측정 중…', '작업용 PC CPU 92% · GPU 47% · RAM 8.0/16.0 GB (50%)'])
  await until(/CPU 12%/)
  assert.deepEqual(drawnBar(), ['노트북 CPU 12% · GPU 32% · RAM 8.0/16.0 GB (50%)', '작업용 PC CPU 92% · GPU 47% · RAM 8.0/16.0 GB (50%)'])
  assert.deepEqual(bar().map(({ tone }) => tone), ['neutral', 'danger'])
  assert.match(bar()[0].tooltip, /^내 PC · 노트북 전체 · CPU 12%/)
  assert.match(bar()[1].tooltip, /^원격 PC · 작업용 PC \(DESKTOP\) 전체 · CPU 92%/)

  await worker!.request('monitor.saveDisplay', preset('icons'))
  assert.deepEqual(drawnBar(), [
    '[terminal]', '[gauge] 12% · GPU 32%', '[layers] 8.0/16.0 GB (50%)',
    '[database]', '[gauge] 92% · GPU 47%', '[layers] 8.0/16.0 GB (50%)'
  ])
  await worker!.request('monitor.saveDisplay', preset('full'))
  assert.deepEqual(bar().map((item) => item.icon), [undefined, undefined])
  await worker!.request('monitor.saveDisplay', preset('compact'))
  const compact = ['[terminal] CPU 12% · GPU 32% · RAM 50%', '[database] CPU 92% · GPU 47% · RAM 50%']
  assert.deepEqual(drawnBar(), compact)
  assert.deepEqual([localStarts, remoteStarts], [1, 1])
  assert.deepEqual(saved(), { ...REMOTE, target: 'both', ...preset('compact'), showGpu: 'on', intervalSeconds: 7 })
  const kept = saved()
  await worker!.deactivate()
  await start(kept, local, remote)
  await until(/CPU 12%.*CPU 92%/)
  assert.deepEqual(drawnBar(), compact)
  assert.deepEqual(worker!.refusals, [])
})

test('원격이 끊겨도 내 PC는 새 간격대로 갱신하고 원격만 다시 연결한다', async () => {
  let reads = 0
  let attempts = 0
  const local = fakePc()
  const sample = local.sample
  local.sample = () => {
    reads += 1
    return sample()
  }
  const remote = () => {
    attempts += 1
    if (attempts === 1) {
      throw new SourceError('offline')
    }
    return fakePc('DESKTOP', 40)
  }
  await start({ ...REMOTE, target: 'both', intervalSeconds: 300 }, () => local, remote)
  await until(/CPU 12%.*Offline/)
  assert.deepEqual(bar().map(({ tone }) => tone), ['neutral', 'warning'])
  assert.equal(reads, 2)
  await worker!.request('monitor.saveInterval', '2')
  await until(/CPU 12%.*CPU 40%/)
  await settle()
  assert.deepEqual([reads, attempts], [3, 2])
  assert.deepEqual(bar().map(({ tone }) => tone), ['neutral', 'neutral'])
})

test('이전 원격의 늦은 응답을 버리고 내 PC만 선택하면 SSH 연결을 닫고 설정은 남긴다', async () => {
  let answer: () => void = () => undefined
  let closed = 0
  const remote = (host: string) => {
    const pc = fakePc(host, host === 'old' ? 99 : 30)
    if (host === 'old') {
      const sample = pc.sample
      let first = true
      pc.sample = async () => {
        if (!first) {
          await new Promise<void>((resolve) => { answer = resolve })
        }
        first = false
        return sample()
      }
    }
    pc.close = () => { closed += 1 }
    return pc
  }
  await start({ ...REMOTE, target: 'both', sshHost: 'old', remoteName: '' }, () => fakePc(), remote)
  await until(/CPU 12%.*old 연결 중/)
  const form = { ...(await state()).form, sshHost: 'new' }
  await worker!.request('monitor.saveSettings', form)
  answer()
  await until(/CPU 12%.*new CPU 30%/)
  assert.ok(!updates().some(({ text }) => text.includes('99%')))
  await worker!.request('monitor.saveDisplay', preset('cpu'))
  assert.deepEqual(drawnBar(), ['[terminal] CPU 12%', '[database] CPU 30%'])
  await worker!.request('monitor.saveSettings', { ...form, target: 'local' })
  assert.deepEqual(drawnBar(), ['CPU 12%'])
  assert.equal(closed, 2)
  assert.equal(saved().sshHost, 'new')
})

test('둘 다에서 SSH 설정이 비어 있어도 내 PC를 재며 호스트를 채우면 원격만 시작한다', async () => {
  let starts = 0
  await start({ ...REMOTE, target: 'both', sshHost: '' }, () => {
    starts += 1
    return fakePc()
  }, () => fakePc('원격', 35))
  await until(/CPU 12%.*원격 PC 설정 필요/)
  const { form } = await state()
  await worker!.request('monitor.saveSettings', { ...form, sshHost: 'my-pc' })
  await until(/CPU 12%.*CPU 35%/)
  assert.equal(starts, 1)
})

test('기존 간결 표시는 두 PC에 GPU를 추가하고, 직접 끈 뒤 재시작하면 계속 숨긴다', async () => {
  const compact = { ...REMOTE, ...preset('compact'), target: 'both' }
  const { showGpu, ...previous } = compact
  await start(previous, () => fakePc(), () => fakePc('작업용 PC', 92))
  await until(/CPU 12%.*CPU 92%/)
  assert.deepEqual(drawnBar(), ['[terminal] CPU 12% · GPU 32% · RAM 50%', '[database] CPU 92% · GPU 47% · RAM 50%'])
  assert.deepEqual(saved(), previous)
  await worker!.request('monitor.saveDisplay', { ...preset('compact'), showGpu: false })
  const kept = saved()
  assert.deepEqual(kept, { ...previous, showGpu: 'off' })
  await worker!.deactivate()
  await start(kept, () => fakePc(), () => fakePc('작업용 PC', 92))
  await until(/CPU 12%.*CPU 92%/)
  assert.deepEqual(drawnBar(), ['[terminal] CPU 12% · RAM 50%', '[database] CPU 92% · RAM 50%'])
  assert.match(bar()[0].tooltip, /GPU 32%/)
})
