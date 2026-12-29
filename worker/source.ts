// 컴퓨터 한 대에서 누적 카운터를 읽는 계약. CPU 사용률은 두 번 읽은 차이로 monitor.ts가 계산한다.
export type Counters = {
  computer: string
  /** 단위가 같은 누적값. total이 늘어난 만큼 중 busy가 늘어난 비율이 사용률이다. wraps면 total은 32비트에서 되돌아간다. */
  cpu: { busy: number; total: number; wraps: boolean }
  /** 바이트 */
  /** GPU 사용률(%). 카운터가 없거나 아직 비교할 수 없으면 null. */
  gpu: number | null
  memory: { used: number; total: number }
  /** Windows에서 WSL2 가상머신이 쓰는 몫. run은 CPU가 실행한 누적 시간 중 WSL과 전체이고, 알 수 없으면 null이다. */
  wsl: { run: { wsl: number; whole: number } | null; memory: number } | null
}

export interface Source {
  sample(): Promise<Counters>
  close(): void
}

export type FailureKind =
  | 'offline'
  | 'timeout'
  | 'unknown-host'
  | 'auth'
  | 'host-key'
  | 'unsupported'
  | 'no-program'
  | 'probe'

export class SourceError extends Error {
  constructor(readonly kind: FailureKind) {
    super(kind)
  }
}
