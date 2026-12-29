import { totalmem } from 'node:os'
import { assert, test } from 'orca/testing'
import { linuxUsed, localSource, macGpuUsage, macUsed } from './local'

const VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                    50604.
Pages wired down:                             200000.
Pages purgeable:                                5000.
File-backed pages:                            155257.
Anonymous pages:                              305000.
Pages stored in compressor:                   646991.
Pages occupied by compressor:                 100000.
`

test('macOS는 앱 메모리, 와이어드, 압축됨을 더하고 파일 캐시는 뺀다', () => {
  assert.equal(macUsed(VM_STAT), 600_000 * 16_384)
  assert.equal(macUsed(VM_STAT.replace('Pages wired down', 'Pages wired')), null)
  assert.equal(macUsed(''), null)
})

test('Linux는 전체에서 바로 쓸 수 있는 양을 뺀다', () => {
  assert.equal(linuxUsed('MemTotal:       1000 kB\nMemFree:         100 kB\nMemAvailable:    600 kB\n'), 400 * 1_024)
  assert.equal(linuxUsed('MemTotal:       1000 kB\nMemFree:         100 kB\n'), null)
})

test('이 컴퓨터를 실제로 재면 카운터가 늘고 메모리가 전체보다 작다', async () => {
  const source = localSource()
  try {
    const before = await source.sample()
    await new Promise((resolve) => setTimeout(resolve, 300))
    const after = await source.sample()
    assert.ok(after.cpu.total > before.cpu.total)
    assert.ok(after.cpu.busy >= before.cpu.busy)
    assert.ok(after.memory.used > 0 && after.memory.used < after.memory.total)
    assert.ok(Math.abs(after.memory.total - totalmem()) < 1_024)
  } finally {
    source.close()
  }
})

test('맥은 장치별 GPU 사용률 중 최댓값을 쓰고 렌더러, 타일러, 메모리를 더하지 않는다', () => {
  const stats = (data: string) => `  "PerformanceStatistics" = {${data}}`
  const igpu = stats('"Device Utilization %"=32,"Tiler Utilization %"=70,"Renderer Utilization %"=80')
  const dgpu = stats('"GPU Activity(%)"=49')
  assert.equal(macGpuUsage(igpu), 32)
  assert.equal(macGpuUsage([igpu, dgpu].join('\n')), 49)
  assert.equal(macGpuUsage(stats('"Device Utilization %"=0,"GPU Activity(%)"=80')), 0)
  assert.equal(macGpuUsage(stats('"Device Utilization %"=101')), null)
  assert.equal(macGpuUsage(stats('"GPU Memory"=2147483648,"Renderer Utilization %"=64')), null)
  assert.equal(macGpuUsage(''), null)
})
