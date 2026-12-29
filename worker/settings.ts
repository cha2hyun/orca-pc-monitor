// 매니페스트에 선언한 설정과 패널 입력란을 잇는다. 둘 다 parseForm 하나로 검사한다.
import { parseInteger } from '../src/interval'
import type { SettingsForm } from '../src/protocol'

export type Config = {
  /** null이면 내 PC. */
  sshHost: string | null
  /** 지정한 표시 이름. 비어 있으면 측정한 컴퓨터 이름을 쓴다. */
  name: string
  warn: number
  danger: number
}
export type Targets = { local: Config | null; remote: Config | null }
type Parsed = { targets: Targets } & (
  | { ok: true; values: Record<keyof SettingsForm, string | number> }
  | { ok: false; message: string }
)

export function formFromSettings(settings: Record<string, unknown>): SettingsForm {
  const text = (key: keyof SettingsForm): string => String(settings[key] ?? '')
  return {
    target: text('target') || 'local',
    sshHost: text('sshHost'),
    remoteName: text('remoteName'),
    warnPercent: text('warnPercent'),
    dangerPercent: text('dangerPercent')
  }
}

export function parseForm(form: SettingsForm): Parsed {
  const target = form.target === 'remote' || form.target === 'both' ? form.target : 'local'
  const sshHost = form.sshHost.trim()
  const remoteName = form.remoteName.trim()
  const warn = parseInteger(form.warnPercent, 1, 100)
  const danger = parseInteger(form.dangerPercent, 1, 100)
  const targets: Targets = { local: null, remote: null }
  if (warn === null || danger === null) {
    return { ok: false, targets, message: '경고와 위험 기준은 1~100 사이의 숫자로 입력하세요.' }
  }
  // Orca 설정에서 원격 연결을 고치는 중에도 내 PC의 측정은 이어 간다.
  if (target !== 'remote') {
    targets.local = { sshHost: null, name: '', warn, danger }
  }
  if (target !== 'local' && sshHost === '') {
    return { ok: false, targets, message: '원격 PC의 SSH 호스트를 입력하세요.' }
  }
  // 첫 글자가 "-"면 ssh가 옵션으로 읽는다.
  if (target !== 'local' && !/^\w[\w.@-]*$/.test(sshHost)) {
    return { ok: false, targets, message: 'SSH 호스트는 영문, 숫자, . _ - @만 쓸 수 있습니다. 포트 등은 SSH 설정의 별칭에 적으세요.' }
  }
  if (target !== 'local') {
    targets.remote = { sshHost, name: remoteName, warn, danger }
  }
  return {
    ok: true,
    targets,
    values: {
      sshHost,
      remoteName: [...remoteName].slice(0, 20).join(''),
      warnPercent: warn,
      dangerPercent: danger,
      target
    }
  }
}
