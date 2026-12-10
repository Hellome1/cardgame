/**
 * 日志服务 - 将控制台日志和游戏记录分别保存到项目目录
 */

// 检测是否在Electron环境中
const isElectron = (): boolean => {
  // 使用最可靠的检测方式：检查 window.process.type
  if (typeof window !== 'undefined' && 
      typeof window.process === 'object' && 
      (window.process as any).type === 'renderer') {
    return true;
  }
  return false;
};

// 安全序列化单个 console 参数（处理循环引用、Error、DOM 节点）
const safeStringifyArg = (arg: any): string => {
  if (typeof arg === 'string') return arg;
  if (arg instanceof Error) {
    return `${arg.name}: ${arg.message}${arg.stack ? `\n${arg.stack}` : ''}`;
  }
  try {
    const seen = new WeakSet<object>();
    const text = JSON.stringify(arg, (_key, value) => {
      if (typeof value === 'function') return '[Function]';
      if (typeof value === 'undefined') return '[undefined]';
      if (typeof value === 'bigint') return value.toString();
      if (value instanceof Error) {
        return { name: value.name, message: value.message, stack: value.stack };
      }
      if (typeof Node !== 'undefined' && value instanceof Node) {
        return `[DOM ${value.nodeName}]`;
      }
      if (typeof value === 'object' && value !== null) {
        if (seen.has(value)) return '[Circular]';
        seen.add(value);
      }
      return value;
    });
    return text === undefined ? String(arg) : text;
  } catch {
    return String(arg);
  }
};

const globalScope = globalThis as any;

// 全局只保存一次原始 console，避免热更新后重复包装
const getOriginalConsole = () => {
  if (!globalScope.__cardgameOriginalConsole) {
    globalScope.__cardgameOriginalConsole = {
      log: console.log,
      warn: console.warn,
      error: console.error,
      info: console.info,
      debug: console.debug,
    };
  }
  return globalScope.__cardgameOriginalConsole;
};

// 获取Electron IPC渲染器
const getElectronIpc = () => {
  if (!isElectron()) {
    console.log('[Logger] 不在Electron环境中运行');
    return null;
  }
  
  try {
    // 在Electron环境中，使用window.require
    const electron = (window as any).require('electron');
    if (electron && electron.ipcRenderer) {
      console.log('[Logger] 成功获取Electron IPC');
      return electron.ipcRenderer;
    }
  } catch (e) {
    console.error('[Logger] 获取Electron IPC失败:', e);
  }
  return null;
};

class Logger {
  private logs: string[] = [];
  private initialized = false;
  private ipcRenderer: any = null;
  private isElectronEnv: boolean = false;

  private originalConsole: { log: any; warn: any; error: any; info: any; debug: any } | null = null;

  constructor() {
    // 先保存原始 console 方法（全局只保存一次，避免热更新重复包装）
    this.originalConsole = getOriginalConsole();
    
    this.isElectronEnv = isElectron();
    this.originalConsole!.log('[Logger] 是否在Electron环境:', this.isElectronEnv);
    this.originalConsole!.log('[Logger] userAgent:', navigator.userAgent);
    
    this.ipcRenderer = getElectronIpc();
    this.init();
    
    // 监听游戏日志事件
    this.setupEventListener();
    
    // 重写 console 方法以捕获所有控制台输出
    this.overrideConsole();
  }
  
  private setupEventListener(): void {
    if (typeof window !== 'undefined') {
      window.addEventListener('game-log', ((event: CustomEvent) => {
        const message = event.detail;
        if (message) {
          this.saveGameLog(message);
        }
      }) as EventListener);
      
      // 监听牌堆状态更新事件
      window.addEventListener('deck-state-update', ((event: CustomEvent) => {
        const detail = event.detail;
        if (detail && typeof detail === 'object') {
          const { reason, cards, previousCount, changedCards } = detail;
          if (cards && Array.isArray(cards)) {
            this.saveDeckState(reason || '牌堆更新', cards, previousCount, changedCards);
          }
        }
      }) as EventListener);
      
      // 监听弃牌堆状态更新事件
      window.addEventListener('discard-pile-state-update', ((event: CustomEvent) => {
        const detail = event.detail;
        if (detail && typeof detail === 'object') {
          const { reason, cards, previousCount, changedCards } = detail;
          if (cards && Array.isArray(cards)) {
            this.saveDiscardPileState(reason || '弃牌堆更新', cards, previousCount, changedCards);
          }
        }
      }) as EventListener);

      // 监听结构化回放日志事件（ReplayLogger 派发，逐条写入 replay_日期.jsonl）
      window.addEventListener('game-replay', ((event: CustomEvent) => {
        const detail = event.detail;
        if (detail && typeof detail === 'object') {
          this.saveReplayLog(detail);
        }
      }) as EventListener);

      // 监听 UI 结构化日志事件（UILogger 派发，逐条写入 ui_日期.jsonl）
      window.addEventListener('ui-log', ((event: CustomEvent) => {
        const detail = event.detail;
        if (detail && typeof detail === 'object') {
          this.saveUILog(detail);
        }
      }) as EventListener);

      if (this.originalConsole) {
        this.originalConsole.log('[Logger] 已设置游戏日志事件监听器');
      }
    }
  }

