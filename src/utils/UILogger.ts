/**
 * UI 结构化日志 / 诊断服务
 *
 * 目标：把"日志"升级为可回放的 UI 证据包。
 * - 每条 UI 事件写入 logs/ui_日期.jsonl（Electron），浏览器环境回退到 localStorage
 * - 提供 traceId，串联 点击 -> store -> engine -> 渲染
 * - 布局体检：视口溢出、关键区域重叠、手牌溢出
 * - 一键问题报告：截图 + DOM + 布局 + 游戏状态 + 最近日志
 */

export type UILogLevel = 'info' | 'warn' | 'error';

export interface UILogEvent {
  ts: string;
  seq: number;
  sessionId: string;
  traceId?: string;
  source: 'ui';
  level: UILogLevel;
  event: string;
  component?: string;
  uiId?: string;
  data?: Record<string, unknown>;
}

export interface UITrace {
  traceId: string;
  end: (data?: Record<string, unknown>) => void;
  fail: (reason: string, data?: Record<string, unknown>) => void;
}

interface UIRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface UIElementSnapshot {
  uiId: string;
  tag: string;
  rect: UIRect;
  display: string;
  visibility: string;
  position: string;
  zIndex: string;
  overflow: string;
  fontSize: string;
  visible: boolean;
}

interface UIIssue {
  type: string;
  [key: string]: unknown;
}

const PERSIST_KEY = 'cardgame.ui.events.v1';
const MAX_BUFFER = 500;
const MAX_PERSIST = 300;
const MAX_ERRORS = 50;

const round = (n: number): number => Math.round(n * 10) / 10;

const overlapArea = (a: UIRect, b: UIRect): number => {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  if (right <= left || bottom <= top) return 0;
  return (right - left) * (bottom - top);
};

const getIpcRenderer = (): any | null => {
  try {
    if (typeof window === 'undefined') return null;
    const requireFn = (window as any).require;
    if (typeof requireFn !== 'function') return null;
    const electron = requireFn('electron');
    return electron?.ipcRenderer ?? null;
  } catch {
    return null;
  }
};

const localStamp = (date = new Date()): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
};

class UILogger {
  private seq = 0;
  private traceSeq = 0;
  private sessionId = '';
  private initialized = false;
  private buffer: UILogEvent[] = [];
  private errors: Array<Record<string, unknown>> = [];
  private traceStack: string[] = [];
  private stateProvider: (() => unknown) | null = null;
  private persistTimer: number | null = null;
  private lastLayoutHash = '';
  private resizeTimer: number | null = null;

