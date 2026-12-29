import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'
import {
  DEFAULT_DISPLAY,
  HOST_OPTIONS,
  ITEMS,
  LABEL_OPTIONS,
  matches,
  parseDisplay,
  PRESETS,
  RAM_OPTIONS,
  ramText,
  SAMPLE,
  statusLine,
  TEXT_LIMIT,
  type Display,
  type LineSource
} from './display'

const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'))
const online: LineSource = { name: '작업용 PC', remote: true, now: SAMPLE }
const offline: LineSource = { ...online, now: 'Offline' }
/** `[아이콘] 글`을 항목마다 하나씩. */
const draw = (change: Partial<Display>, source = online): string[] =>
  statusLine(source, { ...DEFAULT_DISPLAY, ...change }).map(({ icon, text }) =>
    [icon && `[${icon}]`, text].filter(Boolean).join(' ')
  )
const EVERY_DISPLAY: Display[] = HOST_OPTIONS.flatMap(({ value: hostDisplay }) =>
  LABEL_OPTIONS.flatMap(({ value: labelStyle }) =>
    RAM_OPTIONS.flatMap(({ value: ramFormat }) =>
      [true, false].flatMap((showCpu) =>
        [true, false].flatMap((showGpu) =>
          [true, false].map((showRam) => ({ hostDisplay, labelStyle, ramFormat, showCpu, showGpu, showRam }))
        )
      )
    )
  )
)
const count = (text: string, part: string): number => text.split(part).length - 1

test('기본 표시는 CPU, GPU, RAM 순서다', () => {
  assert.deepEqual(draw({}), ['[activity] 작업용 PC CPU 40% · GPU 27% · RAM 24.3/64.0 GB (38%)'])
  assert.deepEqual(draw({}, offline), ['[activity] 작업용 PC Offline'])
})

test('CPU와 RAM을 따로 고르고 RAM 값의 모양을 바꾼다', () => {
  const only = { hostDisplay: 'hidden', showGpu: false } as const
  assert.deepEqual(draw({ ...only, showRam: false }), ['CPU 40%'])
  assert.deepEqual(draw({ ...only, showCpu: false, ramFormat: 'percent' }), ['RAM 38%'])
  assert.deepEqual(draw({ ...only, showCpu: false, ramFormat: 'used' }), ['RAM 24.3 GB'])
  assert.deepEqual(draw({ ...only, showCpu: false, ramFormat: 'used-total' }), ['RAM 24.3/64.0 GB'])
  assert.deepEqual(draw({ ...only, showCpu: false, ramFormat: 'used-percent' }), ['RAM 24.3 GB (38%)'])
  assert.deepEqual(draw({ ...only, showCpu: false }), ['RAM 24.3/64.0 GB (38%)'])
})

test('프리셋마다 정해 둔 한 줄이 나온다', () => {
  const lines = Object.fromEntries(PRESETS.map(({ id, display }) => [id, draw(display)]))
  assert.deepEqual(lines, {
    full: ['[activity] 작업용 PC CPU 40% · GPU 27% · RAM 24.3/64.0 GB (38%)'],
    compact: ['[database] CPU 40% · GPU 27% · RAM 38%'],
    icons: ['[database]', '[gauge] 40% · GPU 27%', '[layers] 24.3/64.0 GB (38%)'],
    cpu: ['CPU 40%'],
    minimal: ['[database]']
  })
})

test('내 PC는 터미널 아이콘으로, 원격 PC는 원통형 아이콘으로 구분한다', () => {
  const icon = (remote: boolean | null) => draw({ hostDisplay: 'icon', showCpu: false, showGpu: false, showRam: false }, { ...online, remote })
  assert.deepEqual([icon(true), icon(false), icon(null)], [['[database]'], ['[terminal]'], ['[activity]']])
})