  private async init(): Promise<void> {
    if (this.initialized) return;
    
    // 不清空之前的日志，保留历史记录
    this.logs = [];
    
    this.initialized = true;
    this.info('日志系统初始化完成');
  }

  // 重写 console 方法，将控制台输出保存到文件
  private overrideConsole(): void {
    if (!this.ipcRenderer || !this.originalConsole) return;

    // 全局守卫：热更新重新实例化时不再重复包装，避免同一条日志写两遍
    if (globalScope.__cardgameConsoleOverridden) return;
    globalScope.__cardgameConsoleOverridden = true;
    
    const originalConsole = this.originalConsole;
    const save = (level: string, args: any[]) => {
      const message = args.map(safeStringifyArg).join(' ');
      this.saveConsoleLog(level, message);
    };

    console.log = (...args: any[]) => {
      originalConsole.log.apply(console, args);
      save('LOG', args);
    };
    
    console.warn = (...args: any[]) => {
      originalConsole.warn.apply(console, args);
      save('WARN', args);
    };
    
    console.error = (...args: any[]) => {
      originalConsole.error.apply(console, args);
      save('ERROR', args);
    };
    
    console.info = (...args: any[]) => {
      originalConsole.info.apply(console, args);
      save('INFO', args);
    };
    
    console.debug = (...args: any[]) => {
      originalConsole.debug.apply(console, args);
      save('DEBUG', args);
    };
    
    originalConsole.log('[Logger] 已重写 console 方法');
  }

  // 保存控制台日志
  private async saveConsoleLog(level: string, message: string): Promise<void> {
    if (!this.ipcRenderer) return;
    
    try {
      await this.ipcRenderer.invoke('save-console-log', level, message);
    } catch (e) {
      // 静默失败，避免循环错误
    }
  }

  // 保存游戏记录
  private async saveGameLog(message: string): Promise<void> {
    if (!this.ipcRenderer) return;

    try {
      await this.ipcRenderer.invoke('save-game-log', message);
    } catch (e) {
      console.error('[Logger] 保存游戏记录失败:', e);
    }
  }

  // 保存结构化回放日志（JSONL 格式，用于精确复现对局）
  private async saveReplayLog(event: Record<string, unknown>): Promise<void> {
    if (!this.ipcRenderer) return;

    try {
      await this.ipcRenderer.invoke('save-replay-log', event);
    } catch (e) {
      // 静默失败，避免干扰游戏流程
    }
  }

  // 保存 UI 结构化日志（JSONL 格式，用于诊断界面问题）
  private async saveUILog(event: Record<string, unknown>): Promise<void> {
    if (!this.ipcRenderer) return;

    try {
      await this.ipcRenderer.invoke('save-ui-log', event);
    } catch (e) {
      // 静默失败，避免干扰游戏流程
    }
  }

  // 保存牌堆状态（只保存到文件，不在控制台打印）
  async saveDeckState(reason: string, cards: any[], previousCount?: number, changedCards?: any[]): Promise<void> {
    if (!this.ipcRenderer) return;
    
    try {
      // 将 changedCards 转换为纯对象，确保 IPC 序列化正确
      const serializedChangedCards = changedCards?.map(card => ({
        id: card.id,
        name: card.name,
        suit: card.suit,
        number: card.number,
        type: card.type,
        color: card.color,
        description: card.description,
        equipmentType: card.equipmentType,
        range: card.range
      }));
      await this.ipcRenderer.invoke('save-deck-state', { reason, cards, previousCount, changedCards: serializedChangedCards });
    } catch (e) {
      // 静默失败
    }
  }

