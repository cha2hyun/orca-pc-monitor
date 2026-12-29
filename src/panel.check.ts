// `orca plugin check`가 그리는 장면. 상태를 흉내 내므로 아무것도 측정하거나 연결하지 않는다.
import { defineCheck } from 'orca/testing'
import { DEFAULT_DISPLAY, PRESETS, type Display } from './display'
import type { MonitorState, MonitorView } from './protocol'

const form = {
  target: 'remote',
  sshHost: 'my-pc',
  remoteName: '작업용 PC',
  warnPercent: '80',
  dangerPercent: '90'
}
const online: MonitorState = {
  views: [{
    text: '작업용 PC CPU 23% · GPU 61% · RAM 54.4/64.0 GB (85%)',
    line: { name: '작업용 PC', remote: true, now: { cpu: 23, gpu: 61, ram: 85, used: '54.4', total: '64.0' } },
    tone: 'warning',
    tooltip: '',
    details: [
      { label: '대상', value: '작업용 PC (SSH: my-pc)' },
      { label: '컴퓨터 이름', value: 'EXAMPLE-PC' },
      { label: '전체 CPU', value: '23%' },
      { label: 'GPU 사용률', value: '61%' },
      { label: '전체 RAM', value: '54.4/64.0 GB (85%)' },
      { label: '그중 WSL', value: 'CPU 8% · RAM 12.5 GB' },
      { label: '측정 시각', value: '15:02:10' }
    ],
    problem: null
  }],
  form,
  display: DEFAULT_DISPLAY,
  interval: 5
}
const offline: MonitorState = {
  views: [{
    text: '작업용 PC Offline',
    line: { name: '작업용 PC', remote: true, now: 'Offline' },
    tone: 'warning',
    tooltip: '',
    details: [
      { label: '대상', value: '작업용 PC (SSH: my-pc)' },
      { label: '마지막 측정', value: '15:02:10' }
    ],
    problem: 'SSH로 연결하지 못했거나 연결이 끊겼습니다. PC 전원과 네트워크를 확인하세요.'
  }],
  form,
  display: DEFAULT_DISPLAY,
  interval: 5
}
const answer = (state: MonitorState) => ({ requests: { 'monitor.state': () => state } })
const shownAs = (display: Partial<Display>) => answer({ ...online, display: { ...DEFAULT_DISPLAY, ...display } })
const presetDisplay = (id: string) => PRESETS.find((candidate) => candidate.id === id)?.display ?? {}
const preset = (id: string) => shownAs(presetDisplay(id))
const local: MonitorView = {
  text: '노트북 CPU 12% · GPU 32% · RAM 8.0/16.0 GB (50%)',
  line: { name: '노트북', remote: false, now: { cpu: 12, gpu: 32, ram: 50, used: '8.0', total: '16.0' } },
  tone: 'neutral',
  details: [{ label: '대상', value: '노트북' }],
  tooltip: '',
  problem: null
}
const both = { ...online, views: [local, ...online.views], form: { ...form, target: 'both' } }

export default defineCheck({
  online: answer(online),
  offline: answer(offline),
  local: answer({ ...online, views: [local], form: { ...form, target: 'local', sshHost: '' } }),
  both: answer(both),
  bothCompact: answer({ ...both, display: { ...DEFAULT_DISPLAY, ...presetDisplay('compact') } }),
  bothOffline: answer({ ...both, views: [local, ...offline.views] }),
  compact: preset('compact'),
  icons: preset('icons'),
  cpu: preset('cpu'),
  minimal: preset('minimal'),
  custom: shownAs({ labelStyle: 'hidden', ramFormat: 'used' }),
  interval: answer({ ...online, interval: 7 })
})
