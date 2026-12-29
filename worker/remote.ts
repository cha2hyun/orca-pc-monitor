// SSH 너머의 Windows PC. 사용자의 ssh 설정과 키를 그대로 쓰고, 비밀번호나 새 호스트 키를 묻거나 받아들이지 않는다.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { probeSource } from './probe'
import { SourceError, type FailureKind, type Source } from './source'

const POWERSHELL = 'powershell.exe -NoProfile -NonInteractive -Command -'
/** SSH로 들어간 WSL에는 Windows 경로가 PATH에 없을 때가 많다. */
const POWERSHELL_FROM_WSL = `/mnt/c/Windows/System32/WindowsPowerShell/v1.0/${POWERSHELL}`

const OPTIONS = [
  'BatchMode=yes',
  'StrictHostKeyChecking=yes',
  'UpdateHostKeys=no',
  'ConnectTimeout=10',
  'LogLevel=ERROR',
  // 별칭에 적힌 포트 전달이나 공유 연결을 건드리면 사용자의 다른 SSH 세션이 끊길 수 있다.
  'ClearAllForwardings=yes',
  'ControlMaster=no',
  'ControlPath=none',
  'ForwardAgent=no',
  'ForwardX11=no',
  'PermitLocalCommand=no',
  'RemoteCommand=none'
]

export type Launch = (host: string, command: string) => ChildProcessWithoutNullStreams

const ssh: Launch = (host, command) => spawn('ssh', sshArguments(host, command), { windowsHide: true })

export function sshArguments(host: string, command: string): string[] {
  return ['-T', ...OPTIONS.flatMap((option) => ['-o', option]), '--', host, command]
}

export function remoteSource(host: string, launch: Launch = ssh): Source {
  let source = probeSource(launch(host, POWERSHELL), explainSshExit)
  let triedWsl = false
  let closed = false
  return {
    async sample() {
      try {
        return await source.sample()
      } catch (error) {
        if (triedWsl || closed || !(error instanceof SourceError) || error.kind !== 'unsupported') {
          throw error
        }
        triedWsl = true
        source = probeSource(launch(host, POWERSHELL_FROM_WSL), explainSshExit)
        return source.sample()
      }
    },
    close() {
      closed = true
      source.close()
    }
  }
}

/** ssh 자신의 실패는 255, 그 밖은 원격 명령의 종료 코드다. */
export function explainSshExit(code: number | null, errors: string): FailureKind {
  if (code === 126 || code === 127) {
    return 'unsupported'
  }
  if (code !== null && code !== 255) {
    return 'probe'
  }
  if (/host key verification failed|host identification has changed|host key is known/i.test(errors)) {
    return 'host-key'
  }
  if (/permission denied|too many authentication failures/i.test(errors)) {
    return 'auth'
  }
  return /could not resolve hostname/i.test(errors) ? 'unknown-host' : 'offline'
}