  init(): void {
    if (this.initialized) return;
    if (typeof window === 'undefined') return;
    this.initialized = true;
    this.sessionId = `s_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    window.addEventListener('error', (event) => {
      const errorEvent = event as ErrorEvent;
      this.recordError(
        'window.error',
        errorEvent.error || errorEvent.message,
        {
          filename: errorEvent.filename,
          lineno: errorEvent.lineno,
          colno: errorEvent.colno,
        },
      );
      this.log('window.error', {
        level: 'error',
        component: 'window',
        data: {
          message: errorEvent.message,
          filename: errorEvent.filename,
          lineno: errorEvent.lineno,
          colno: errorEvent.colno,
          stack: errorEvent.error instanceof Error ? errorEvent.error.stack : undefined,
        },
      });
    });

    window.addEventListener('unhandledrejection', (event) => {
      const reason = (event as PromiseRejectionEvent).reason;
      this.recordError('unhandledrejection', reason);
      this.log('unhandledrejection', {
        level: 'error',
        component: 'window',
        data: {
          message: reason instanceof Error ? reason.message : String(reason),
          stack: reason instanceof Error ? reason.stack : undefined,
        },
      });
    });

    window.addEventListener('resize', () => {
      if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => {
        this.resizeTimer = null;
        this.checkLayout('resize');
      }, 400);
    });

    window.addEventListener('beforeunload', () => this.flushPersist());

    this.log('session.start', {
      component: 'UILogger',
      data: {
        viewport: this.captureViewport(),
        userAgent: navigator.userAgent,
        url: location.href,
      },
    });
  }

  setStateProvider(provider: () => unknown): void {
    this.stateProvider = provider;
  }

  getSessionId(): string {
    return this.sessionId;
  }

  getCurrentTraceId(): string | undefined {
    return this.traceStack.length > 0 ? this.traceStack[this.traceStack.length - 1] : undefined;
  }

  event(
    event: string,
    data?: Record<string, unknown>,
    level: UILogLevel = 'info',
    options?: { component?: string; uiId?: string; traceId?: string },
  ): void {
    this.log(event, {
      level,
      component: options?.component,
      uiId: options?.uiId,
      traceId: options?.traceId ?? this.getCurrentTraceId(),
      data,
    });
  }

  error(event: string, error: unknown, data?: Record<string, unknown>): void {
    this.recordError(event, error, data);
    this.log(event, {
      level: 'error',
      component: 'ErrorBoundary',
      data: {
        ...(error instanceof Error
          ? { name: error.name, message: error.message, stack: error.stack }
          : { message: String(error) }),
        ...data,
      },
    });
  }

  begin(name: string, data?: Record<string, unknown>): UITrace {
    const traceId = `t_${Date.now().toString(36)}_${++this.traceSeq}`;
    this.traceStack.push(traceId);
    this.log(`${name}.start`, { level: 'info', component: 'UILogger', traceId, data });
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let finished = false;

    const finish = (
      finishEvent: string,
      level: UILogLevel,
      extra?: Record<string, unknown>,
    ) => {
      if (finished) return;
      finished = true;
      const index = this.traceStack.lastIndexOf(traceId);
      if (index >= 0) this.traceStack.splice(index, 1);
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      this.log(finishEvent, {
        level,
        component: 'UILogger',
        traceId,
        data: {
          ...data,
          durationMs: Math.round((now - startedAt) * 10) / 10,
          ...extra,
        },
      });
    };

    return {
      traceId,
      end: (extra) => finish(`${name}.done`, 'info', extra),
      fail: (reason, extra) => finish(`${name}.rejected`, 'warn', { reason, ...extra }),
    };
  }

  withTrace<T>(name: string, data: Record<string, unknown> | undefined, fn: () => T): T {
    const trace = this.begin(name, data);
    try {
      const result = fn();
      trace.end({ ok: Boolean(result) });
      return result;
    } catch (error) {
      trace.fail('exception', { message: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  }

  /** 视口 / 缩放信息 */
  captureViewport(): Record<string, number> {
    if (typeof window === 'undefined') return {};
    const zoom = window.innerWidth > 0 ? window.outerWidth / window.innerWidth : 1;
    return {
      width: window.innerWidth,
      height: window.innerHeight,
      screenWidth: window.screen?.width ?? 0,
      screenHeight: window.screen?.height ?? 0,
      devicePixelRatio: window.devicePixelRatio || 1,
      zoom: Math.round(zoom * 1000) / 1000,
    };
  }

  /** 收集所有 [data-ui] 元素的位置与关键样式 */
  collectLayoutSnapshot(): UIElementSnapshot[] {
    if (typeof document === 'undefined') return [];
    const nodes = Array.from(document.querySelectorAll<HTMLElement>('[data-ui]'));
    return nodes.map((element) => {
      const rect = element.getBoundingClientRect();
      const style = window.getComputedStyle(element);
      return {
        uiId: element.getAttribute('data-ui') || '',
        tag: element.tagName.toLowerCase(),
        rect: {
          x: round(rect.x),
          y: round(rect.y),
          width: round(rect.width),
          height: round(rect.height),
        },
        display: style.display,
        visibility: style.visibility,
        position: style.position,
        zIndex: style.zIndex,
        overflow: style.overflow,
        fontSize: style.fontSize,
        visible:
          rect.width > 0 &&
          rect.height > 0 &&
          style.display !== 'none' &&
          style.visibility !== 'hidden',
      };
    });
  }

  /** 布局体检：只在发现新问题时记录，避免日志噪音 */
  checkLayout(reason: string): void {
    if (typeof document === 'undefined') return;

    const viewport = this.captureViewport();
    const issues: UIIssue[] = [];
    const documentElement = document.documentElement;
    const tolerance = 1;

    if (documentElement.scrollWidth > (viewport.width || 0) + tolerance) {
      issues.push({
        type: 'document.overflow-x',
        scrollWidth: documentElement.scrollWidth,
        viewportWidth: viewport.width,
      });
    }
    if (documentElement.scrollHeight > (viewport.height || 0) + tolerance) {
      issues.push({
        type: 'document.overflow-y',
        scrollHeight: documentElement.scrollHeight,
        viewportHeight: viewport.height,
      });
    }

    const snapshots = this.collectLayoutSnapshot();
    const byId = new Map(snapshots.map((item) => [item.uiId, item]));
    const regionIds = new Set(
      Array.from(document.querySelectorAll<HTMLElement>('[data-ui-layout="region"]'))
        .map((element) => element.getAttribute('data-ui') || '')
        .filter(Boolean),
    );

    for (const item of snapshots) {
      if (!item.visible || !regionIds.has(item.uiId)) continue;
      const { x, y, width, height } = item.rect;
      if (
        x < -tolerance ||
        y < -tolerance ||
        x + width > (viewport.width || 0) + tolerance ||
        y + height > (viewport.height || 0) + tolerance
      ) {
        issues.push({
          type: 'element.out-of-viewport',
          uiId: item.uiId,
          rect: item.rect,
          viewport,
        });
      }
    }

    const hand = byId.get('hand.cards');
    if (hand?.visible) {
      const handElement = document.querySelector<HTMLElement>('[data-ui="hand.cards"]');
      if (handElement && handElement.scrollWidth > handElement.clientWidth + 2) {
        issues.push({
          type: 'hand.overflow',
          scrollWidth: handElement.scrollWidth,
          clientWidth: handElement.clientWidth,
        });
      }
    }

    const overlapPairs: Array<[string, string]> = [
      ['action.buttons', 'hand.cards'],
      ['board.log', 'hand.cards'],
    ];
    for (const [first, second] of overlapPairs) {
      const a = byId.get(first);
      const b = byId.get(second);
      if (!a?.visible || !b?.visible) continue;
      const area = overlapArea(a.rect, b.rect);
      if (area > 100) {
        issues.push({
          type: 'element.overlap',
          a: first,
          b: second,
          area: Math.round(area),
          rectA: a.rect,
          rectB: b.rect,
        });
      }
    }

    if (issues.length === 0) {
      this.lastLayoutHash = '';
      return;
    }

    const hash = JSON.stringify(issues);
    if (reason !== 'report' && hash === this.lastLayoutHash) return;
    this.lastLayoutHash = hash;

    this.log('layout.issue', {
      level: 'warn',
      component: 'UILogger',
      data: { reason, viewport, issues },
    });
  }

  /** 一键问题报告：Electron 下写目录（含截图），浏览器下下载 JSON */
  async reportIssue(): Promise<{
    success: boolean;
    mode?: 'electron' | 'browser';
    dir?: string;
    relativeDir?: string;
    filePath?: string;
    error?: string;
  }> {
    this.checkLayout('report');
    this.flushPersist();

    const reportId = `ui-issue_${localStamp()}_${Math.random().toString(36).slice(2, 6)}`;
    const layout = this.collectLayoutSnapshot();
    const report = {
      reportId,
      createdAt: new Date().toISOString(),
      sessionId: this.sessionId,
      url: typeof location !== 'undefined' ? location.href : '',
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      viewport: this.captureViewport(),
      screenshot: getIpcRenderer() ? 'screenshot.png' : 'unavailable (browser)',
      gameState: this.stateProvider ? this.safeClone(this.stateProvider()) : null,
      recentEvents: this.buffer.slice(-300),
      recentErrors: this.errors.slice(-MAX_ERRORS),
      layout,
    };

    const ipc = getIpcRenderer();
    if (ipc) {
      try {
        const domHtml =
          typeof document !== 'undefined' ? document.documentElement.outerHTML : '';
        const result = await ipc.invoke('save-ui-issue', {
          reportId,
          report,
          layout,
          domHtml,
        });
        if (result?.success) {
          this.log('ui.report.created', {
            level: 'info',
            component: 'UILogger',
            data: { reportId, dir: result.relativeDir || result.dir },
          });
        }
        return { mode: 'electron', ...result };
      } catch (error) {
        return {
          success: false,
          mode: 'electron',
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }

    // 浏览器回退：下载 JSON（包含布局、状态、日志；无截图）
    try {
      const fileName = `${reportId}.json`;
      this.download(fileName, JSON.stringify(report, null, 2), 'application/json');
      this.log('ui.report.created', {
        level: 'info',
        component: 'UILogger',
        data: { reportId, filePath: fileName, mode: 'browser' },
      });
      return { success: true, mode: 'browser', filePath: fileName };
    } catch (error) {
      return {
        success: false,
        mode: 'browser',
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /** 浏览器环境下载最近 UI 日志 */
  downloadLogs(): void {
    const payload = {
      sessionId: this.sessionId,
      exportedAt: new Date().toISOString(),
      viewport: this.captureViewport(),
      events: this.buffer.slice(-MAX_BUFFER),
      errors: this.errors,
    };
    this.download(
      `ui-log_${localStamp()}.json`,
      JSON.stringify(payload, null, 2),
      'application/json',
    );
  }

  private log(
    event: string,
    options: {
      level?: UILogLevel;
      component?: string;
      uiId?: string;
      traceId?: string;
      data?: Record<string, unknown>;
    } = {},
  ): void {
    const entry: UILogEvent = {
      ts: new Date().toISOString(),
      seq: ++this.seq,
      sessionId: this.sessionId,
      traceId: options.traceId,
      source: 'ui',
      level: options.level || 'info',
      event,
      component: options.component,
      uiId: options.uiId,
      data: options.data ? this.safeClone(options.data) as Record<string, unknown> : undefined,
    };

    this.buffer.push(entry);
    if (this.buffer.length > MAX_BUFFER) {
      this.buffer.splice(0, this.buffer.length - MAX_BUFFER);
    }

    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('ui-log', { detail: entry }));
      } catch {
        // 忽略派发失败
      }
    }

    this.persistSoon();
  }

  private recordError(
    type: string,
    error: unknown,
    data?: Record<string, unknown>,
  ): void {
    this.errors.push({
      ts: new Date().toISOString(),
      type,
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
      ...data,
    });
    if (this.errors.length > MAX_ERRORS) {
      this.errors.splice(0, this.errors.length - MAX_ERRORS);
    }
  }

  private persistSoon(): void {
    if (this.persistTimer !== null) return;
    this.persistTimer = window.setTimeout(() => {
      this.persistTimer = null;
      this.flushPersist();
    }, 800);
  }

  private flushPersist(): void {
    try {
      const payload = JSON.stringify({
        sessionId: this.sessionId,
        updatedAt: new Date().toISOString(),
        events: this.buffer.slice(-MAX_PERSIST),
        errors: this.errors,
      });
      window.localStorage.setItem(PERSIST_KEY, payload);
    } catch {
      // localStorage 可能被禁用或超出配额，忽略
    }
  }

  private download(fileName: string, content: string, mime: string): void {
    const blob = new Blob([content], { type: `${mime};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  private safeClone<T>(value: T): unknown {
    if (value === undefined) return null;
    const seen = new WeakSet<object>();
    try {
      return JSON.parse(
        JSON.stringify(value, (_key, item) => {
          if (typeof item === 'function' || typeof item === 'symbol') return undefined;
          if (typeof item === 'bigint') return item.toString();
          if (item instanceof Error) {
            return { name: item.name, message: item.message, stack: item.stack };
          }
          if (typeof Node !== 'undefined' && item instanceof Node) {
            return `[DOM ${item.nodeName}]`;
          }
          if (typeof item === 'object' && item !== null) {
            if (seen.has(item)) return '[Circular]';
            seen.add(item);
          }
          return item;
        }),
      );
    } catch (error) {
      return {
        __serializeError: true,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }
}

const globalScope = globalThis as any;

export function getUILogger(): UILogger {
  if (!globalScope.__cardgameUILogger) {
    globalScope.__cardgameUILogger = new UILogger();
  }
  return globalScope.__cardgameUILogger;
}

export const uiLogger = getUILogger();

export default uiLogger;
