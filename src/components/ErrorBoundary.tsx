import React from 'react';
import { uiLogger } from '../utils/UILogger';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error?: Error;
}

/**
 * 全局渲染错误边界
 * 捕获 React 渲染/生命周期错误，写入 UI 日志并允许一键导出诊断报告
 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    uiLogger.error('react.errorBoundary', error, {
      componentStack: info.componentStack || '',
    });
  }

  private handleExport = async () => {
    const result = await uiLogger.reportIssue();
    if (result.success) {
      alert(`诊断报告已生成：${result.relativeDir || result.filePath || result.dir}`);
    } else {
      alert(`导出失败：${result.error || '未知错误'}`);
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: '100vh',
            padding: '48px 24px',
            background: '#161b22',
            color: '#e6edf3',
            fontFamily: 'system-ui, -apple-system, "Microsoft YaHei", sans-serif',
          }}
        >
          <h1 style={{ fontSize: 22, marginBottom: 12 }}>界面出错了</h1>
          <p style={{ color: '#9da7b3', marginBottom: 20 }}>
            错误已写入 UI 日志，可导出诊断报告用于排查。
          </p>
          <pre
            style={{
              maxWidth: 900,
              padding: 16,
              overflow: 'auto',
              background: '#0d1117',
              border: '1px solid #30363d',
              borderRadius: 8,
              color: '#ff7b72',
              fontSize: 13,
              whiteSpace: 'pre-wrap',
            }}
          >
            {this.state.error?.stack || this.state.error?.message || '未知错误'}
          </pre>
          <div style={{ display: 'flex', gap: 12, marginTop: 20 }}>
            <button
              onClick={() => window.location.reload()}
              style={{
                padding: '8px 18px',
                border: 'none',
                borderRadius: 6,
                background: '#238636',
                color: '#fff',
                cursor: 'pointer',
              }}
            >
              重新加载
            </button>
            <button
              onClick={this.handleExport}
              style={{
                padding: '8px 18px',
                border: 'none',
                borderRadius: 6,
                background: '#1f6feb',
                color: '#fff',
                cursor: 'pointer',
              }}
            >
              导出诊断报告
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
