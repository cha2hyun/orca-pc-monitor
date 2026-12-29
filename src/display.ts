// 상태바 한 줄에 무엇을 어떻게 보일지 정한다. 워커와 패널 미리보기가 같은 함수를 써서 서로 어긋나지 않는다.
// Orca의 상태바 항목은 아이콘 하나와 글 한 토막이므로, 아이콘이 더 필요하면 항목을 나눈다.
import type { IconName } from 'orca'

export type Display = {
  hostDisplay: 'name' | 'icon' | 'hidden'
  showCpu: boolean
  showGpu: boolean
  showRam: boolean
  labelStyle: 'text' | 'icon' | 'hidden'
  ramFormat: 'percent' | 'used' | 'used-total' | 'used-percent' | 'full'
}

/** 반올림해 화면에 보이는 그대로의 값. used와 total은 GB다. */
export type Usage = { cpu: number; gpu: number | null; ram: number; used: string; total: string }

export type LineSource = {
  name: string
  /** 대상이 아직 정해지지 않았으면 null. */
  remote: boolean | null
  /** 수치. 수치가 없으면 대신 쓰는 'Offline' 같은 상태 문구. */
  now: Usage | string
}

/** 한 번 준 아이콘은 뺄 수 없어 글자 전용 항목을 PC마다 따로 둔다. 순서는 매니페스트와 같다. */
export const ITEMS = ['pc', 'pc-text', 'pc-cpu', 'pc-ram', 'remote', 'remote-text', 'remote-cpu', 'remote-ram'] as const
export type Segment = { id: (typeof ITEMS)[number]; icon?: IconName; text: string }
/** Orca가 받는 최대 길이. 넘으면 갱신이 통째로 거절되어 옛 문구가 남는다. */
export const TEXT_LIMIT = 64

type Option<T> = { value: T; label: string }
export const HOST_OPTIONS: Option<Display['hostDisplay']>[] = [
  { value: 'name', label: 'PC 이름' },
  { value: 'icon', label: '아이콘' },
  { value: 'hidden', label: '숨김' }
]
export const LABEL_OPTIONS: Option<Display['labelStyle']>[] = [
  { value: 'text', label: '글자' },
  { value: 'icon', label: '아이콘' },
  { value: 'hidden', label: '숨김' }
]
export const RAM_OPTIONS: Option<Display['ramFormat']>[] = [
  { value: 'percent', label: '퍼센트: 38%' },
  { value: 'used', label: '사용량: 24.3 GB' },
  { value: 'used-total', label: '사용량/전체: 24.3/64.0 GB' },
  { value: 'used-percent', label: '사용량과 퍼센트: 24.3 GB (38%)' },
  { value: 'full', label: '모두: 24.3/64.0 GB (38%)' }
]
/** 잰 값이 없을 때 미리보기에 쓰는 값. RAM_OPTIONS의 예와 같다. */
export const SAMPLE: Usage = { cpu: 40, gpu: 27, ram: 38, used: '24.3', total: '64.0' }

/** 전체 표시. */
export const DEFAULT_DISPLAY: Display = {
  hostDisplay: 'name',
  showCpu: true,
  showGpu: true,
  showRam: true,
  labelStyle: 'text',
  ramFormat: 'full'
}

/** 적지 않은 항목은 그 프리셋에서 보이지 않는 것이라 지금 값을 그대로 둔다. */
export const PRESETS: { id: string; label: string; display: Partial<Display> }[] = [
  { id: 'full', label: '전체', display: DEFAULT_DISPLAY },
  {
    id: 'compact',
    label: '간결',
    display: { hostDisplay: 'icon', showCpu: true, showGpu: true, showRam: true, labelStyle: 'text', ramFormat: 'percent' }
  },
  {
    id: 'icons',
    label: '아이콘',
    display: { hostDisplay: 'icon', showCpu: true, showGpu: true, showRam: true, labelStyle: 'icon', ramFormat: 'full' }
  },
  { id: 'cpu', label: 'CPU만', display: { hostDisplay: 'hidden', showCpu: true, showGpu: false, showRam: false, labelStyle: 'text' } },
  { id: 'minimal', label: '최소', display: { hostDisplay: 'icon', showCpu: false, showGpu: false, showRam: false } }
]

export function matches(display: Display, wanted: Partial<Display>): boolean {
  return (Object.keys(wanted) as (keyof Display)[]).every((key) => display[key] === wanted[key])
}