  // 保存弃牌堆状态（只保存到文件，不在控制台打印）
  async saveDiscardPileState(reason: string, cards: any[], previousCount?: number, changedCards?: any[]): Promise<void> {
    if (!this.ipcRenderer) return;
    
    try {
      // 将 changedCards 转换为纯对象，确保 IPC 序列化正确
      const serializedChangedCards = changedCards?.map(card => ({
        id: card.id,
        name: card.name,
        suit: card.suit,
        number: card.number,
        type: card.type,
        color: card.color,
        description: card.description,
        equipmentType: card.equipmentType,
        range: card.range
      }));
      await this.ipcRenderer.invoke('save-discard-pile-state', { reason, cards, previousCount, changedCards: serializedChangedCards });
    } catch (e) {
      // 静默失败
    }
  }

  // 清空控制台日志
  async clearConsoleLogs(): Promise<void> {
    if (this.ipcRenderer) {
      try {
        await this.ipcRenderer.invoke('clear-console-logs');
      } catch (e) {
        console.error('[Logger] 清空控制台日志失败:', e);
      }
    }
  }

  // 清空游戏记录
  async clearGameLogs(): Promise<void> {
    if (this.ipcRenderer) {
      try {
        await this.ipcRenderer.invoke('clear-game-logs');
      } catch (e) {
        console.error('[Logger] 清空游戏记录失败:', e);
      }
    }
  }

  // 清空牌堆日志
  async clearDeckLogs(): Promise<void> {
    if (this.ipcRenderer) {
      try {
        await this.ipcRenderer.invoke('clear-deck-logs');
      } catch (e) {
        console.error('[Logger] 清空牌堆日志失败:', e);
      }
    }
  }

  // 清空弃牌堆日志
  async clearDiscardPileLogs(): Promise<void> {
    if (this.ipcRenderer) {
      try {
        await this.ipcRenderer.invoke('clear-discard-pile-logs');
      } catch (e) {
        console.error('[Logger] 清空弃牌堆日志失败:', e);
      }
    }
  }

  // 清空所有日志
  async clearAllLogs(): Promise<void> {
    await this.clearConsoleLogs();
    await this.clearGameLogs();
    await this.clearDeckLogs();
    await this.clearDiscardPileLogs();
  }

  // 获取日志文件列表
  async getLogFiles(): Promise<{ success: boolean; files: string[]; count?: number; message?: string; error?: string }> {
    if (this.ipcRenderer) {
      try {
        return await this.ipcRenderer.invoke('get-log-files');
      } catch (e) {
        console.error('[Logger] 获取日志文件列表失败:', e);
        return { success: false, files: [], error: String(e) };
      }
    }
    return { success: false, files: [], message: '不在Electron环境中' };
  }

  // 清理非当日日志
  async cleanupOldLogs(): Promise<{ success: boolean; deleted: string[]; count?: number; message?: string; error?: string }> {
    if (this.ipcRenderer) {
      try {
        return await this.ipcRenderer.invoke('cleanup-old-logs');
      } catch (e) {
        console.error('[Logger] 清理旧日志失败:', e);
        return { success: false, deleted: [], error: String(e) };
      }
    }
    return { success: false, deleted: [], message: '不在Electron环境中' };
  }

  // 以下方法保持向后兼容，用于直接记录到内存
  info(message: string): void {
    const logEntry = `[INFO] ${message}`;
    this.logs.push(logEntry);
    console.log(logEntry);
  }

  warn(message: string): void {
    const logEntry = `[WARN] ${message}`;
    this.logs.push(logEntry);
    console.warn(logEntry);
  }

  error(message: string): void {
    const logEntry = `[ERROR] ${message}`;
    this.logs.push(logEntry);
    console.error(logEntry);
  }

  debug(message: string): void {
    const logEntry = `[DEBUG] ${message}`;
    this.logs.push(logEntry);
    console.debug(logEntry);
  }

  getLogs(): string[] {
    return [...this.logs];
  }

  // 导出日志（手动导出功能保留）
  exportLogs(): void {
    const content = this.logs.join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `cardgame_logs_${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }
}

let loggerInstance: Logger | null = null;

export function getLogger(): Logger {
  if (!loggerInstance) {
    loggerInstance = new Logger();
  }
  return loggerInstance;
}

export const logger = getLogger();

export function logInfo(message: string): void {
  getLogger().info(message);
}

export function logWarn(message: string): void {
  getLogger().warn(message);
}

export function logError(message: string): void {
  getLogger().error(message);
}

export function logDebug(message: string): void {
  getLogger().debug(message);
}

export default logger;