test('수치가 없으면 어떤 조합이든 상태를 한 번 적고, 무엇의 상태인지 남긴다', () => {
  assert.deepEqual(draw({ hostDisplay: 'icon', labelStyle: 'icon' }, offline), ['[database] Offline'])
  assert.deepEqual(draw({ hostDisplay: 'hidden' }, offline), ['PC Offline'])
  for (const display of EVERY_DISPLAY) {
    const segments = statusLine(offline, display)
    assert.equal(segments.length, 1, JSON.stringify(display))
    assert.equal(count(segments[0].text, 'Offline'), 1, JSON.stringify(display))
    assert.ok(!/\d|%|GB/.test(segments[0].text), JSON.stringify(display))
  }
})

test('모든 조합에서 비지 않고, 겹치지 않고, 고른 것만 나온다', () => {
  assert.equal(EVERY_DISPLAY.length, 360)
  for (const display of EVERY_DISPLAY) {
    const segments = statusLine(online, display)
    const shown = JSON.stringify([display, segments])
    const text = segments.map((segment) => segment.text).join('|')
    const icons = segments.map(({ icon }) => icon)
    assert.ok(segments.length > 0 && segments.every((segment) => segment.icon || segment.text), shown)
    // 항목은 매니페스트 순서대로 한 번씩만 쓴다.
    const order = segments.map(({ id }) => ITEMS.indexOf(id))
    assert.ok(order.every((at, index) => index === 0 || at > order[index - 1]), shown)

    assert.equal(count(text, '작업용 PC'), display.hostDisplay === 'name' ? 1 : 0, shown)
    assert.equal(count(text, '40%'), display.showCpu ? 1 : 0, shown)
    assert.equal(count(text, '27%'), display.showGpu ? 1 : 0, shown)
    assert.equal(count(text, ramText(SAMPLE, display.ramFormat)), display.showRam ? 1 : 0, shown)
    for (const [name, icon, visible] of [['CPU', 'gauge', display.showCpu], ['RAM', 'layers', display.showRam]] as const) {
      assert.equal(count(text, name), visible && display.labelStyle === 'text' ? 1 : 0, shown)
      assert.equal(icons.filter((used) => used === icon).length, visible && display.labelStyle === 'icon' ? 1 : 0, shown)
    }
    // 원격 PC는 Orca의 원통형 아이콘을 쓴다. 글에 그림 문자나 불필요한 구분점을 남기지 않는다.
    assert.ok(/^[가-힣A-Za-z0-9 .·%()/|]*$/.test(text), shown)
    assert.ok(segments.every((segment) => !/^[ ·]|[ ·]$| {2}/.test(segment.text)), shown)
  }
})

test('가장 긴 이름과 값도 Orca의 길이 제한 안에서 잘리지 않는다', () => {
  const now = { cpu: 100, gpu: 100, ram: 100, used: '2047.9', total: '2048.0' }
  for (const display of EVERY_DISPLAY) {
    for (const { text } of statusLine({ ...online, name: '가'.repeat(20), now }, display)) {
      assert.ok(text.length <= TEXT_LIMIT, text)
    }
  }
})

test('프리셋은 고르면 그대로 알아보고, 보이지 않는 항목의 선택은 남긴다', () => {
  for (const from of EVERY_DISPLAY) {
    for (const preset of PRESETS) {
      const chosen = { ...from, ...preset.display }
      assert.deepEqual(PRESETS.filter(({ display }) => matches(chosen, display)).map(({ id }) => id), [preset.id])
    }
  }
  const kept = { ...DEFAULT_DISPLAY, ramFormat: 'used' as const, ...PRESETS.find(({ id }) => id === 'cpu')?.display }
  assert.equal(kept.ramFormat, 'used')
})

test('저장된 적 없거나 모르는 값은 기본값으로 읽는다', () => {
  assert.deepEqual(parseDisplay({}), DEFAULT_DISPLAY)
  assert.deepEqual(parseDisplay({ hostDisplay: 'logo', showCpu: 'no', showRam: 0, labelStyle: null, ramFormat: 1 }), DEFAULT_DISPLAY)
  for (const display of EVERY_DISPLAY) {
    assert.deepEqual(parseDisplay({ ...display, sshHost: 'my-pc' }), display)
  }
})

