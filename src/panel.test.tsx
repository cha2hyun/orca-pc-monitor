import { afterEach, assert, mockHost, mount, test, type TestPanel } from 'orca/testing'
import { DEFAULT_DISPLAY, type Display } from './display'
import * as panelModule from './panel'
import type { MonitorState, SettingsForm } from './protocol'

const form: SettingsForm = {
  target: 'local',
  sshHost: '',
  remoteName: '',
  warnPercent: '80',
  dangerPercent: '90'
}
const state = (change: Partial<MonitorState['views'][number]> = {}): MonitorState => ({
  views: [{
    text: '이 PC CPU 12% · GPU 32% · RAM 8.0/16.0 GB (50%)',
    line: { name: '이 PC', remote: false, now: { cpu: 12, gpu: 32, ram: 50, used: '8.0', total: '16.0' } },
    tone: 'neutral',
    tooltip: '',
    details: [],
    problem: null,
    ...change
  }],
  form,
  display: DEFAULT_DISPLAY,
  interval: 5
})
let panel: TestPanel | undefined
afterEach(() => panel?.unmount())

async function open(saveSettings: () => unknown = () => ({ ok: true })) {
  const saved: unknown[] = []
  const savedDisplays: unknown[] = []
  const savedIntervals: unknown[] = []
  const host = mockHost({
    requests: {
      'monitor.state': () => state(),
      'monitor.saveSettings': (input: unknown) => {
        saved.push(input)
        return saveSettings()
      },
      'monitor.saveDisplay': (input: unknown) => {
        savedDisplays.push(input)
        return saveSettings()
      },
      'monitor.saveInterval': (input: unknown) => {
        savedIntervals.push(input)
        return saveSettings()
      }
    } as never
  })
  panel = await mount(panelModule, { host })
  return { panel, saved, savedDisplays, savedIntervals }
}
/** 미리보기 한 줄을 `[아이콘]`과 글로 적는다. 패널에서 아이콘 단추는 미리보기에만 쓴다. */
const preview = (): [string[], string | undefined] => [
  panel!.findAll({ type: 'IconButton' }).map(({ props }) => String(props.icon)),
  panel!.find({ testId: 'preview' })?.text
]

test('원격을 고르면 SSH 호스트를 받아 저장한다', async () => {
  const { panel, saved } = await open()
  assert.equal(panel.find({ type: 'Input', label: 'SSH 호스트' }), null)
  await panel.select({ label: '측정 대상' }, 'remote')
  await panel.type({ type: 'Input', label: 'SSH 호스트' }, 'my-pc')
  await panel.press({ text: '연결·경고 저장' })
  assert.deepEqual(saved, [{ ...form, target: 'remote', sshHost: 'my-pc' }])
  assert.ok(panel.find({ text: '연결과 경고 기준을 저장했습니다.' }))
  assert.deepEqual([panel.errors, panel.warnings, panel.refusals], [[], [], []])
})

test('저장에 실패하면 이유를 보이고 입력을 남긴다', async () => {
  const { panel } = await open(() => ({ ok: false, message: '호스트를 확인하세요.' }))
  await panel.select({ label: '측정 대상' }, 'remote')
  await panel.type({ type: 'Input', label: 'SSH 호스트' }, 'bad host')
  await panel.press({ text: '연결·경고 저장' })
  assert.ok(panel.find({ text: '호스트를 확인하세요.' }))
  assert.equal(panel.valueOf({ type: 'Input', label: 'SSH 호스트' }), 'bad host')
})

test('워커가 보낸 새 상태를 바로 그리되 입력 중인 값은 지우지 않는다', async () => {
  const { panel } = await open()
  await panel.select({ label: '측정 대상' }, 'remote')
  await panel.type({ type: 'Input', label: 'SSH 호스트' }, 'my')
  await panel.post('monitor.changed', state({ text: '이 PC Offline', tone: 'warning', problem: '연결 이유' }))
  assert.ok(panel.find({ text: '이 PC Offline' }))
  assert.ok(panel.find({ text: '연결 이유' }))
  assert.equal(panel.valueOf({ type: 'Input', label: 'SSH 호스트' }), 'my')
})

