// 설정 패널과 워커가 함께 쓰는 계약.
import type { Display, LineSource } from './display'

export type Tone = 'neutral' | 'accent' | 'warning' | 'danger'

/** 입력란에 보이는 그대로의 문자열. 검사는 워커가 한다. */
export type SettingsForm = {
  target: string
  sshHost: string
  remoteName: string
  warnPercent: string
  dangerPercent: string
}

export type MonitorView = {
  /** 표시 설정과 관계없이 이름과 수치를 모두 적은 문구. */
  text: string
  /** 상태바 한 줄의 재료. display.ts의 statusLine이 표시 설정과 합친다. */
  line: LineSource
  tone: Tone
  tooltip: string
  details: { label: string; value: string }[]
  problem: string | null
}

export type MonitorState = {
  /** 측정 대상만 내 PC, 원격 PC 순으로 보낸다. */
  views: MonitorView[]
  form: SettingsForm
  display: Display
  /** 새로고침 간격(초) */
  interval: number
}

export type Outcome = { ok: true } | { ok: false; message: string }

declare module 'orca' {
  interface PluginRequests {
    'monitor.state': { input: undefined; output: MonitorState }
    'monitor.reconnect': { input: undefined; output: Outcome }
    'monitor.saveSettings': { input: SettingsForm; output: Outcome }
    /** 새로고침 간격(초)만 쓴다. 입력란의 글자 그대로 받아 워커가 검사한다. */
    'monitor.saveInterval': { input: string; output: Outcome }
    /** 표시 설정만 쓴다. 연결과 기준은 읽지도 바꾸지도 않는다. */
    'monitor.saveDisplay': { input: Display; output: Outcome }
  }
  interface PluginPanelEvents {
    'monitor.changed': MonitorState
  }
}
