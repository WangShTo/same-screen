/**
 * Durable Object 存储编解码与无损压缩工具（Web 标准 CompressionStream('gzip')，零外部依赖）。
 * 超过阈值的 Yjs update / snapshot / doc 在落盘前自动尝试 gzip 压缩；仅在压缩后更小时启用，
 * 保证绝不负压缩且 100% 无损还原。
 */

export type StoredPayload = {
  data: string
  /** 1 表示 data 为 gzip 压缩后的 base64；缺省表示原始 Yjs 二进制的 base64 */
  z?: 1
  rawBytes: number
  storedBytes: number
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

async function runStream(
  bytes: Uint8Array,
  transform: CompressionStream | DecompressionStream,
): Promise<Uint8Array> {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const stream = new Blob([copy.buffer]).stream().pipeThrough(transform)
  const buf = await new Response(stream).arrayBuffer()
  return new Uint8Array(buf)
}

export function gzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  return runStream(bytes, new CompressionStream('gzip'))
}

export function gunzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  return runStream(bytes, new DecompressionStream('gzip'))
}

export async function encodeStoredPayload(
  bytes: Uint8Array,
  minCompressBytes = 512,
): Promise<StoredPayload> {
  const rawBytes = bytes.byteLength
  if (rawBytes >= minCompressBytes) {
    try {
      const gz = await gzipBytes(bytes)
      if (gz.byteLength < rawBytes) {
        return {
          data: bytesToBase64(gz),
          z: 1,
          rawBytes,
          storedBytes: gz.byteLength,
        }
      }
    } catch {
      // 压缩失败时降级原样落盘，不丢数据
    }
  }
  return {
    data: bytesToBase64(bytes),
    rawBytes,
    storedBytes: rawBytes,
  }
}

export async function decodeStoredPayload(data: string, z?: 1): Promise<string> {
  if (z !== 1) return data
  const plain = await gunzipBytes(base64ToBytes(data))
  return bytesToBase64(plain)
}