test('표시를 고르면 저장하기 전에 지금 수치로 한 줄을 미리 보이고, 저장하면 표시만 보낸다', async () => {
  const { panel, saved, savedDisplays } = await open()
  assert.deepEqual(preview(), [['activity'], '이 PC CPU 12% · GPU 32% · RAM 8.0/16.0 GB (50%)'])
  assert.equal(panel.find({ text: '표시 저장', type: 'Button' })?.disabled, true)
  await panel.select({ label: 'PC 구분' }, 'icon')
  await panel.select({ label: 'RAM 값' }, 'percent')
  assert.deepEqual(preview(), [['terminal'], 'CPU 12% · GPU 32% · RAM 50%'])
  assert.equal(panel.valueOf({ label: '프리셋' }), 'compact')
  await panel.select({ label: 'CPU·GPU·RAM 라벨' }, 'icon')
  assert.deepEqual(preview()[0], ['terminal', 'gauge', 'layers'])
  assert.match(preview()[1] ?? '', /^12% · GPU 32% ?50%$/)
  assert.equal(panel.valueOf({ label: '프리셋' }), 'custom')
  await panel.toggle({ label: 'CPU 사용률' })
  assert.deepEqual(preview()[0], ['terminal', 'bar-chart-3', 'layers'])
  await panel.toggle({ label: 'GPU 사용률' })
  await panel.toggle({ label: 'RAM 사용량' })
  await panel.select({ label: 'PC 구분' }, 'hidden')
  assert.deepEqual(preview(), [['activity'], ''])
  assert.deepEqual(savedDisplays, [])
  await panel.press({ text: '표시 저장' })
  const expected: Display = { hostDisplay: 'hidden', showCpu: false, showGpu: false, showRam: false, labelStyle: 'icon', ramFormat: 'percent' }
  assert.deepEqual([savedDisplays, saved], [[expected], []])
  assert.ok(panel.find({ text: '상태바에 적용했습니다.' }))
  assert.deepEqual([panel.errors, panel.warnings, panel.refusals], [[], [], []])
})

test('프리셋을 고르고, 기본값 복원은 표시만 되돌린 뒤 저장을 기다린다', async () => {
  const { panel, saved, savedDisplays } = await open()
  await panel.select({ label: '측정 대상' }, 'remote')
  await panel.type({ type: 'Input', label: 'SSH 호스트' }, 'my-pc')
  await panel.select({ label: '프리셋' }, 'cpu')
  assert.deepEqual(preview(), [[], 'CPU 12%'])
  await panel.press({ text: '표시 저장' })
  await panel.post('monitor.changed', { ...state(), display: savedDisplays[0] as Display })
  assert.deepEqual(preview(), [[], 'CPU 12%'])
  await panel.press({ text: '표시 기본값 복원' })
  assert.deepEqual(preview(), [['activity'], '이 PC CPU 12% · GPU 32% · RAM 8.0/16.0 GB (50%)'])
  assert.equal(panel.valueOf({ type: 'Input', label: 'SSH 호스트' }), 'my-pc')
  assert.equal(savedDisplays.length, 1)
  await panel.press({ text: '표시 저장' })
  assert.deepEqual([savedDisplays[1], saved], [DEFAULT_DISPLAY, []])
})

test('미리보기는 새 측정을 따라가고, 첫 값을 기다릴 때만 예시 값으로 보이며, 고르던 표시는 남는다', async () => {
  const { panel } = await open()
  await panel.select({ label: '프리셋' }, 'compact')
  const line = { name: '작업용 PC', remote: true, now: { cpu: 91, gpu: 0, ram: 20, used: '3.2', total: '16.0' } }
  await panel.post('monitor.changed', state({ line, tone: 'danger' }))
  assert.deepEqual(preview(), [['database'], 'CPU 91% · GPU 0% · RAM 20%'])
  await panel.post('monitor.changed', state({ line: { ...line, now: 'Offline' }, tone: 'warning', problem: '연결 실패' }))
  assert.deepEqual(preview(), [['database'], 'Offline'])
  await panel.post('monitor.changed', state({ line: { ...line, now: '연결 중…' } }))
  assert.deepEqual(preview(), [['database'], 'CPU 40% · GPU 27% · RAM 38%'])
  assert.ok(panel.find({ type: 'Field', text: /예시 값/ }))
})

test('표시 저장에 실패하면 이유를 보이고 고른 것을 남긴다', async () => {
  const { panel } = await open(() => ({ ok: false, message: '설정을 저장하지 못했습니다.' }))
  await panel.select({ label: '프리셋' }, 'minimal')
  await panel.press({ text: '표시 저장' })
  assert.ok(panel.find({ text: '설정을 저장하지 못했습니다.' }))
  assert.equal(panel.valueOf({ label: '프리셋' }), 'minimal')
})

