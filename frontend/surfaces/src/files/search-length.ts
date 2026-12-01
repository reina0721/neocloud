export function fileSearchWordTooLong(value: string, limit: number): boolean {
  // 与 Huma 一样按 Unicode 码点计数。UTF-16 单元数可以比码点数大。
  return value.length > limit && Array.from(value).length > limit;
}
