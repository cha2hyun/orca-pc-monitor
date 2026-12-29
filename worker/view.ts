// 상태를 상태바 한 줄의 재료, 툴팁, 패널 표로 옮긴다. 지금 재지 못한 값은 숫자로 쓰지 않는다.
import { DEFAULT_DISPLAY, gpuText, ramText, shorten, statusLine, type LineSource, type Usage } from '../src/display'
import type { MonitorView, Tone } from '../src/protocol'
import type { Reading, Status } from './monitor'
import type { Config, Targets } from './settings'
import type { FailureKind } from './source'

/** Orca가 받는 최대 길이. 넘으면 갱신이 통째로 거절되어 옛 문구가 남는다. */
export const TOOLTIP_LIMIT = 256

const FAILURES: Record<FailureKind, { short: string; detail: string }> = {
  offline: { short: 'Offline', detail: 'SSH로 연결하지 못했거나 연결이 끊겼습니다. PC 전원과 네트워크를 확인하세요.' },
  timeout: { short: 'Offline', detail: '제때 응답이 오지 않았습니다. PC가 절전 중이거나 네트워크가 끊겼을 수 있습니다.' },
  'unknown-host': {
    short: 'Offline',
    detail: '호스트 이름을 찾지 못했습니다. VPN 같은 네트워크 연결과 SSH 호스트 설정을 확인하세요.'
  },
  auth: {
    short: '인증 실패',
    detail: 'SSH 키로 로그인하지 못했습니다. 터미널에서 비밀번호 없이 접속되는지 확인하세요.'
  },
  'host-key': {
    short: '호스트 키 확인 필요',
    detail: '이 PC의 호스트 키가 등록되지 않았거나 바뀌었습니다. 터미널에서 직접 접속해 맞는 PC인지 확인하세요.'
  },
  unsupported: {
    short: '지원 안 함',
    detail: 'Windows도, Windows를 부를 수 있는 WSL도 아닙니다. 원격 대상은 Windows PC만 잴 수 있습니다.'
  },
  'no-program': {
    short: '실행 실패',
    detail: '측정에 쓰는 프로그램(ssh 또는 PowerShell)을 찾지 못했습니다.'
  },
  probe: {
    short: '측정 실패',
    detail: '성능 카운터를 읽지 못했습니다. PowerShell 제한 정책이나 계정의 성능 카운터 권한을 확인하세요.'
  }
}

function pcName(config: Config, status: Status): string {
  const computer = status.phase === 'online' ? status.reading.computer.trim() : ''
  const fallback = config.sshHost === null ? '내 PC' : config.sshHost.split('@').pop() || '원격 PC'
  return shorten((config.name || computer || fallback).normalize().replace(/\s+/g, ' '))
}

export function describeTargets(
  { local, remote }: Targets,
  problem: string | null,
  localStatus: Status,
  remoteStatus: Status
): MonitorView[] {
  const views: MonitorView[] = []
  const localName = local ? pcName(local, localStatus) : ''
  const remoteName = remote ? pcName(remote, remoteStatus) : '원격 PC'
  // CPU·GPU 100%, RAM 2047.9/2048.0 GB (100%)까지 쓰면 이름에 14자가 남는다.
  const same = (remote !== null || problem !== null) &&
    shorten(localName, 14).toLowerCase() === shorten(remoteName, 14).toLowerCase()
  if (local) {
    const name = same ? shorten(`내 PC · ${localName}`) : localName
    views.push(describe({ ...local, name }, null, localStatus))
  }
  if (remote) {
    const name = same ? shorten(`원격 PC · ${remoteName}`) : remoteName
    views.push(describe({ ...remote, name }, null, remoteStatus))
  } else if (local && problem) {
    views.push(view({ name: '원격 PC', remote: true, now: '설정 필요' }, 'accent', [problem], [], problem))
  } else if (!local) {
    views.push(describe(null, problem, remoteStatus))
  }
  if (views.length > 1) {
    for (const item of views) {
      const prefix = item.line.remote ? '원격 PC · ' : '내 PC · '
      if (!item.tooltip.startsWith(prefix)) {
        item.tooltip = shorten(prefix + item.tooltip, TOOLTIP_LIMIT)
      }
    }
  }
  return views
}

