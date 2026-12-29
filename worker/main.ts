import type { OrcaWorkerApi } from 'orca/worker'
import { DEFAULT_DISPLAY, ITEMS, parseDisplay, statusLine } from '../src/display'
import { DEFAULT_INTERVAL, MAX_INTERVAL, MIN_INTERVAL, parseInterval } from '../src/interval'
import type { MonitorState, Outcome } from '../src/protocol'
import { localSource } from './local'
import { Monitor } from './monitor'
import { openSettingsPanel } from './open-panel'
import { remoteSource } from './remote'
import { formFromSettings, parseForm, type Targets } from './settings'
import { describeTargets } from './view'

/** Orca 설정 화면에서 여러 값을 이어 고치는 동안의 중간 조합으로는 연결하지 않는다. */
const SETTLE = 500
const OPEN_BY_HAND = '설정 패널을 열지 못했습니다. 오른쪽 사이드바에서 "PC 모니터"를 누르세요.'

let stop: (() => void) | undefined

export default async function activate(
  orca: OrcaWorkerApi,
  sources = { local: localSource, remote: remoteSource }
): Promise<void> {
  let form = formFromSettings({})
  let display = DEFAULT_DISPLAY
  let interval = DEFAULT_INTERVAL
  let targets: Targets = { local: null, remote: null }
  let revision = 0
  let stopped = false
  let switching = false
  let problem: string | null = null
  /** 상태바 항목마다 마지막으로 보낸 모양. */
  const drawn = new Map<string, string>()
  let settling: ReturnType<typeof setTimeout> | undefined
  const local = new Monitor(changed)
  const remote = new Monitor(changed)

  function state(): MonitorState {
    const views = describeTargets(targets, problem, local.status, remote.status)
    return { views, form, display, interval }
  }

  function items({ views, display }: MonitorState) {
    return views.flatMap(({ line, tone, tooltip }) =>
      statusLine(line, display, views.length > 1).map((segment) => ({ ...segment, tone, tooltip }))
    )
  }

  function changed(): void {
    if (switching || stopped) {
      return
    }
    const next = state()
    orca.panels.post('monitor.changed', next)
    const segments = items(next)
    for (const id of ITEMS) {
      const segment = segments.find((candidate) => candidate.id === id)
      const look = segment ? { ...segment, visible: true } : { id, visible: false }
      const signature = JSON.stringify(look)
      if (drawn.get(id) === signature) {
        continue
      }
      drawn.set(id, signature)
      orca.host.call('statusBar.update', look).catch(() => {
        drawn.delete(id)
        orca.log('상태바를 갱신하지 못했습니다.')
      })
    }
  }

  /** 바뀐 대상만 다시 연결한다. 두 Monitor가 이전 값을 모두 지운 뒤 한 번 그린다. */
  function connect(next: Targets, retry = false): void {
    const before = targets
    targets = next
    const retryLocal = retry && (!next.remote || local.status.phase === 'failed')
    const retryRemote = retry && (!retryLocal || remote.status.phase === 'failed')
    switching = true
    if (!next.local) {
      local.stop()
    } else if (!before.local || retryLocal) {
      local.start(sources.local)
    }
    const host = next.remote?.sshHost
    if (!host) {
      remote.stop()
    } else if (retryRemote || host !== before.remote?.sshHost) {
      remote.start(() => sources.remote(host))
    }
    switching = false
    changed()
  }

  async function loadSettings(): Promise<void> {
    const request = ++revision
    const settings = await orca.settings.get()
    if (stopped || request !== revision) {
      return
    }
    form = formFromSettings(settings)
    display = parseDisplay(settings)
    interval = parseInterval(String(settings.intervalSeconds ?? '')) ?? DEFAULT_INTERVAL
    local.interval = interval * 1_000
    remote.interval = interval * 1_000
    const parsed = parseForm(form)
    problem = parsed.ok ? null : parsed.message
    connect(parsed.targets)
  }

  orca.commands.register('open-settings', async () => {
    if (await openSettingsPanel()) {
      return undefined
    }
    // 상태바 클릭은 명령이 돌려준 문구를 보여 주지 않으므로, 마우스가 올라가 있는 항목의 툴팁에도 쓴다.
    const shown = items(state())
    drawn.clear()
    await Promise.allSettled(
      shown.map(({ id }) => orca.host.call('statusBar.update', { id, tooltip: OPEN_BY_HAND }))
    )
    return OPEN_BY_HAND
  })
  orca.commands.register('reconnect', () => connect(targets, true))

  orca.panels.handle('monitor.state', async () => state())

  orca.panels.handle('monitor.reconnect', async (): Promise<Outcome> => {
    connect(targets, true)
    return { ok: true }
  })

  async function save(values: Record<string, string | number | boolean>): Promise<Outcome> {
    try {
      for (const [key, value] of Object.entries(values)) {
        await orca.settings.set(key, value)
      }
      return { ok: true }
    } catch {
      return { ok: false, message: '설정을 저장하지 못했습니다.' }
    } finally {
      await loadSettings()
    }
  }

  orca.panels.handle('monitor.saveSettings', async (input): Promise<Outcome> => {
    const parsed = parseForm(input)
    return parsed.ok ? save(parsed.values) : { ok: false, message: parsed.message }
  })

  orca.panels.handle('monitor.saveInterval', async (input): Promise<Outcome> => {
    const intervalSeconds = parseInterval(input)
    return intervalSeconds === null
      ? { ok: false, message: `새로고침 간격은 ${MIN_INTERVAL}~${MAX_INTERVAL} 사이의 정수(초)로 입력하세요.` }
      : save({ intervalSeconds })
  })

  orca.panels.handle('monitor.saveDisplay', (input): Promise<Outcome> => {
    const chosen = parseDisplay(input)
    return save({ ...chosen, showGpu: chosen.showGpu ? 'on' : 'off' })
  })

  const settingsChanged = orca.settings.onDidChange(() => {
    clearTimeout(settling)
    settling = setTimeout(() => {
      loadSettings().catch(() => orca.log('설정을 읽지 못했습니다.'))
    }, SETTLE)
  })
  stop = () => {
    clearTimeout(settling)
    stopped = true
    settingsChanged.dispose()
    local.stop()
    remote.stop()
  }

  await loadSettings()
}

export function deactivate(): void {
  stop?.()
}
