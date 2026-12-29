// 대상 하나를 주기적으로 읽는 상태. 화면에는 지금 대상에서 방금 잰 값만 남긴다.
import { SourceError, type Counters, type FailureKind, type Source } from './source'

const SECOND = 1_000
/** 첫 값은 CPU 사용률을 낼 수 없으므로 곧바로 한 번 더 잰다. */
const FIRST_GAP = SECOND
/** 연결하고 PowerShell을 준비하는 시간까지 포함한다. */
const FIRST_TIMEOUT = 25 * SECOND
const TIMEOUT = 5 * SECOND
/** 예정보다 이만큼 늦게 깼으면 잠자기였다. 그 구간의 평균을 지금 값처럼 보이지 않는다. */
const OVERSLEPT = 10 * SECOND
const RETRY_STEPS = [2, 5, 10, 20, 30].map((seconds) => seconds * SECOND)
/** 사람이 고쳐야 하는 실패. 인증을 계속 두드리면 계정이 잠길 수 있다. */
const NEEDS_PERSON = 300 * SECOND
const PERSON_KINDS: readonly FailureKind[] = ['auth', 'host-key', 'unsupported', 'no-program']

export type Reading = {
  at: number
  computer: string
  /** 0~100 */
  cpu: number
  gpu: Counters['gpu']
  memory: Counters['memory']
  wsl: { cpu: number | null; memory: number } | null
}

export type Status =
  | { phase: 'measuring' }
  | { phase: 'online'; reading: Reading }
  | { phase: 'failed'; kind: FailureKind; retryIn: number; lastSuccess: number | null }

type Sample = { at: number; counters: Counters }

export class Monitor {
  status: Status = { phase: 'measuring' }
  private run: AbortController | null = null
  private period = 5 * SECOND
  /** 다음 정기 측정을 기다리는 중이면 그 대기. 재시도 대기는 간격과 상관없으므로 넣지 않는다. */
  private regular: Pause | null = null

  constructor(private readonly changed: () => void) {}

  /** 두 측정 사이의 시간(ms). 연결을 유지한 채 지금 기다리는 측정부터 적용한다. */
  set interval(period: number) {
    if (period !== this.period) {
      this.period = period
      this.regular?.change(period)
    }
  }

  /** 이전 대상의 값과 연결을 버리고 새로 시작한다. */
  start(open: () => Source): void {
    this.stop()
    this.run = new AbortController()
    this.set({ phase: 'measuring' })
    void this.loop(open, this.run.signal)
  }

  stop(): void {
    this.run?.abort()
    this.run = null
    this.regular = null
  }

  private set(status: Status): void {
    this.status = status
    this.changed()
  }

  private async loop(open: () => Source, signal: AbortSignal): Promise<void> {
    let source: Source | null = null
    let previous: Sample | null = null
    let failures = 0
    let lastSuccess: number | null = null
    signal.addEventListener('abort', () => source?.close())

    while (!signal.aborted) {
      let wait = FIRST_GAP
      let regular = false
      try {
        source ??= open()
        const sample = await take(source, previous ? TIMEOUT : FIRST_TIMEOUT, signal)
        if (signal.aborted) {
          return
        }
        if (previous) {
          const reading = compare(previous, sample)
          failures = 0
          lastSuccess = reading.at
          wait = this.period
          regular = true
          this.set({ phase: 'online', reading })
        }
        previous = sample
      } catch (error) {
        // stop의 abort 리스너가 이미 닫은 연결은 다시 닫지 않는다.
        if (signal.aborted) {
          return
        }
        source?.close()
        source = null
        previous = null
        const kind = error instanceof SourceError ? error.kind : 'probe'
        wait = PERSON_KINDS.includes(kind)
          ? NEEDS_PERSON
          : RETRY_STEPS[Math.min(failures, RETRY_STEPS.length - 1)]
        failures += 1
        this.set({ phase: 'failed', kind, retryIn: wait, lastSuccess })
      }
      const pause = new Pause(wait, signal)
      this.regular = regular ? pause : null
      await pause.done
      if (this.regular === pause) {
        this.regular = null
      }
      if (previous && !signal.aborted && Date.now() - pause.endsAt > OVERSLEPT) {
        previous = null
        this.set({ phase: 'measuring' })
      }
    }
  }
}

async function take(source: Source, limit: number, signal: AbortSignal): Promise<Sample> {
  const asked = Date.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  let cancel: () => void
  const late = new Promise<never>((_, reject) => {
    cancel = () => reject(new SourceError('timeout'))
    timer = setTimeout(cancel, limit)
    // 대상 전환 때 sample이 아직 기다리는 중이어도 타이머를 정리한다.
    signal.addEventListener('abort', cancel)
  })
  try {
    const counters = await Promise.race([source.sample(), late])
    // 답을 기다리다 잠들었으면 깨어나 먼저 도착한 답은 잠들기 전의 값이다.
    if (Date.now() - asked > limit) {
      throw new SourceError('timeout')
    }
    return { at: Date.now(), counters }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel!)
  }
}

export function compare(before: Sample, after: Sample): Reading {
  const { computer, cpu, gpu, memory, wsl } = after.counters
  const elapsed = advance(before.counters.cpu.total, cpu.total, cpu.wraps)
  if (!(elapsed > 0)) {
    throw new SourceError('probe')
  }
  const used = percent(cpu.busy - before.counters.cpu.busy, elapsed)
  return {
    at: after.at,
    computer,
    cpu: used,
    gpu,
    memory,
    wsl: wsl && { cpu: wslShare(before.counters.wsl, wsl, used), memory: wsl.memory }
  }
}

/** 전체 사용률 중 WSL의 몫. 비율로 나누므로 전체를 넘거나 전체에 더해지지 않는다. */
function wslShare(before: Counters['wsl'], after: NonNullable<Counters['wsl']>, used: number): number | null {
  if (!before || before.run === null || after.run === null) {
    return null
  }
  const wsl = after.run.wsl - before.run.wsl
  const whole = after.run.whole - before.run.whole
  // WSL이 다시 시작하면 누적값이 줄어든다.
  if (wsl < 0) {
    return null
  }
  return whole > 0 ? used * Math.min(1, wsl / whole) : 0
}

/** 32비트 누적값은 끝까지 차면 0으로 돌아간다. */
function advance(before: number, after: number, wraps: boolean): number {
  return after < before && wraps ? after - before + 2 ** 32 : after - before
}

/** 두 카운터를 읽는 시점이 조금 어긋나 0~100을 살짝 벗어날 수 있다. */
function percent(part: number, whole: number): number {
  return Math.min(100, Math.max(0, (100 * part) / whole))
}

/** 도중에 길이를 바꿀 수 있는 대기. */
class Pause {
  readonly done: Promise<void>
  endsAt: number
  private readonly startedAt = Date.now()
  private timer: ReturnType<typeof setTimeout>
  private finish: () => void = () => undefined

  constructor(duration: number, signal: AbortSignal) {
    this.done = new Promise((resolve) => {
      this.finish = () => {
        clearTimeout(this.timer)
        signal.removeEventListener('abort', this.finish)
        resolve()
      }
    })
    signal.addEventListener('abort', this.finish)
    this.endsAt = this.startedAt + duration
    this.timer = setTimeout(this.finish, duration)
  }

  /** 처음부터 duration이었던 것처럼 바꾼다. 그 시간이 이미 지났으면 곧바로 끝낸다. */
  change(duration: number): void {
    clearTimeout(this.timer)
    this.endsAt = Math.max(Date.now(), this.startedAt + duration)
    this.timer = setTimeout(this.finish, this.endsAt - Date.now())
  }
}
