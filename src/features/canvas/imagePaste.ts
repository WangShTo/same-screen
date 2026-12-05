import { MAX_IMAGE_DATA_URL_LEN } from './types'

const MAX_SOURCE_EDGE = 1024
const MAX_DISPLAY_W = 560
const MAX_DISPLAY_H = 420
const QUALITIES = [0.78, 0.62, 0.46, 0.34] as const
const SCALES = [1, 0.78, 0.6, 0.45] as const

export type CompressedCanvasImage = {
  src: string
  w: number
  h: number
}

function loadBlobAsImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('无法解析图片'))
    }
    img.src = url
  })
}

function encodeCanvas(canvas: HTMLCanvasElement, quality: number): string {
  const webp = canvas.toDataURL('image/webp', quality)
  // Safari 老版本可能不支持 webp 编码并退回 image/png，此时改用 jpeg 更小
  if (webp.startsWith('data:image/webp')) return webp
  return canvas.toDataURL('image/jpeg', quality)
}

/**
 * 将粘贴/上传的截图压缩为 <= 72 KB 的 WebP/JPEG data URL：
 * - 保证单条 Yjs update + base64 远低于 DO 128 KiB 单值上限，同步快且完整进入回放；
 * - 返回等比缩放后的画板展示宽高，贴上即可直接圈画。
 */
export async function compressImageBlob(blob: Blob): Promise<CompressedCanvasImage> {
  const img = await loadBlobAsImage(blob)
  const naturalW = img.naturalWidth || img.width
  const naturalH = img.naturalHeight || img.height
  if (naturalW <= 0 || naturalH <= 0) {
    throw new Error('图片尺寸无效')
  }

  const baseScale = Math.min(1, MAX_SOURCE_EDGE / Math.max(naturalW, naturalH))
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('浏览器不支持画布压缩')

  let src = ''
  outer: for (const stepScale of SCALES) {
    const targetW = Math.max(1, Math.round(naturalW * baseScale * stepScale))
    const targetH = Math.max(1, Math.round(naturalH * baseScale * stepScale))
    canvas.width = targetW
    canvas.height = targetH
    ctx.clearRect(0, 0, targetW, targetH)
    ctx.drawImage(img, 0, 0, targetW, targetH)

    for (const q of QUALITIES) {
      const candidate = encodeCanvas(canvas, q)
      src = candidate
      if (candidate.length <= MAX_IMAGE_DATA_URL_LEN) break outer
    }
  }

  if (!src || src.length > MAX_IMAGE_DATA_URL_LEN) {
    throw new Error('图片过大，压缩后仍超出限制')
  }

  const displayScale = Math.min(1, MAX_DISPLAY_W / naturalW, MAX_DISPLAY_H / naturalH)
  return {
    src,
    w: Math.max(60, Math.round(naturalW * displayScale)),
    h: Math.max(60, Math.round(naturalH * displayScale)),
  }
}
