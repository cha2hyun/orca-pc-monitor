import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { assert, test } from 'orca/testing'
import { explainSshExit, remoteSource, sshArguments } from './remote'
import type { SourceError } from './source'

const kindOf = (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => 'ok',
    (error: SourceError) => error.kind
  )

/** 명령마다 정해 둔 종료 코드로 끝나거나 답 한 줄을 주는 ssh. */
function launcher(outcomes: (number | string)[]) {
  const commands: string[] = []
  const launch = (_host: string, command: string) => {
    const outcome = outcomes[commands.length]
    commands.push(command)
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill: () => child.emit('close', null)
    })
    setImmediate(() => (typeof outcome === 'number' ? child.emit('close', outcome) : child.stdout.write(outcome)))
    return child as never
  }
  return { commands, launch }
}
const ANSWER = '@pc-monitor {"name":[80,67],"cpu":{"idle":1,"time":2},"total":4,"free":1,"wsl":null}\n'

test('묻지 않고, 새 호스트 키를 받지 않고, 별칭의 포트 전달과 공유 연결을 건드리지 않는다', () => {
  const args = sshArguments('my-pc', 'probe')
  for (const option of ['BatchMode=yes', 'StrictHostKeyChecking=yes', 'ClearAllForwardings=yes', 'ControlPath=none']) {
    assert.ok(args.includes(option), option)
  }
  assert.deepEqual(args.slice(-3), ['--', 'my-pc', 'probe'])
})

test('ssh의 실패를 사람이 고칠 수 있는 이유로 나눈다', () => {
  const cases: [number | null, string, string][] = [
    [255, 'user@my-pc: Permission denied (publickey,password).', 'auth'],
    [255, 'No ED25519 host key is known for my-pc and you have requested strict checking.', 'host-key'],
    [255, '@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @\nHost key verification failed.', 'host-key'],
    [255, 'ssh: Could not resolve hostname my-pc: nodename nor servname provided', 'unknown-host'],
    [255, 'ssh: connect to host my-pc port 22: Operation timed out', 'offline'],
    [255, '', 'offline'],
    [null, '', 'offline'],
    [127, 'sh: powershell.exe: command not found', 'unsupported'],
    [1, '', 'probe']
  ]
  for (const [code, errors, kind] of cases) {
    assert.equal(explainSshExit(code, errors), kind, errors)
  }
})

test('powershell.exe가 PATH에 없는 WSL이면 Windows 쪽 경로로 다시 부른다', async () => {
  const { commands, launch } = launcher([127, ANSWER])
  assert.equal((await remoteSource('my-wsl', launch).sample()).computer, 'PC')
  assert.equal(commands.length, 2)
  assert.ok(commands[1].startsWith('/mnt/c/Windows/'))
})

test('Windows도 WSL도 아니면 한 번만 더 해 보고 지원하지 않는다고 알린다', async () => {
  const { commands, launch } = launcher([127, 127])
  assert.equal(await kindOf(remoteSource('my-linux', launch).sample()), 'unsupported')
  assert.equal(commands.length, 2)
  const refused = launcher([255])
  assert.equal(await kindOf(remoteSource('my-pc', refused.launch).sample()), 'offline')
  assert.equal(refused.commands.length, 1)
})
