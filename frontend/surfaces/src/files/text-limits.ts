export function textWriteLimit(limits: Readonly<{ maxFileBytes: number; maxTextBytes: number }>) {
  return Math.min(limits.maxFileBytes, limits.maxTextBytes);
}
