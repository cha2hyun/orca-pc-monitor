import { mock } from 'node:test'
import { afterEach, assert, beforeEach, test } from 'orca/testing'
import { compare, Monitor, type Status } from './monitor'
import { SourceError, type Counters, type FailureKind, type Source } from './source'

const counters = (busy: number, total: number, computer = 'PC', wslBusy: number | null = null): Counters => ({
  computer,
  cpu: { busy, total, wraps: false },
  gpu: null,
  memory: { used: 1, total: 4 },
  wsl: wslBusy === null ? null : { run: { wsl: wslBusy, whole: busy }, memory: 1 }
})

/** 부를 때마다 CPU 25%만큼 늘어나는 컴퓨터. fail을 채우면 그 이유로 실패한다. */
class FakePc implements Source {
  static opened = 0
  closed = false
  fail: FailureKind | null = null
  hang = false
  private reads = 0
  constructor(private readonly computer = 'PC') {
    FakePc.opened += 1
  }
  async sample(): Promise<Counters> {
    if (this.hang) {
      return new Promise(() => undefined)
    }
    if (this.fail) {
      throw new SourceError(this.fail)
    }
    this.reads += 1
    return counters(this.reads * 25, this.reads * 100, this.computer)
  }
  close(): void {
    this.closed = true
  }
}

let monitor: Monitor
let history: Status[]
beforeEach(() => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 })
  FakePc.opened = 0
  history = []
  monitor = new Monitor(() => history.push(monitor.status))
})
afterEach(() => {
  monitor.stop()
  mock.timers.reset()
})
async function pass(ms: number): Promise<void> {
  mock.timers.tick(ms)
  for (let turn = 0; turn < 10; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
}
const phase = (): string => (monitor.status.phase === 'failed' ? monitor.status.kind : monitor.status.phase)
const cpu = (): number | null => (monitor.status.phase === 'online' ? monitor.status.reading.cpu : null)

test('첫 측정만으로는 값을 보이지 않고 1초 뒤 두 번째 측정부터 보인다', async () => {
  monitor.start(() => new FakePc())
  await pass(0)
  assert.equal(phase(), 'measuring')
  await pass(1_000)
  assert.equal(cpu(), 25)
})

test('기본 5초마다 한 번씩만 재고 연결은 하나를 계속 쓴다', async () => {
  const pc = new FakePc()
  let reads = 0
  const sample = pc.sample.bind(pc)
  pc.sample = () => ((reads += 1), sample())
  monitor.start(() => pc)
  await pass(0)
  await pass(1_000)
  assert.equal(reads, 2)
  await pass(4_999)
  assert.equal(reads, 2)
  await pass(1)
  assert.equal(reads, 3)
  assert.equal(FakePc.opened, 1)
})

test('끊기면 옛 값을 지우고 간격을 늘려 가며 다시 연결하며, 돌아오면 저절로 복구한다', async () => {
  let pc = new FakePc()
  let reachable = true
  monitor.start(() => {
    pc = new FakePc()
    pc.fail = reachable ? null : 'offline'
    return pc
  })
  await pass(0)
  await pass(1_000)
  assert.equal(phase(), 'online')
  reachable = false
  pc.fail = 'offline'
  await pass(5_000)
  assert.equal(phase(), 'offline')
  assert.ok(pc.closed)
  const waits: number[] = []
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const wait = monitor.status.phase === 'failed' ? monitor.status.retryIn : 0
    waits.push(wait / 1_000)
    await pass(wait)
  }
  assert.deepEqual(waits, [2, 5, 10, 20, 30])
  reachable = true
  await pass(30_000)
  assert.equal(phase(), 'offline')
  await pass(1_000)
  assert.equal(phase(), 'online')
})

test('답이 없으면 5초 만에 Offline이 되고, 인증 실패는 5분 동안 다시 두드리지 않는다', async () => {
  const pc = new FakePc()
  monitor.start(() => pc)
  await pass(0)
  await pass(1_000)
  pc.hang = true
  await pass(5_000)
  await pass(4_999)
  assert.equal(phase(), 'online')
  await pass(1)
  assert.equal(phase(), 'timeout')

  FakePc.opened = 0
  monitor.start(() => Object.assign(new FakePc(), { fail: 'auth' as const }))
  await pass(0)
  assert.equal(phase(), 'auth')
  await pass(299_000)
  assert.equal(FakePc.opened, 1)
  await pass(1_000)
  assert.equal(FakePc.opened, 2)
})

