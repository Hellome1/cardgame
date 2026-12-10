import { Card } from '../types/game';

// 序列化卡牌（回放日志用，只保留复现对局所需的字段）
export function serializeCard(card: Card | undefined): { id: string; name: string; suit: string; number: number; type: string } | null {
  if (!card) return null;
  return {
    id: card.id,
    name: card.name,
    suit: card.suit,
    number: card.number,
    type: card.type,
  };
}

/**
 * 结构化对局重放日志
 *
 * 记录从 game_start（含完整初始牌堆顺序、每名玩家初始手牌）到 game_over 的
 * 全部关键事件（摸牌/出牌/响应/判定/伤害/回血/技能/死亡/洗牌等），
 * 每条事件带全局递增序号，通过 window 'game-replay' 事件派发，
 * 由 Logger 转发到主进程写入 logs/replay_日期.jsonl，可用于精确复现对局。
 */
export class ReplayLogger {
  private seq = 0;
  private gameId = '';
  private contextProvider?: () => { round: number; phase: string };

  // 绑定上下文提供器（引擎注入，用于为每条事件附加当前回合数与阶段）
  bindContext(provider: () => { round: number; phase: string }): void {
    this.contextProvider = provider;
  }

  // 开始新一局：重置序号并生成新的对局ID
  reset(): void {
    this.seq = 0;
    this.gameId = `game_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  getGameId(): string {
    return this.gameId;
  }

  log(type: string, data: Record<string, unknown>): void {
    if (!this.gameId) {
      this.reset();
    }
    const context = this.contextProvider ? this.contextProvider() : { round: 0, phase: '' };
    const event = {
      seq: ++this.seq,
      gameId: this.gameId,
      time: new Date().toISOString(),
      round: context.round,
      phase: context.phase,
      type,
      ...data,
    };
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('game-replay', { detail: event }));
    }
  }
}
