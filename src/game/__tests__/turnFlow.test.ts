import { describe, it, expect } from 'vitest';
import { GamePhase } from '../../types/game';
import { prepareEngine } from './helpers';

describe('回合流程（TurnFlow）', () => {
  it('结束出牌阶段后进入弃牌/回合结束，并推进到下一名玩家的出牌阶段', () => {
    const engine = prepareEngine();
    // 清空技能与体力差异，保证流程只受阶段推进影响
    engine.state.players.forEach((p: any) => {
      p.character.skills = [];
      p.character.hp = 4;
      p.character.maxHp = 4;
    });
    const [p0, p1] = engine.state.players;

    expect(engine.endPlayPhase(p0.id)).toBe(true);

    expect(engine.state.currentPlayerIndex).toBe(1);
    expect(engine.state.phase).toBe(GamePhase.PLAY);
    // 摸牌阶段固定摸两张
    expect(p1.handCards.length).toBe(2);
  });

  it('换人时跳过已阵亡玩家', () => {
    const engine = prepareEngine();
    engine.state.players.forEach((p: any) => {
      p.character.skills = [];
      p.character.hp = 4;
      p.character.maxHp = 4;
    });
    const [p0, p1, p2] = engine.state.players;
    p1.isDead = true;

    expect(engine.endPlayPhase(p0.id)).toBe(true);

    expect(engine.state.currentPlayerIndex).toBe(2);
    expect(engine.state.phase).toBe(GamePhase.PLAY);
    expect(p2.handCards.length).toBe(2);
  });
});
