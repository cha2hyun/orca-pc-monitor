// Windows 전체의 카운터를 읽는 PowerShell 스크립트와, 그 프로세스와 주고받는 규칙.
// 이 PC와 SSH 너머의 PC가 같은 스크립트를 쓴다. 한 번 띄워 두고 요청 한 줄마다 답 한 줄을 받으므로
// 묻지 않으면 일하지 않고, 연결이 끊기면 표준 입력이 닫혀 스스로 끝난다.
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { SourceError, type Counters, type FailureKind, type Source } from './source'

const REPLY = '@pc-monitor '
const FAILED = '@pc-monitor-failed'
const REQUEST = 'Read-Counters\n'
const KEEP_OUTPUT = 65_536
const KEEP_ERRORS = 4_096

/**
 * 24H2(빌드 26100) 전의 작업 관리자는 `% Processor Utility`를 보인다. 그 뒤로는 시간 기준으로 바뀌었다.
 * `% Processor Time`은 WSL2를 켠 PC에서 짧고 잦은 실행을 대부분 놓친다. 23H2에서 WSL 안의 /proc/stat이 37%일 때
 * 8%로 나왔고, 하이퍼바이저가 센 실행 시간과 Utility에는 들어 있었다.
 */
const UTILITY_UNTIL = 26_100

// `-Command -`는 줄 단위로 실행하므로 함수는 한 줄이어야 한다. 카운터 이름은 영문이 모든 언어판에서 통한다.
// 컴퓨터 이름은 콘솔 코드 페이지에 깨지지 않도록 문자 코드로 보낸다.
const counter = (category: string, name: string): string =>
  `(New-Object Diagnostics.PerformanceCounter('${category}','${name}','_Total'))`

/** 프로세스의 CPU 시간도 같은 부하를 놓치므로, Utility를 쓸 때는 하이퍼바이저가 센 실행 시간으로 나눈다. */
const READ_WSL_RUN = [
  'if($utility){if(@(Get-Process vmmem* -ErrorAction SilentlyContinue).Count -eq 1){',
  `if(!$hv.whole){$hv.whole=${counter('Hyper-V Hypervisor Logical Processor', '% Total Run Time')};`,
  `$hv.guest=${counter('Hyper-V Hypervisor Virtual Processor', '% Total Run Time')}};`,
  '$run=@{wsl=$hv.guest.NextSample().RawValue;whole=$hv.whole.NextSample().RawValue}}}',
  'else{$run=@{wsl=$vm.TotalProcessorTime.Ticks/[Environment]::ProcessorCount;whole=$cpu.time-$cpu.idle}}'
].join('')

// GPU Engine의 Utilization Percentage는 100ns 단위 누적 실행 시간이다. 같은 프로세스의 연속된
// 두 샘플만 비교하고, 어댑터·물리 GPU·엔진별로 합친 뒤 가장 바쁜 엔진 하나만 남긴다.
// 같은 PowerShell 안에서 한 번에 한 건만 조회한다. 제한 시간을 넘긴 답은 다음 요청 때 버린다.
const READ_GPU = [
  'if(!$gpu.job){$gpu.job=[PowerShell]::Create()',
  "$null=$gpu.job.AddScript({$cat=New-Object Diagnostics.PerformanceCounterCategory('GPU Engine');$cat.ReadCategory()['Utilization Percentage']})}",
  'if($gpu.task){if(!$gpu.task.IsCompleted){return};$null=$gpu.job.EndInvoke($gpu.task);$gpu.task=$null}',
  '$prev=$gpu.last;$gpu.last=$null',
  '$gpu.job.Streams.Error.Clear()',
  '$gpu.task=$gpu.job.BeginInvoke()',
  '$budget=$gpu.budget;$gpu.budget=500',
  'if(!$gpu.task.AsyncWaitHandle.WaitOne($budget)){return}',
  '$data=$gpu.job.EndInvoke($gpu.task)[0];$gpu.task=$null',
  '$gpu.last=$data;if(!$prev){return}',
  '$sums=@{}',
  'foreach($x in $data.Values){$id=$x.InstanceName',
  String.raw`if($id -notmatch '^pid_\d+_(luid_[\da-fx]+_[\da-fx]+_phys_\d+_eng_\d+)_engtype_'){continue}`,
  '$p=$prev[$id];if(!$p){continue}',
  '$dt=$x.Sample.TimeStamp100nSec-$p.Sample.TimeStamp100nSec',
  '$busy=$x.Sample.RawValue-$p.Sample.RawValue',
  'if($dt -gt 0 -and $busy -ge 0){$sums[$Matches[1]]+=100.0*$busy/$dt}}',
  'if($sums.Count){[math]::Min(100.0,($sums.Values|Measure-Object -Maximum).Maximum)}'
].join(';')

const READ_COUNTERS = [
  '$pct=Read-Gpu',
  '$s=$counter.NextSample()',
  'if($utility){$cpu=@{utility=$s.RawValue;base=$s.BaseValue}}else{$cpu=@{idle=$s.RawValue;time=$s.TimeStamp100nSec-$start}}',
  '$wsl=$null',
  '$vm=Get-Process vmmemWSL -ErrorAction SilentlyContinue|Select-Object -First 1',
  `if($vm){$run=$null;try{${READ_WSL_RUN}}catch{$hv.Clear()};$wsl=@{run=$run;memory=$vm.WorkingSet64}}`,
  '$r=@{name=[int[]][char[]][Environment]::MachineName;cpu=$cpu;gpu=$pct;total=$ram.TotalPhysicalMemory;free=$ram.AvailablePhysicalMemory;wsl=$wsl}',
  `'${REPLY}'+($r|ConvertTo-Json -Compress -Depth 4)`
].join(';')

