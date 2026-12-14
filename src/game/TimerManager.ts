/**
 * 统一的定时器管理
 *
 * 引擎内部所有延时推进（AI 动作、逐目标结算间隔、暂停恢复等）都通过它安排，
 * 便于重开局 / 销毁时一次性取消，避免旧对局的回调在新对局中触发。
 */
export class TimerManager {
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private disposed = false;

  // 安排一个延时任务；已销毁则直接忽略
  set(callback: () => void, delayMs = 0): void {
    if (this.disposed) return;
    const id = setTimeout(() => {
      this.timers.delete(id);
      if (this.disposed) return;
      callback();
    }, delayMs);
    this.timers.add(id);
  }

  // 取消单个任务
  clear(id: ReturnType<typeof setTimeout>): void {
    clearTimeout(id);
    this.timers.delete(id);
  }

  // 取消所有未执行的任务（暂停 / 重开局时使用）
  clearAll(): void {
    this.timers.forEach(id => clearTimeout(id));
    this.timers.clear();
  }

  // 销毁：取消全部任务，此后新安排的任务也不会执行
  dispose(): void {
    this.disposed = true;
    this.clearAll();
  }

  // 当前未执行的任务数（用于调试与测试）
  get pendingCount(): number {
    return this.timers.size;
  }
}
