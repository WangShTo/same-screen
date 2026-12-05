import { Component, type ErrorInfo, type ReactNode } from 'react'

type Props = {
  children: ReactNode
  fallbackText?: string
}

type State = {
  hasError: boolean
  message: string
}

/**
 * 子树级错误边界：防止弱网下懒加载 chunk 失败或渲染异常导致整页白屏。
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || '加载失败' }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack)
  }

  render() {
    if (!this.state.hasError) return this.props.children
    return (
      <div className="grid h-full min-h-40 place-items-center bg-ink px-6 text-center">
        <div>
          <p className="text-xs text-fg-dim">{this.props.fallbackText ?? '页面加载出错'}</p>
          <p className="mt-1 font-mono text-[11px] text-fg-faint">{this.state.message}</p>
          <div className="mt-4 flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="rounded-lg border border-line px-3 py-1.5 text-xs text-fg-dim hover:text-fg"
            >
              重试
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-lg bg-panel-2 px-3 py-1.5 text-xs text-fg hover:opacity-90"
            >
              刷新页面
            </button>
          </div>
        </div>
      </div>
    )
  }
}