export const PROBE_SCRIPT = [
  "$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'",
  'Add-Type -AssemblyName Microsoft.VisualBasic',
  '$counter=$null;$hv=@{}',
  `if([Environment]::OSVersion.Version.Build -lt ${UTILITY_UNTIL}){try{$counter=${counter('Processor Information', '% Processor Utility')}}catch{}}`,
  '$utility=[bool]$counter',
  `if(!$utility){$counter=${counter('Processor Information', '% Processor Time')}}`,
  '$ram=New-Object Microsoft.VisualBasic.Devices.ComputerInfo',
  '$start=$counter.NextSample().TimeStamp100nSec',
  '$gpu=@{budget=3500}',
  `function Read-Gpu{try{${READ_GPU}}catch{if($gpu.job){$gpu.job.Dispose()};$gpu.Clear();$gpu.budget=500}}`,
  `function Read-Counters{try{${READ_COUNTERS}}catch{'${FAILED}'}}`,
  ''
].join('\n')

export type ExplainExit = (code: number | null, errors: string) => FailureKind

export function probeSource(child: ChildProcessWithoutNullStreams, explain: ExplainExit): Source {
  let output = ''
  let errors = ''
  let ended: SourceError | null = null
  let waiting: { resolve(counters: Counters): void; reject(error: SourceError): void } | null = null

  const end = (kind: FailureKind): void => {
    ended ??= new SourceError(kind)
    waiting?.reject(ended)
    waiting = null
  }
  const receive = (line: string): void => {
    // 원격 셸의 인사말처럼 우리가 묻지 않은 줄은 건너뛴다.
    const counters = line.startsWith(REPLY) ? parseReply(line.slice(REPLY.length)) : null
    if (counters) {
      waiting?.resolve(counters)
      waiting = null
    } else if (line.startsWith(REPLY) || line.startsWith(FAILED)) {
      end('probe')
    }
  }

  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    const lines = (output + chunk).split('\n')
    output = (lines.pop() ?? '').slice(-KEEP_OUTPUT)
    lines.forEach(receive)
  })
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk: string) => {
    errors = (errors + chunk).slice(-KEEP_ERRORS)
  })
  // 끊긴 파이프에 쓴 오류는 곧이어 오는 close가 이유와 함께 알린다.
  child.stdin.on('error', () => undefined)
  child.on('error', (error: NodeJS.ErrnoException) => end(error.code === 'ENOENT' ? 'no-program' : 'probe'))
  child.on('close', (code) => end(explain(code, errors)))
  child.stdin.write(PROBE_SCRIPT)

  return {
    sample: () =>
      new Promise((resolve, reject) => {
        if (ended) {
          reject(ended)
          return
        }
        waiting = { resolve, reject }
        child.stdin.write(REQUEST)
      }),
    // 멈춰 버린 ssh는 보통의 종료 신호를 받지 못한다. 저쪽은 연결이 닫히면 스스로 끝난다.
    close: () => void child.kill('SIGKILL')
  }
}

/** 형식이 하나라도 어긋나면 null. 이상한 값을 그럴듯한 숫자로 보이지 않는다. */
export function parseReply(json: string): Counters | null {
  let reply: Record<string, unknown>
  try {
    reply = JSON.parse(json)
  } catch {
    return null
  }
  const { name, total, free } = reply
  const cpu = parseCpu(reply.cpu)
  if (!cpu || !isCount(total) || !isCount(free) || total === 0 || free > total) {
    return null
  }
  return {
    computer: Array.isArray(name) && name.every(isCount) ? String.fromCharCode(...name) : '',
    cpu,
    gpu: isCount(reply.gpu) && reply.gpu <= 100 ? reply.gpu : null,
    memory: { used: total - free, total },
    wsl: parseWsl(reply.wsl)
  }
}

function parseCpu(value: unknown): Counters['cpu'] | null {
  const { utility, base, idle, time } = (value ?? {}) as Record<string, unknown>
  if (isCount(utility) && isCount(base)) {
    // 누적값의 차이를 base의 차이로 나누면 곧바로 %가 된다. 터보 부스트로 100을 넘는 값은 작업 관리자처럼 100으로 보인다.
    return { busy: utility / 100, total: base, wraps: true }
  }
  return isCount(idle) && isCount(time) ? { busy: time - idle, total: time, wraps: false } : null
}

function parseWsl(value: unknown): Counters['wsl'] {
  const { run, memory } = (value ?? {}) as Record<string, unknown>
  const { wsl, whole } = (run ?? {}) as Record<string, unknown>
  // 시간 기준의 whole은 측정을 시작한 때부터 센 시간에서 부팅 뒤의 쉰 시간을 빼므로 보통 음수다. 차이만 쓴다.
  return isCount(memory) ? { run: isCount(wsl) && typeof whole === 'number' ? { wsl, whole } : null, memory } : null
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}
