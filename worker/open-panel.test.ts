import { assert, test } from 'orca/testing'
import { cliPath, pluginKey } from './open-panel'

test('실행 중인 Orca 안의 CLI를 쓴다', () => {
  const mac = '/Applications/Orca.app/Contents/Resources'
  assert.equal(cliPath('darwin', `${mac}/runtime/orca-runtime`, undefined), `${mac}/bin/orca`)
  assert.equal(cliPath('darwin', '/opt/bin/node', mac), `${mac}/bin/orca`)
  assert.equal(cliPath('darwin', '/opt/bin/node', undefined), 'orca')
  assert.equal(cliPath('win32', 'C:\\orca\\orca.exe', 'C:\\orca\\resources'), 'C:\\orca\\resources\\bin\\orca.exe')
  assert.equal(cliPath('win32', 'C:\\orca\\orca.exe', undefined), 'orca.exe')
})

test('플러그인 키는 설치 폴더에서 읽고 개발 폴더는 local이다', () => {
  assert.equal(pluginKey('/data/plugins/acme.pc-monitor/abc123'), 'acme.pc-monitor')
  assert.equal(pluginKey('/home/me/plugins/pc-monitor'), 'local.pc-monitor')
})