test('매니페스트의 설정과 상태바 항목이 코드와 같다', () => {
  const { settings, statusBarItems } = manifest.contributes
  const setting = (key: string) => settings.find((candidate: { key: string }) => candidate.key === key)
  for (const [key, value] of Object.entries(DEFAULT_DISPLAY)) {
    assert.equal(setting(key).default, key === 'showGpu' ? 'auto' : value, key)
  }
  for (const [key, options] of [['hostDisplay', HOST_OPTIONS], ['labelStyle', LABEL_OPTIONS], ['ramFormat', RAM_OPTIONS]] as const) {
    assert.deepEqual(setting(key).enum, options.map(({ value }) => value))
    assert.deepEqual(setting(key).enumLabels, options.map(({ label }) => label))
  }
  for (const { value, label } of RAM_OPTIONS) {
    assert.ok(label.endsWith(`: ${ramText(SAMPLE, value)}`), label)
  }
  assert.deepEqual(statusBarItems.map(({ id }: { id: string }) => id), [...ITEMS])
  // 워커가 켜지기 전에는 첫 항목만 보인다. Orca는 글도 아이콘도 없는 항목을 그리지 않는다.
  assert.deepEqual(statusBarItems.filter((item: object) => 'icon' in item || 'text' in item).map(({ id }: { id: string }) => id), ['pc'])
  assert.deepEqual(manifest.capabilities, [{ kind: 'settings:own' }])
})

test('두 대를 함께 보면 모든 표시 조합에서 서로 구별되고 아이콘이 겹치지 않는다', () => {
  for (const display of EVERY_DISPLAY) {
    const local = statusLine({ ...online, remote: false, name: '노트북' }, display, true)
    const remote = statusLine(online, display, true)
    const segments = [...local, ...remote]
    const order = segments.map(({ id }) => ITEMS.indexOf(id))
    assert.ok(order.every((at, index) => index === 0 || at > order[index - 1]))
    assert.ok(segments.every(({ text }) => text.length <= TEXT_LIMIT))
    const names = display.hostDisplay === 'name'
    assert.equal(local[0].text.startsWith('노트북'), names)
    assert.equal(local[0].icon, names ? undefined : 'terminal')
    assert.equal(remote[0].icon, names ? undefined : 'database')
    assert.equal(remote[0].text.startsWith('작업용 PC'), names)
    assert.equal(local.filter(({ icon }) => icon === 'terminal').length, names ? 0 : 1)
    assert.equal(remote.filter(({ icon }) => icon === 'database').length, names ? 0 : 1)
  }
})

test('기존 전체·간결은 GPU도 보이고 CPU만·RAM만·최소는 선택한 값만 보인다', () => {
  for (const showCpu of [true, false]) {
    for (const showRam of [true, false]) {
      assert.equal(parseDisplay({ showCpu, showRam }).showGpu, showCpu && showRam)
      assert.equal(parseDisplay({ showCpu, showRam, showGpu: 'auto' }).showGpu, showCpu && showRam)
      assert.equal(parseDisplay({ showCpu, showRam, showGpu: 'on' }).showGpu, true)
      assert.equal(parseDisplay({ showCpu, showRam, showGpu: 'off' }).showGpu, false)
      for (const showGpu of [true, false]) {
        assert.equal(parseDisplay({ showCpu, showGpu, showRam }).showGpu, showGpu)
      }
    }
  }
})

test('GPU 측정 불가와 0%를 구별하고 긴 이름보다 수치를 우선한다', () => {
  const source = { ...online, name: '작업'.repeat(10), now: { cpu: 100, gpu: 100, used: '2047.9', total: '2048.0', ram: 100 } }
  const [full] = statusLine(source, DEFAULT_DISPLAY, true)
  assert.equal(full.text.length, TEXT_LIMIT)
  assert.ok(full.text.endsWith('… CPU 100% · GPU 100% · RAM 2047.9/2048.0 GB (100%)'))
  const gpuOnly = { hostDisplay: 'hidden', showCpu: false, showRam: false } as const
  assert.deepEqual(draw(gpuOnly, { ...online, now: { ...SAMPLE, gpu: null } }), ['GPU —'])
  assert.deepEqual(draw(gpuOnly, { ...online, now: { ...SAMPLE, gpu: 0 } }), ['GPU 0%'])
})
