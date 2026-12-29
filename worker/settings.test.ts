import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'
import { formFromSettings, parseForm } from './settings'

const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'))
const DEFAULTS: Record<string, unknown> = Object.fromEntries(
  manifest.contributes.settings.map((setting: { key: string; default: unknown }) => [setting.key, setting.default])
)
const parse = (change: Record<string, unknown> = {}) => parseForm(formFromSettings({ ...DEFAULTS, ...change }))
test('기본값은 내 PC만, 80%, 90%다', () => {
  assert.deepEqual(parse().targets, { local: { sshHost: null, name: '', warn: 80, danger: 90 }, remote: null })
})

test('기존 대상과 SSH 설정을 유지하며 둘 다 선택할 수 있다', () => {
  const input = { sshHost: 'my-pc', remoteName: '작업용 PC' }
  for (const target of ['local', 'remote', 'both']) {
    const parsed = parse({ ...input, target })
    assert.ok(parsed.ok)
    assert.deepEqual(parsed.targets.local, target === 'remote' ? null : parse().targets.local)
    assert.deepEqual(parsed.targets.remote, target === 'local' ? null : {
      sshHost: 'my-pc', name: '작업용 PC', warn: 80, danger: 90
    })
    assert.deepEqual(parsed.values, { ...input, target, warnPercent: 80, dangerPercent: 90 })
  }
  assert.equal(parse({ target: 'remote', sshHost: ' me@my-pc ' }).targets.remote?.sshHost, 'me@my-pc')
  const incomplete = parse({ target: 'both' })
  assert.equal(incomplete.ok, false)
  assert.deepEqual(incomplete.targets, parse().targets)
})

test('ssh 옵션이나 셸 문자로 읽힐 호스트와 범위 밖 숫자를 거절한다', () => {
  for (const sshHost of ['-oProxyCommand=x', 'a b', 'a;b', '$(x)', '`x`', '']) {
    assert.equal(parse({ target: 'remote', sshHost }).ok, false, sshHost)
  }
  for (const change of [{ warnPercent: 0 }, { warnPercent: '80.5' }, { dangerPercent: 101 }]) {
    assert.equal(parse(change).ok, false, JSON.stringify(change))
  }
})