test('대상을 바꾸면 이전 대상의 값도, 뒤늦게 온 답도 보이지 않는다', async () => {
  const old = new FakePc('OLD')
  let answer: (value: Counters) => void = () => undefined
  monitor.start(() => old)
  await pass(0)
  await pass(1_000)
  old.sample = () => new Promise((resolve) => (answer = resolve))
  await pass(5_000)
  history = []
  monitor.start(() => new FakePc('NEW'))
  assert.equal(phase(), 'measuring')
  assert.ok(old.closed)
  answer(counters(1_000, 1_000, 'OLD'))
  await pass(0)
  await pass(1_000)
  const seen = history.flatMap((status) => (status.phase === 'online' ? [status.reading.computer] : []))
  assert.deepEqual(seen, ['NEW'])
})

test('잠자기에서 깨면 잠든 동안의 평균 대신 새로 잰다', async () => {
  monitor.start(() => new FakePc())
  await pass(0)
  await pass(1_000)
  history = []
  mock.timers.setTime(Date.now() + 3_600_000)
  await pass(0)
  assert.equal(history[0]?.phase, 'measuring')
  await pass(1_000)
  assert.equal(phase(), 'online')
})

test('CPU는 두 측정의 차이로 내고, 멈춘 카운터는 값으로 쓰지 않는다', () => {
  const at = (value: Counters) => ({ at: 0, counters: value })
  assert.equal(compare(at(counters(10, 100)), at(counters(60, 200))).cpu, 50)
  assert.equal(compare(at(counters(10, 100)), at(counters(9, 200))).cpu, 0)
  assert.throws(() => compare(at(counters(10, 100)), at(counters(10, 100))))
})

test('24H2 전 Windows의 누적값은 100을 넘으면 100으로 보이고, 32비트에서 되돌아가도 이어서 센다', () => {
  const at = (busy: number, total: number) => ({ at: 0, counters: { ...counters(busy, total), cpu: { busy, total, wraps: true } } })
  assert.equal(compare(at(0, 100), at(150, 200)).cpu, 100)
  assert.equal(compare(at(10, 2 ** 32 - 60), at(50, 40)).cpu, 40)
})

test('WSL 몫은 전체 사용률을 실행 시간의 비율로 나눈 값이라 전체를 넘지 않는다', () => {
  const at = (busy: number, total: number, run: { wsl: number; whole: number } | null) => ({
    at: 0,
    counters: { ...counters(busy, total), wsl: { run, memory: 1 } }
  })
  const share = (before: { wsl: number; whole: number } | null, after: { wsl: number; whole: number } | null) =>
    compare(at(0, 100, before), at(40, 200, after)).wsl?.cpu
  assert.equal(share({ wsl: 10, whole: 50 }, { wsl: 25, whole: 70 }), 30)
  assert.equal(share({ wsl: 10, whole: 50 }, { wsl: 40, whole: 70 }), 40)
  assert.equal(share({ wsl: 10, whole: 50 }, { wsl: 10, whole: 50 }), 0)
  assert.equal(share({ wsl: 30, whole: 50 }, { wsl: 10, whole: 70 }), null)
  assert.equal(share(null, { wsl: 10, whole: 50 }), null)
  assert.equal(share({ wsl: 10, whole: 50 }, null), null)
  assert.equal(compare({ at: 0, counters: counters(0, 100) }, at(40, 200, { wsl: 1, whole: 2 })).wsl?.cpu, null)
})

test('간격을 바꾸면 기다리던 측정을 앞당기거나 미루고, 이미 지났으면 바로 재며, 연결은 그대로 쓴다', async () => {
  const pc = new FakePc()
  let reads = 0
  const sample = pc.sample.bind(pc)
  pc.sample = () => ((reads += 1), sample())
  monitor.interval = 300_000
  monitor.start(() => pc)
  await pass(0)
  await pass(1_000)
  assert.equal(reads, 2)
  await pass(3_000)
  monitor.interval = 10_000
  await pass(6_999)
  assert.equal(reads, 2)
  await pass(1)
  assert.equal(reads, 3)
  await pass(4_000)
  monitor.interval = 2_000
  await pass(0)
  assert.equal(reads, 4)
  monitor.interval = 60_000
  await pass(59_999)
  assert.equal(reads, 4)
  await pass(1)
  assert.equal(reads, 5)
  assert.ok(history.every((status, index) => status.phase === (index === 0 ? 'measuring' : 'online')))
  assert.equal(FakePc.opened, 1)
})

test('간격을 바꿔도 끊긴 뒤 다시 연결하는 시간은 당겨지지 않는다', async () => {
  monitor.start(() => Object.assign(new FakePc(), { fail: 'auth' as const }))
  await pass(0)
  monitor.interval = 2_000
  await pass(299_000)
  assert.equal(FakePc.opened, 1)
  await pass(1_000)
  assert.equal(FakePc.opened, 2)
})
