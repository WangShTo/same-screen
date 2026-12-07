import { create } from 'zustand'
import { PEN_COLORS, STROKE_WIDTHS, type GeometryShapeType, type Tool } from './types'

type CanvasUiState = {
  tool: Tool
  /** 记住最近在「图形」下拉里选中的图形，便于一键复用 */
  lastShapeTool: GeometryShapeType
  color: string
  strokeWidth: number
  setTool: (tool: Tool) => void
  setShapeTool: (shape: GeometryShapeType) => void
  setColor: (color: string) => void
  setStrokeWidth: (width: number) => void
}

/** 只放本地 UI 状态，共享的图元永远只在 Y.Map 里 */
export const useCanvasUi = create<CanvasUiState>((set) => ({
  tool: 'pen',
  lastShapeTool: 'rect',
  color: PEN_COLORS[2],
  strokeWidth: STROKE_WIDTHS[1],
  setTool: (tool) => set({ tool }),
  setShapeTool: (shape) => set({ tool: shape, lastShapeTool: shape }),
  setColor: (color) => set({ color }),
  setStrokeWidth: (strokeWidth) => set({ strokeWidth }),
}))
