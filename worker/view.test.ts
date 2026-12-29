import { assert, test } from 'orca/testing'
import { TEXT_LIMIT } from '../src/display'
import type { Reading, Status } from './monitor'
import type { Config } from './settings'
import type { FailureKind } from './source'
import { describe, describeTargets, TOOLTIP_LIMIT } from './view'

const GB = 1_024 ** 3
const config: Config = { sshHost: 'my-pc', name: '작업용 PC', warn: 80, danger: 90 }
const online = (change: Partial<Reading> = {}): Status => ({
  phase: 'online',
  reading: {
    at: Date.now(),
    computer: 'EXAMPLE-PC',
    cpu: 23.4,
    gpu: 60.9,
    memory: { used: 24.3 * GB, total: 64 * GB },
    wsl: { cpu: 8.2, memory: 12.5 * GB },
    ...change
  }
})
const memory = (percent: number) => ({ used: percent * GB, total: 100 * GB })

test('대상 이름과 전체 CPU, RAM 사용/전체 GB와 %를 보이고 WSL 몫은 툴팁에 따로 적는다', () => {
  const view = describe(config, null, online())
  assert.equal(view.text, '작업용 PC CPU 23% · GPU 61% · RAM 24.3/64.0 GB (38%)')
  assert.match(view.tooltip, /작업용 PC \(EXAMPLE-PC\) 전체/)
  assert.match(view.tooltip, /그중 WSL CPU 8% · RAM 12\.5 GB/)
  assert.match(describe(config, null, online({ wsl: { cpu: null, memory: GB } })).tooltip, /그중 WSL RAM 1\.0 GB/)
  assert.ok(!describe(config, null, online({ wsl: null })).tooltip.includes('WSL'))
})

test('상태바 한 줄의 재료에는 보이는 그대로의 수치와 로컬·원격 구분이 들어간다', () => {
  const line = { name: '작업용 PC', remote: true, now: { cpu: 23, gpu: 61, ram: 38, used: '24.3', total: '64.0' } }
  assert.deepEqual(describe(config, null, online()).line, line)
  assert.equal(describe({ ...config, sshHost: null }, null, online()).line.remote, false)
  assert.deepEqual(describe(config, null, { phase: 'measuring' }).line.now, '연결 중…')
  assert.deepEqual(describe({ ...config, sshHost: null }, null, { phase: 'measuring' }).line.now, '측정 중…')
})

test('CPU나 RAM 중 높은 쪽이 80% 이상이면 경고, 90% 이상이면 위험이며 보이는 숫자와 맞는다', () => {
  const tone = (cpu: number, ram: number) => describe(config, null, online({ cpu, memory: memory(ram) })).tone
  assert.equal(tone(79.4, 10), 'neutral')
  assert.equal(tone(79.5, 10), 'warning')
  assert.equal(tone(10, 80), 'warning')
  assert.equal(tone(89.6, 10), 'danger')
  assert.equal(tone(10, 95), 'danger')
  assert.equal(describe({ ...config, warn: 95, danger: 99 }, null, online({ cpu: 94 })).tone, 'neutral')
})

test('실패하면 이유를 적고 옛 수치는 어디에도 남기지 않는다', () => {
  const kinds: FailureKind[] = [
    'offline', 'timeout', 'unknown-host', 'auth', 'host-key', 'unsupported', 'no-program', 'probe'
  ]
  for (const kind of kinds) {
    const view = describe(config, null, { phase: 'failed', kind, retryIn: 30_000, lastSuccess: Date.now() })
    assert.ok(view.text.startsWith('작업용 PC '))
    assert.equal(view.tone, 'warning')
    assert.ok(view.problem)
    assert.ok(!/%|GB/.test(JSON.stringify(view)), kind)
  }
  const offline = describe(config, null, { phase: 'failed', kind: 'offline', retryIn: 5_000, lastSuccess: null })
  assert.equal(offline.text, '작업용 PC Offline')
  assert.match(offline.tooltip, /마지막 측정 없음 · 5초 뒤 다시 시도/)
})

test('설정이 없거나 틀리면 측정값 대신 설정하라고 알린다', () => {
  const view = describe(null, '원격 PC의 SSH 호스트를 입력하세요.', online())
  assert.equal(view.text, 'PC 모니터 설정 필요')
  assert.equal(view.tone, 'accent')
  assert.ok(!/%|GB/.test(JSON.stringify(view)))
})

test('가장 긴 이름과 값도 Orca의 길이 제한 안에서 잘리지 않는다', () => {
  const long = { ...config, name: '가'.repeat(20) }
  const view = describe(long, null, online({
    cpu: 100,
    gpu: 100,
    computer: 'W'.repeat(63),
    memory: { used: 2_047.9 * GB, total: 2_048 * GB },
    wsl: { cpu: 100, memory: 2_047.9 * GB }
  }))
  assert.ok(view.text.endsWith('(100%)') && view.text.length <= TEXT_LIMIT)
  assert.ok(view.tooltip.endsWith('측정') && view.tooltip.length <= TOOLTIP_LIMIT)
})

test('표시 이름, 컴퓨터 이름, 접속 전 대체 이름 순으로 쓰고 같은 이름은 줄인 뒤에도 구별한다', () => {
  const local = { ...config, sshHost: null, name: '' }
  const remote = { ...config, name: '' }
  const names = (computer: string, other: string, name = '') =>
    describeTargets({ local, remote: { ...remote, name } }, null, online({ computer }), online({ computer: other }))
      .map(({ line }) => line.name)
  assert.deepEqual(names('노트북', '데스크톱'), ['노트북', '데스크톱'])
  assert.deepEqual(names('노트북', '데스크톱', '작업용 PC'), ['노트북', '작업용 PC'])
  assert.deepEqual(names('', ''), ['내 PC', 'my-pc'])
  assert.deepEqual(names('PC', 'PC'), ['내 PC · PC', '원격 PC · PC'])
  const long = '💻'.repeat(25)
  const pair = names(long + '1', long + '2')
  assert.match(pair[0], /^내 PC · /)
  assert.match(pair[1], /^원격 PC · /)
  assert.ok(pair.every((name) => name.length <= 20 && name.endsWith('…') && !/[\uD800-\uDFFF]/u.test(name)))
})

test('내 PC 측정 실패도 원격 PC의 수치와 경고색에 영향을 주지 않는다', () => {
  const local = { ...config, sshHost: null, name: '' }
  const failed = { phase: 'failed', kind: 'probe', lastSuccess: null, retryIn: 2_000 } as const
  const views = describeTargets({ local, remote: config }, null, failed, online({ cpu: 93 }))
  assert.deepEqual(views.map(({ tone }) => tone), ['warning', 'danger'])
  assert.equal(views[0].text, '내 PC 측정 실패')
  assert.match(views[1].text, /^작업용 PC CPU 93%/)
  assert.equal(views[1].problem, null)
})

test('GPU를 못 재면 다른 값은 남고 GPU 부하는 기존 경고 기준에 영향을 주지 않는다', () => {
  const missing = describe(config, null, online({ gpu: null }))
  assert.match(missing.text, /CPU 23% · GPU — · RAM 24.3/)
  assert.match(missing.tooltip, /GPU 측정 불가/)
  assert.equal(missing.details.find(({ label }) => label === 'GPU 사용률')?.value, '측정 불가')
  const busy = describe(config, null, online({ gpu: 99.9 }))
  assert.equal(busy.tone, 'neutral')
  assert.match(busy.tooltip, /CPU 23% · GPU 100% · RAM/)
  assert.equal(busy.details.find(({ label }) => label === 'GPU 사용률')?.value, '100%')
})
