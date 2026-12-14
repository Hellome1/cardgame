import { GameEngine } from '../GameEngine';
import {
  Card, CardType, CardSuit, CardColor, GamePhase, Player,
} from '../../types/game';

// 构造测试用卡牌（默认黑桃A）
export function makeCard(id: string, name: string, type: CardType = CardType.BASIC): Card {
  return {
    id,
    name,
    type,
    suit: CardSuit.SPADE,
    number: 1,
    color: CardColor.BLACK,
    description: '',
  };
}

// 等待条件成立：引擎用 setTimeout 推进流程，用轮询替代固定睡眠，避免用例过慢/抖动
export async function waitFor(fn: () => boolean, timeout = 15000, step = 50): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (fn()) return true;
    await new Promise(r => setTimeout(r, step));
  }
  return false;
}

// 构造可控引擎：跳过真实开局流程，所有玩家设为人类，便于逐个控制响应
export function prepareEngine(options: { hp?: number } = {}): any {
  const engine: any = new GameEngine(4);
  engine.state = engine.initializeGame(4);
  engine.state.phase = GamePhase.PLAY;
  engine.state.currentPlayerIndex = 0;
  engine.state.players.forEach((p: Player) => {
    p.isAI = false;
    p.handCards = [];
    p.isChained = false;
    if (options.hp) {
      p.character.hp = options.hp;
      p.character.maxHp = options.hp;
    }
  });
  engine.state.pendingResponse = undefined;
  return engine;
}