/** 없거나 모르는 값은 기본값으로 읽는다. 표시 설정 때문에 측정이 멈추면 안 된다. */
export function parseDisplay(values: Record<string, unknown>): Display {
  const pick = <T extends string>(options: Option<T>[], value: unknown, fallback: T): T =>
    options.find((option) => option.value === value)?.value ?? fallback
  const flag = (value: unknown, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback)
  const showCpu = flag(values.showCpu, DEFAULT_DISPLAY.showCpu)
  const showRam = flag(values.showRam, DEFAULT_DISPLAY.showRam)
  // Orca 설정은 자동·표시·숨김, 패널 체크박스는 참·거짓을 보낸다.
  const gpu = values.showGpu
  const showGpu = gpu === 'on' ? true : gpu === 'off' ? false : flag(gpu, showCpu && showRam)
  return {
    hostDisplay: pick(HOST_OPTIONS, values.hostDisplay, DEFAULT_DISPLAY.hostDisplay),
    showCpu,
    showGpu,
    showRam,
    labelStyle: pick(LABEL_OPTIONS, values.labelStyle, DEFAULT_DISPLAY.labelStyle),
    ramFormat: pick(RAM_OPTIONS, values.ramFormat, DEFAULT_DISPLAY.ramFormat)
  }
}

export function ramText({ ram, used, total }: Usage, format: Display['ramFormat']): string {
  switch (format) {
    case 'percent':
      return `${ram}%`
    case 'used':
      return `${used} GB`
    case 'used-total':
      return `${used}/${total} GB`
    case 'used-percent':
      return `${used} GB (${ram}%)`
    case 'full':
      return `${used}/${total} GB (${ram}%)`
  }
}

export function gpuText(gpu: number | null): string {
  return gpu === null ? '—' : `${gpu}%`
}

/** 문자열 길이 제한 때문에 숫자를 자르거나 그림 문자의 앞 절반만 남기지 않는다. */
export function shorten(text: string, limit = 20): string {
  return text.length <= limit ? text : text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '') + '…'
}

/** 보일 항목만 왼쪽부터 돌려준다. 모두 숨겨도 누를 곳이 남도록 적어도 하나는 있다. */
export function statusLine({ name, remote, now }: LineSource, display: Display, both = false): Segment[] {
  const id = remote ? 'remote' : 'pc'
  const { labelStyle } = display
  // CPU만 보던 설정도 두 대를 함께 재는 동안은 누구의 값인지 구분한다. 저장한 설정은 바꾸지 않는다.
  const hostDisplay = both && display.hostDisplay === 'hidden' ? 'icon' : display.hostDisplay
  const metrics: { id: Segment['id']; icon: IconName; label: string; value: string }[] = []
  if (typeof now !== 'string' && display.showCpu) {
    metrics.push({ id: `${id}-cpu`, icon: 'gauge', label: 'CPU', value: `${now.cpu}%` })
  }
  if (typeof now !== 'string' && display.showGpu) {
    // Orca는 플러그인당 8칸까지 허용한다. PC별로 호스트·글자 전용·계기판·RAM 한 칸씩 쓴다.
    // 아이콘 라벨에서도 GPU는 계기판 옆에 글자로 구분하고 CPU를 숨기면 그 자리에 막대 그래프를 쓴다.
    if (labelStyle === 'icon' && display.showCpu) {
      metrics[0].value += ` · GPU ${gpuText(now.gpu)}`
    } else {
      metrics.push({ id: `${id}-cpu`, icon: 'bar-chart-3', label: 'GPU', value: gpuText(now.gpu) })
    }
  }
  if (typeof now !== 'string' && display.showRam) {
    metrics.push({ id: `${id}-ram`, icon: 'layers', label: 'RAM', value: ramText(now, display.ramFormat) })
  }

  const words: string[] = []
  if (typeof now === 'string') {
    // 이름도 아이콘도 없이 'Offline'만 남으면 Orca가 끊긴 것처럼 읽힌다.
    words.push(...(hostDisplay === 'hidden' ? ['PC'] : []), now)
  } else if (labelStyle !== 'icon' && metrics.length > 0) {
    words.push(metrics.map(({ label, value }) => (labelStyle === 'text' ? `${label} ${value}` : value)).join(' · '))
  }
  const values = words.join(' ')
  const prefix = hostDisplay === 'name' ? shorten(name, TEXT_LIMIT - values.length - 1) : ''
  const text = [prefix, values].filter(Boolean).join(' ')

  const segments: Segment[] = []
  if (hostDisplay === 'icon') {
    segments.push({ id, icon: remote === null ? 'activity' : remote ? 'database' : 'terminal', text })
  } else if (hostDisplay === 'name' && !both) {
    segments.push({ id, icon: 'activity', text })
  } else if (text !== '') {
    segments.push({ id: `${id}-text`, text })
  }
  if (labelStyle === 'icon') {
    segments.push(...metrics.map(({ id, icon, value }) => ({ id, icon, text: value })))
  }
  return segments.length > 0 ? segments : [{ id, icon: 'activity', text: '' }]
}
