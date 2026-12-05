/**
 * 生成唯一 id。
 *
 * `crypto.randomUUID()` 只在**安全上下文**（https 或 localhost）里存在：
 * 手机用 `http://192.168.x.x:5173` 打开时它是 undefined，会直接抛
 * `crypto.randomUUID is not a function` 把首屏炸掉。
 * 所以优先用它，拿不到时退回 `crypto.getRandomValues()`（非安全上下文也有），
 * 再兜底 Math.random，自己拼一个 v4 UUID。
 */
export function newId(): string {
  const c = globalThis.crypto
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()

  const bytes = new Uint8Array(16)
  if (c && typeof c.getRandomValues === 'function') {
    c.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256)
  }

  // 按 v4 规则打上版本位和变体位
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80

  const hex: string[] = []
  for (const byte of bytes) hex.push(byte.toString(16).padStart(2, '0'))
  const s = hex.join('')
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`
}