export function describe(config: Config | null, problem: string | null, status: Status): MonitorView {
  if (!config) {
    const lead = problem ?? '설정을 읽는 중입니다.'
    const line = { name: 'PC 모니터', remote: null, now: '설정 필요' }
    return view(line, 'accent', [lead, '클릭: 설정 열기'], [], problem)
  }
  const { name } = config
  const remote = config.sshHost !== null
  const target = { label: '대상', value: config.sshHost === null ? name : `${name} (SSH: ${config.sshHost})` }
  if (status.phase === 'measuring') {
    const now = `${remote ? '연결' : '측정'} 중…`
    return view({ name, remote, now }, 'neutral', [`${name}의 첫 값을 기다리는 중`], [target], null)
  }
  if (status.phase === 'failed') {
    const { short, detail } = FAILURES[status.kind]
    const last = status.lastSuccess === null ? '없음' : clock(status.lastSuccess)
    return view(
      { name, remote, now: short },
      'warning',
      [`${name}: ${detail}`, `마지막 측정 ${last}`, `${Math.round(status.retryIn / 1_000)}초 뒤 다시 시도`],
      [target, { label: '마지막 측정', value: last }],
      detail
    )
  }
  return online(config, target, status.reading)
}

function online(config: Config, target: MonitorView['details'][number], reading: Reading): MonitorView {
  const usage: Usage = {
    cpu: Math.round(reading.cpu),
    gpu: reading.gpu === null ? null : Math.round(reading.gpu),
    ram: Math.round((100 * reading.memory.used) / reading.memory.total),
    used: gigabytes(reading.memory.used),
    total: gigabytes(reading.memory.total)
  }
  const cpu = `${usage.cpu}%`
  const gpu = usage.gpu === null ? '측정 불가' : gpuText(usage.gpu)
  const ram = ramText(usage, 'full')
  const wsl =
    reading.wsl &&
    [reading.wsl.cpu === null ? '' : `CPU ${Math.round(reading.wsl.cpu)}%`, `RAM ${gigabytes(reading.wsl.memory)} GB`]
      .filter(Boolean)
      .join(' · ')
  const computer = reading.computer && reading.computer !== config.name ? ` (${shorten(reading.computer, 64)})` : ''
  return view(
    { name: config.name, remote: config.sshHost !== null, now: usage },
    toneOf(Math.max(usage.cpu, usage.ram), config),
    [
      `${config.name}${computer} 전체`,
      `CPU ${cpu}`,
      `GPU ${gpu}`,
      `RAM ${ram}`,
      ...(wsl ? [`그중 WSL ${wsl}`] : []),
      `${clock(reading.at)} 측정`
    ],
    [
      target,
      { label: '컴퓨터 이름', value: reading.computer || '알 수 없음' },
      { label: '전체 CPU', value: cpu },
      { label: 'GPU 사용률', value: gpu },
      { label: '전체 RAM', value: ram },
      ...(wsl ? [{ label: '그중 WSL', value: wsl }] : []),
      { label: '측정 시각', value: clock(reading.at) }
    ],
    null
  )
}

/** 화면에 보이는 반올림한 값으로 정한다. 80%로 보이는데 경고색이 아니면 어긋나 보인다. */
function toneOf(highest: number, { warn, danger }: Config): Tone {
  return highest >= danger ? 'danger' : highest >= warn ? 'warning' : 'neutral'
}

function view(
  line: LineSource,
  tone: Tone,
  tooltip: string[],
  details: MonitorView['details'],
  problem: string | null
): MonitorView {
  return {
    text: statusLine(line, DEFAULT_DISPLAY)[0].text,
    line,
    tone,
    tooltip: shorten(tooltip.join(' · '), TOOLTIP_LIMIT),
    details,
    problem
  }
}

/** Windows 작업 관리자와 macOS가 GB로 적는 1024³ 단위. */
function gigabytes(bytes: number): string {
  return (bytes / 1_024 ** 3).toFixed(1)
}

function clock(at: number): string {
  const date = new Date(at)
  const two = (value: number): string => String(value).padStart(2, '0')
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(two).join(':')
  const today = new Date().toDateString() === date.toDateString()
  return today ? time : `${two(date.getMonth() + 1)}-${two(date.getDate())} ${time}`
}
