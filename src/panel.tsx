import {
  atom,
  Box,
  Button,
  Callout,
  Card,
  Checkbox,
  Collapsible,
  Field,
  Heading,
  IconButton,
  Input,
  KeyValue,
  plugin,
  RadioGroup,
  read,
  Row,
  Select,
  set,
  Spinner,
  Stack,
  Text,
  type PanelContext
} from 'orca'
import {
  DEFAULT_DISPLAY,
  HOST_OPTIONS,
  LABEL_OPTIONS,
  matches,
  PRESETS,
  RAM_OPTIONS,
  SAMPLE,
  statusLine,
  type Display
} from './display'
import { DEFAULT_INTERVAL, INTERVAL_PRESETS, MAX_INTERVAL, MIN_INTERVAL } from './interval'
import type { MonitorState, MonitorView, Outcome, SettingsForm } from './protocol'

type Section = 'status' | 'interval' | 'display' | 'settings'
type Notice = { section: Section; tone: 'success' | 'danger'; text: string }

const CUSTOM = 'custom'

const monitorState = atom<MonitorState | null>(null)
const loadFailed = atom(false)
const busy = atom(false)
const notice = atom<Notice | null>(null)
/** 저장하지 않은 수정. null이면 워커가 알려 준 값을 보인다. */
const edited = atom<SettingsForm | null>(null)
const editedDisplay = atom<Display | null>(null)
/** 직접 입력을 고른 뒤 아직 적용하지 않은 글자. */
const editedInterval = atom<string | null>(null)

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('monitor.changed', (next) => set(monitorState, next)))
  void load()
}

async function load(): Promise<void> {
  set(loadFailed, false)
  try {
    set(monitorState, await plugin.request('monitor.state'))
  } catch {
    set(loadFailed, true)
  }
}

async function run(section: Section, done: string | null, request: () => Promise<Outcome>): Promise<boolean> {
  set(busy, true)
  set(notice, null)
  const outcome = await request().catch(
    (): Outcome => ({ ok: false, message: '플러그인이 응답하지 않습니다. 잠시 뒤 다시 시도하세요.' })
  )
  set(busy, false)
  if (!outcome.ok) {
    set(notice, { section, tone: 'danger', text: outcome.message })
  } else if (done !== null) {
    set(notice, { section, tone: 'success', text: done })
  }
  return outcome.ok
}

async function save(form: SettingsForm): Promise<void> {
  if (await run('settings', '연결과 경고 기준을 저장했습니다.', () => plugin.request('monitor.saveSettings', form))) {
    set(edited, null)
  }
}

async function saveDisplay(display: Display): Promise<void> {
  if (await run('display', '상태바에 적용했습니다.', () => plugin.request('monitor.saveDisplay', display))) {
    set(editedDisplay, null)
  }
}

/** 새로고침 간격은 값이 하나라 저장 단추를 두지 않고 바로 적용한다. */
async function applyInterval(seconds: string): Promise<void> {
  if (await run('interval', '적용했습니다.', () => plugin.request('monitor.saveInterval', seconds))) {
    set(editedInterval, null)
  }
}

export default function Panel() {
  const state = read(monitorState)
  if (!state) {
    return read(loadFailed) ? (
      <Callout tone="danger" title="상태를 불러오지 못했습니다">
        <Button size="sm" onPress={load}>
          다시 시도
        </Button>
      </Callout>
    ) : (
      <Spinner label="불러오는 중" />
    )
  }
  const { views, form, display, interval } = state
  return (
    <Stack gap="lg">
      <Heading level={1}>PC 모니터</Heading>
      <Card title="지금 상태">
        <Stack gap="md">
          {views.map((view) => (
            <Stack key={view.line.remote ? 'remote' : 'local'} gap="sm">
              {views.length > 1 ? <Text muted>{view.line.remote ? '원격 PC' : '내 PC'}</Text> : null}
              <Text weight="medium" tone={view.tone}>
                {view.text}
              </Text>
              {view.problem ? <Callout tone="warning">{view.problem}</Callout> : null}
              {view.details.length > 0 ? <KeyValue label="측정 정보" items={view.details} /> : null}
            </Stack>
          ))}
          <Row>
            <Button
              size="sm"
              variant="outline"
              icon="refresh"
              disabled={read(busy)}
              onPress={() => run('status', null, () => plugin.request('monitor.reconnect'))}
            >
              다시 연결
            </Button>
          </Row>
          <NoticeOf section="status" />
        </Stack>
      </Card>
      <Card title="새로고침 간격">
        <Stack gap="md">
          <IntervalFields saved={interval} />
          <NoticeOf section="interval" />
        </Stack>
      </Card>
      <Card title="상태바 표시">
        <Stack gap="md">
          <DisplayFields saved={display} views={views} />
          <NoticeOf section="display" />
        </Stack>
      </Card>
      <Card title="연결과 경고">
        <Stack gap="md">
          <SettingsFields saved={form} />
          <NoticeOf section="settings" />
        </Stack>
      </Card>
    </Stack>
  )
}

