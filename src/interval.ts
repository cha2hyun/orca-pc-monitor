// 새로고침 간격. 패널과 워커가 같은 범위로 검사한다. 단위는 모두 초다.
export const MIN_INTERVAL = 2
export const MAX_INTERVAL = 300
export const DEFAULT_INTERVAL = 5
export const INTERVAL_PRESETS = [2, 5, 10, 30, 60]

export function parseInterval(text: string): number | null {
  return parseInteger(text, MIN_INTERVAL, MAX_INTERVAL)
}

export function parseInteger(text: string, minimum: number, maximum: number): number | null {
  const value = Number(text.trim())
  return /^\d+$/.test(text.trim()) && value >= minimum && value <= maximum ? value : null
}