const intervalInput = { type: 'Input', label: '직접 입력 (2~300초)' } as const

test('새로고침 간격은 접지 않고 보이며, 고르면 간격만 바로 보내고 입력 중인 연결값은 남긴다', async () => {
  const { panel, saved, savedDisplays, savedIntervals } = await open()
  assert.ok(panel.find({ text: '지금 5초마다 새로 잽니다.' }))
  assert.equal(panel.valueOf({ label: '간격 (고르면 바로 적용)' }), '5')
  assert.equal(panel.find(intervalInput), null)
  await panel.select({ label: '측정 대상' }, 'remote')
  await panel.type({ type: 'Input', label: 'SSH 호스트' }, 'my-pc')
  await panel.select({ label: '간격 (고르면 바로 적용)' }, '30')
  await panel.post('monitor.changed', { ...state(), interval: 30 })
  assert.deepEqual([savedIntervals, saved, savedDisplays], [['30'], [], []])
  assert.ok(panel.find({ text: '지금 30초마다 새로 잽니다.' }))
  assert.equal(panel.valueOf({ label: '간격 (고르면 바로 적용)' }), '30')
  assert.equal(panel.valueOf({ type: 'Input', label: 'SSH 호스트' }), 'my-pc')
  assert.deepEqual([panel.errors, panel.warnings, panel.refusals], [[], [], []])
})

test('프리셋에 없는 간격은 직접 입력으로 보이고, 거절되면 이유와 입력을 남긴다', async () => {
  let outcome: object = { ok: false, message: '2~300 사이' }
  const { panel, savedIntervals } = await open(() => outcome)
  await panel.post('monitor.changed', { ...state(), interval: 7 })
  assert.equal(panel.valueOf({ label: '간격 (고르면 바로 적용)' }), 'custom')
  assert.equal(panel.valueOf(intervalInput), '7')
  assert.equal(panel.find({ text: '간격 적용', type: 'Button' })?.disabled, true)
  await panel.type(intervalInput, '1', { replace: true })
  await panel.press({ text: '간격 적용' })
  assert.ok(panel.find({ text: '2~300 사이' }))
  assert.equal(panel.valueOf(intervalInput), '1')
  outcome = { ok: true }
  await panel.type(intervalInput, '10', { replace: true, submit: true })
  await panel.post('monitor.changed', { ...state(), interval: 10 })
  assert.deepEqual(savedIntervals, ['1', '10'])
  assert.equal(panel.valueOf({ label: '간격 (고르면 바로 적용)' }), '10')
  assert.equal(panel.find(intervalInput), null)
})

test('둘 다를 저장하면 두 PC를 같은 순서로 미리 보고 이름과 아이콘을 고를 수 있다', async () => {
  const { panel, saved, savedDisplays } = await open()
  await panel.select({ label: '측정 대상' }, 'both')
  await panel.type({ type: 'Input', label: 'SSH 호스트' }, 'my-pc')
  await panel.press({ text: '연결·경고 저장' })
  const both = { ...form, target: 'both', sshHost: 'my-pc' }
  assert.deepEqual(saved, [both])
  const next = { ...state(), form: both }
  next.views.push({
    ...next.views[0],
    text: '작업용 PC CPU 40% · GPU 27% · RAM 24.3/64.0 GB (38%)',
    line: { name: '작업용 PC', remote: true, now: { cpu: 40, gpu: 27, ram: 38, used: '24.3', total: '64.0' } }
  })
  await panel.post('monitor.changed', next)
  assert.match(preview()[1] ?? '', /^이 PC CPU 12%.*작업용 PC CPU 40%/)
  await panel.select({ label: '프리셋' }, 'compact')
  assert.deepEqual(preview()[0], ['terminal', 'database'])
  assert.match(preview()[1] ?? '', /^CPU 12% · GPU 32% · RAM 50% ?CPU 40% · GPU 27% · RAM 38%$/)
  await panel.select({ label: 'PC 구분' }, 'name')
  assert.deepEqual(preview()[0], [])
  assert.match(preview()[1] ?? '', /^이 PC CPU 12% · GPU 32% · RAM 50% ?작업용 PC CPU 40% · GPU 27% · RAM 38%$/)
  await panel.press({ text: '표시 저장' })
  assert.deepEqual(savedDisplays, [{ ...DEFAULT_DISPLAY, ramFormat: 'percent' }])
  assert.deepEqual([panel.errors, panel.warnings, panel.refusals], [[], [], []])
})
