import { describe, it, expect } from 'vitest';
import {
  BasicCardName, CardType, GamePhase, ResponseType, SpellCardName,
} from '../../types/game';
import { makeCard, prepareEngine, waitFor } from './helpers';

describe('多目标锦囊逐目标结算', () => {
  it('南蛮入侵按座位顺序逐个结算，打出【杀】的目标不受伤', async () => {
    const engine = prepareEngine({ hp: 10 });
    const [p0, p1, p2, p3] = engine.state.players;
    const savage = makeCard('savage-1', SpellCardName.SAVAGE, CardType.SPELL);
    const attack1 = makeCard('atk-1', BasicCardName.ATTACK);
    const attack3 = makeCard('atk-3', BasicCardName.ATTACK);
    p0.handCards = [savage];
    p1.handCards = [attack1];
    p2.handCards = [];
    p3.handCards = [attack3];

    engine.executeMultiTargetSpell(p0, savage);

    // 第一个目标是座位上的下家（p1），且直接进入【杀】响应
    expect(engine.state.pendingResponse?.request.targetPlayerId).toBe(p1.id);
    expect(engine.state.pendingResponse?.request.responseType).toBe(ResponseType.ATTACK);

    engine.respondToAttack(p1.id, attack1.id);
    expect(p1.character.hp).toBe(10);

    // 第二个目标：未打出【杀】，受到 1 点伤害
    expect(await waitFor(() => engine.state.pendingResponse?.request.targetPlayerId === p2.id)).toBe(true);
    engine.respondToAttack(p2.id);
    expect(p2.character.hp).toBe(9);

    // 第三个目标：打出【杀】，不受伤
    expect(await waitFor(() => engine.state.pendingResponse?.request.targetPlayerId === p3.id)).toBe(true);
    engine.respondToAttack(p3.id, attack3.id);

    // 全部结算完成后清理响应状态
    expect(await waitFor(() => !engine.state.pendingResponse, 5000)).toBe(true);
    expect(p1.character.hp).toBe(10);
    expect(p3.character.hp).toBe(10);
  });

  it('万箭齐发中某目标被无懈抵消后跳过该目标，继续结算其余目标', async () => {
    const engine = prepareEngine({ hp: 10 });
    const [p0, p1, p2, p3] = engine.state.players;
    const actions: Array<Record<string, unknown>> = [];
    engine.onAction((action: Record<string, unknown>) => actions.push(action));
    const archery = makeCard('arch-1', SpellCardName.ARCHERY, CardType.SPELL);
    const nullify = makeCard('null-1', SpellCardName.NULLIFICATION, CardType.SPELL);
    const keepDodge = makeCard('dodge-keep', BasicCardName.DODGE);
    p0.handCards = [archery];
    p1.handCards = [nullify, keepDodge];
    p2.handCards = [];
    p3.handCards = [];

    engine.executeMultiTargetSpell(p0, archery);
    expect(engine.state.pendingResponse?.request.nullifyTargetId).toBe(p1.id);

    // 座位 2 用无懈抵消针对自己的效果
    engine.respondToNullification(p1.id, nullify.id);

    // 被抵消后应跳过该目标，继续进入座位 3 的【闪】响应
    expect(await waitFor(() => engine.state.pendingResponse?.request.targetPlayerId === p2.id)).toBe(true);
    expect(engine.state.pendingResponse.request.responseType).toBe(ResponseType.DODGE);

    // 被无懈抵消的目标：不受伤、不消耗手牌
    expect(p1.character.hp).toBe(10);
    expect(p1.handCards.some((c: { id: string }) => c.id === keepDodge.id)).toBe(true);

    engine.respondToAttack(p2.id);
    expect(await waitFor(() => engine.state.pendingResponse?.request.targetPlayerId === p3.id)).toBe(true);
    engine.respondToAttack(p3.id);

    expect(await waitFor(() => !engine.state.pendingResponse, 5000)).toBe(true);
    expect(p2.character.hp).toBe(9);
    expect(p3.character.hp).toBe(9);

    // 结构化结算标记：UI 依赖这些字段而非日志文案判断牌桌展示
    const nullifiedAction = actions.find(a => a.spellNullified === true);
    expect(nullifiedAction?.spellTargetResolvedId).toBe(p1.id);
    expect(actions.some(a => a.spellFinished === true)).toBe(true);
  });

  it('AI出牌循环提前结束时，南蛮入侵结算完成后仍能推进回合', async () => {
    const engine = prepareEngine({ hp: 10 });
    const [p0, p1, p2, p3] = engine.state.players;
    const savage = makeCard('savage-1', SpellCardName.SAVAGE, CardType.SPELL);
    const attack1 = makeCard('atk-1', BasicCardName.ATTACK);
    const attack3 = makeCard('atk-3', BasicCardName.ATTACK);

    // p0 为托管AI
    p0.isAI = true;
    p0.handCards = [savage];
    p1.handCards = [attack1];
    p2.handCards = [];
    p3.handCards = [attack3];

    engine.executeMultiTargetSpell(p0, savage);
    engine.respondToAttack(p1.id, attack1.id);
    expect(await waitFor(() => engine.state.pendingResponse?.request.targetPlayerId === p2.id)).toBe(true);
    engine.respondToAttack(p2.id);
    expect(await waitFor(() => engine.state.pendingResponse?.request.targetPlayerId === p3.id)).toBe(true);

    // 模拟托管3秒预算到期，AI出牌循环在最后一个目标结算前已退出
    engine.aiPlayInFlight = false;
    engine.respondToAttack(p3.id, attack3.id);

    // 结算完成后应主动进入弃牌阶段并推进到下一名玩家，而不是停在出牌阶段
    expect(await waitFor(
      () => engine.state.currentPlayerIndex === 1 && engine.state.phase === GamePhase.PLAY,
      15000,
    )).toBe(true);
    expect(engine.state.pendingResponse).toBeUndefined();
  }, 30000);
});