function NoticeOf({ section }: { section: Section }) {
  const message = read(notice)
  return message?.section === section ? <Callout tone={message.tone}>{message.text}</Callout> : null
}

function IntervalFields({ saved }: { saved: number }) {
  const draft = read(editedInterval)
  const custom = draft !== null || !INTERVAL_PRESETS.includes(saved)
  const text = draft ?? String(saved)
  const unchanged = text.trim() === String(saved)
  return (
    <Stack gap="md">
      <Text weight="medium">{`지금 ${saved}초마다 새로 잽니다.`}</Text>
      <RadioGroup
        label="간격 (고르면 바로 적용)"
        orientation="horizontal"
        value={custom ? CUSTOM : String(saved)}
        options={[
          ...INTERVAL_PRESETS.map((seconds) => ({
            value: String(seconds),
            label: seconds === DEFAULT_INTERVAL ? `${seconds}초 (기본값)` : `${seconds}초`
          })),
          { value: CUSTOM, label: '직접 입력' }
        ]}
        onChange={(value) => {
          set(notice, null)
          if (value === CUSTOM) {
            set(editedInterval, String(saved))
          } else {
            void applyInterval(value)
          }
        }}
      />
      {custom ? (
        <Row align="end">
          <Input
            label={`직접 입력 (${MIN_INTERVAL}~${MAX_INTERVAL}초)`}
            value={text}
            maxLength={3}
            onChange={(value) => set(editedInterval, value)}
            onSubmit={applyInterval}
          />
          <Button size="sm" disabled={read(busy) || unchanged} onPress={() => applyInterval(text)}>
            간격 적용
          </Button>
        </Row>
      ) : null}
    </Stack>
  )
}

function DisplayFields({ saved, views }: { saved: Display; views: MonitorView[] }) {
  const display = read(editedDisplay) ?? saved
  const changed = !matches(saved, display)
  const edit = (change: Partial<Display>) => {
    set(notice, null)
    set(editedDisplay, { ...display, ...change })
  }
  const preset = PRESETS.find((candidate) => matches(display, candidate.display))
  const { hostDisplay, showCpu, showGpu, showRam, labelStyle, ramFormat } = display
  return (
    <Stack gap="md">
      <Preview views={views} display={display} changed={changed} />
      <RadioGroup
        label="프리셋"
        orientation="horizontal"
        value={preset?.id ?? CUSTOM}
        options={[
          ...PRESETS.map(({ id, label }) => ({ value: id, label })),
          { value: CUSTOM, label: '직접 조합', disabled: preset !== undefined }
        ]}
        onChange={(id) => edit(PRESETS.find((candidate) => candidate.id === id)?.display ?? {})}
      />
      <RadioGroup
        label="PC 구분"
        orientation="horizontal"
        value={hostDisplay}
        options={HOST_OPTIONS}
        onChange={(value) => edit({ hostDisplay: value as Display['hostDisplay'] })}
      />
      <Text size="xs" muted>
        내 PC는 터미널 아이콘으로, 원격 PC는 원통형 아이콘으로 표시합니다. 둘 다 측정할 때는 숨김을 골라도 아이콘이 나옵니다.
      </Text>
      <Checkbox label="CPU 사용률" checked={showCpu} onChange={(value) => edit({ showCpu: value })} />
      <Checkbox label="GPU 사용률" checked={showGpu} onChange={(value) => edit({ showGpu: value })} />
      <Checkbox label="RAM 사용량" checked={showRam} onChange={(value) => edit({ showRam: value })} />
      <Select
        label="RAM 값"
        value={ramFormat}
        options={RAM_OPTIONS}
        disabled={!showRam}
        onChange={(value) => edit({ ramFormat: value as Display['ramFormat'] })}
      />
      <RadioGroup
        label="CPU·GPU·RAM 라벨"
        orientation="horizontal"
        value={labelStyle}
        options={LABEL_OPTIONS}
        disabled={!showCpu && !showGpu && !showRam}
        onChange={(value) => edit({ labelStyle: value as Display['labelStyle'] })}
      />
      <Text size="xs" muted>
        경고색은 CPU와 RAM을 기준으로 합니다. GPU를 읽을 수 없으면 —로 표시합니다. 숨긴 값도 툴팁에서 볼 수 있습니다.
      </Text>
      <Row wrap>
        <Button size="sm" disabled={read(busy) || !changed} onPress={() => saveDisplay(display)}>
          표시 저장
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={matches(display, DEFAULT_DISPLAY)}
          onPress={() => edit(DEFAULT_DISPLAY)}
        >
          표시 기본값 복원
        </Button>
      </Row>
    </Stack>
  )
}

