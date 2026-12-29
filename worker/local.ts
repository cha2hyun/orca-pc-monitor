// 이 플러그인이 도는 컴퓨터. macOS와 Linux는 운영체제 카운터를 바로 읽고 Windows는 probe.ts를 쓴다.
import { execFile, spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { cpus, hostname, totalmem } from 'node:os'
import { probeSource } from './probe'
import { SourceError, type Counters, type Source } from './source'

export function localSource(platform: NodeJS.Platform = process.platform): Source {
  if (platform === 'win32') {
    const powershell = `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
    const child = spawn(powershell, ['-NoProfile', '-NonInteractive', '-Command', '-'], { windowsHide: true })
    return probeSource(child, () => 'probe')
  }
  return {
    async sample() {
      const total = totalmem()
      const [used, gpu] = platform === 'darwin'
        ? await Promise.all([vmStat().then(macUsed), macGpu()])
        : [linuxUsed(await meminfo()), null]
      if (used === null || used > total) {
        throw new SourceError('probe')
      }
      return { computer: hostname().replace(/\.local$/, ''), cpu: cpuTimes(), gpu, memory: { used, total }, wsl: null }
    },
    close: () => undefined
  }
}

function cpuTimes(): Counters['cpu'] {
  let busy = 0
  let idle = 0
  for (const { times } of cpus()) {
    busy += times.user + times.nice + times.sys + times.irq
    idle += times.idle
  }
  return { busy, total: busy + idle, wraps: false }
}

/** GPU만 응답이 없으면 이번 GPU 값만 비운다. 하위 클라이언트나 프로세스 목록은 읽지 않는다. */
function macGpu(): Promise<number | null> {
  return new Promise((resolve) => {
    const args = ['-r', '-c', 'IOAccelerator', '-d', '1', '-l']
    execFile('/usr/sbin/ioreg', args, { timeout: 800, killSignal: 'SIGKILL' }, (error, stdout) => {
      resolve(error ? null : macGpuUsage(stdout))
    })
  })
}

/** 장치 전체 사용률만 읽고, 여러 장치가 있으면 가장 바쁜 한 대의 값을 쓴다. */
export function macGpuUsage(text: string): number | null {
  let highest: number | null = null
  for (const line of text.split('\n')) {
    if (!line.includes('"PerformanceStatistics"')) {
      continue
    }
    const match = /"Device Utilization %"\s*=\s*(\d+(?:\.\d+)?)\s*[,}]/.exec(line)
      ?? /"GPU Activity\(%\)"\s*=\s*(\d+(?:\.\d+)?)\s*[,}]/.exec(line)
    if (match && Number(match[1]) <= 100) {
      highest = Math.max(highest ?? 0, Number(match[1]))
    }
  }
  return highest
}

function vmStat(): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/vm_stat', { timeout: 3_000 }, (error, stdout) =>
      error ? reject(new SourceError('probe')) : resolve(stdout)
    )
  })
}

function meminfo(): Promise<string> {
  return readFile('/proc/meminfo', 'utf8').catch(() => {
    throw new SourceError('probe')
  })
}

/** 활성 상태 보기의 "사용된 메모리"와 같은 셈: 앱 메모리 + 와이어드 + 압축됨. 파일 캐시는 빼야 늘 가득 차 보이지 않는다. */
export function macUsed(text: string): number | null {
  const pageSize = Number(/page size of (\d+) bytes/.exec(text)?.[1])
  const pages = (label: string): number => Number(new RegExp(`^${label}:\\s+(\\d+)\\.`, 'm').exec(text)?.[1])
  const used =
    pageSize *
    (pages('Anonymous pages') -
      pages('Pages purgeable') +
      pages('Pages wired down') +
      pages('Pages occupied by compressor'))
  return used > 0 ? used : null
}

export function linuxUsed(text: string): number | null {
  const kilobytes = (label: string): number => Number(new RegExp(`^${label}:\\s+(\\d+) kB$`, 'm').exec(text)?.[1])
  const used = 1_024 * (kilobytes('MemTotal') - kilobytes('MemAvailable'))
  return used > 0 ? used : null
}