function iconLabel(icon: string, name: string): string {
  switch (icon) {
    case 'gauge': return `${name} CPU`
    case 'bar-chart-3': return `${name} GPU`
    case 'layers': return `${name} RAM`
    case 'terminal': return `내 PC · ${name}`
    case 'database': return `원격 PC · ${name}`
    default: return name
  }
}

/** 저장하면 상태바에 나올 순서 그대로 보인다. 좁은 패널에서는 줄을 접는다. */
function Preview({ views, display, changed }: { views: MonitorView[]; display: Display; changed: boolean }) {
  const noLabels = display.labelStyle === 'hidden'
  const waiting = (view: MonitorView) => typeof view.line.now === 'string' && !view.problem
  const values = views.some(waiting) ? '첫 측정을 기다리는 PC는 예시 값으로 표시합니다.' : '지금 상태로 본 미리보기입니다.'
  return (
    <Field label="미리보기" description={changed ? `${values} 저장해야 상태바에 적용됩니다.` : values}>
      <Box
        key="preview"
        direction="row"
        align="center"
        gap="sm"
        paddingX="sm"
        paddingY="xs"
        border
        radius="md"
        background="muted"
        wrap
      >
        {views.map((view) => {
          const line = waiting(view) ? { ...view.line, now: SAMPLE } : view.line
          return statusLine(line, display, views.length > 1).map(({ id, icon, text }) => (
            <Box key={id} direction="row" align="center" gap="none">
              {icon ? (
                <IconButton
                  icon={icon}
                  size="xs"
                  tone={view.tone}
                  label={iconLabel(icon, line.name)}
                />
              ) : null}
              {text ? (
                <Text size="xs" tone={view.tone}>
                  {text}
                </Text>
              ) : null}
            </Box>
          ))
        })}
      </Box>
      {noLabels ? (
        <Text size="xs" muted>
          선택한 항목을 CPU, GPU, RAM 순서로 표시합니다.
        </Text>
      ) : null}
    </Field>
  )
}

function SettingsFields({ saved }: { saved: SettingsForm }) {
  const draft = read(edited)
  const form = draft ?? saved
  const edit = (change: Partial<SettingsForm>) => set(edited, { ...form, ...change })
  return (
    <Stack gap="md">
      <RadioGroup
        label="측정 대상"
        value={form.target}
        options={[
          { value: 'local', label: '내 PC만' },
          { value: 'remote', label: '원격 PC만' },
          { value: 'both', label: '둘 다' }
        ]}
        onChange={(target) => edit({ target })}
      />
      <Text size="xs" muted>
        내 PC는 Orca를 실행 중인 컴퓨터입니다. 원격 PC는 SSH로 연결한 Windows PC입니다.
      </Text>
      {form.target !== 'local' ? (
        <>
          <Field
            label="SSH 호스트"
            description="터미널에서 비밀번호 없이 접속되는 Host 별칭이나 user@host. WSL에 접속하는 별칭이면 그 WSL이 도는 Windows를 잽니다."
          >
            <Input
              label="SSH 호스트"
              labelHidden
              value={form.sshHost}
              placeholder="my-pc"
              maxLength={128}
              onChange={(sshHost) => edit({ sshHost })}
            />
          </Field>
          <Input
            label="원격 PC 표시 이름 (비우면 컴퓨터 이름)"
            value={form.remoteName}
            maxLength={20}
            onChange={(remoteName) => edit({ remoteName })}
          />
        </>
      ) : null}
      <Collapsible title="경고 기준" defaultOpen={false}>
        <Stack gap="sm">
          <Input
            label="경고 기준 (%)"
            value={form.warnPercent}
            onChange={(warnPercent) => edit({ warnPercent })}
          />
          <Input
            label="위험 기준 (%)"
            value={form.dangerPercent}
            onChange={(dangerPercent) => edit({ dangerPercent })}
          />
          <Text size="xs" muted>
            CPU와 RAM 중 하나라도 기준 이상이면 색이 바뀝니다.
          </Text>
        </Stack>
      </Collapsible>
      <Row>
        <Button size="sm" disabled={read(busy) || draft === null} onPress={() => save(form)}>
          연결·경고 저장
        </Button>
      </Row>
    </Stack>
  )
}
