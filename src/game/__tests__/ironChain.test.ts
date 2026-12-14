import { describe, it, expect } from 'vitest';
import { CardType, SpellCardName } from '../../types/game';
import { makeCard, prepareEngine, waitFor } from './helpers';

describe('铁索连环逐目标结算', () => {
  it('无人无懈时目标按座位顺序依次进入连环状态', async () => {
    const engine = prepareEngine();
    const [p0, p1] = engine.state.players;
    const iron = makeCard('iron-1', SpellCardName.IRON_CHAIN, CardType.SPELL);
    p0.handCards = [iron];

    // 故意按非座位顺序传入目标：先座位 2，再座位 1
    const ok = engine.executeIronChainSpell(p0, iron, [p1, p0]);
    expect(ok).toBe(true);
    // 第一个响应目标应被排序为座位 1 的 p0
    expect(engine.state.pendingResponse?.request.nullifyTargetId).toBe(p0.id);

    expect(await waitFor(() => p0.isChained && p1.isChained)).toBe(true);
    expect(await waitFor(() => !engine.state.pendingResponse, 5000)).toBe(true);
  });

  it('第一个目标被无懈后不改变状态，第二个目标仍获得独立无懈响应机会', async () => {
    const engine = prepareEngine();
    const [p0, p1] = engine.state.players;
    const actions: Array<Record<string, unknown>> = [];
    engine.onAction((action: Record<string, unknown>) => actions.push(action));
    const iron = makeCard('iron-2', SpellCardName.IRON_CHAIN, CardType.SPELL);
    const nullify1 = makeCard('null-1', SpellCardName.NULLIFICATION, CardType.SPELL);
    const nullify2 = makeCard('null-2', SpellCardName.NULLIFICATION, CardType.SPELL);
    p0.handCards = [iron];
    // p1 持两张无懈：一张抵消 p0 的目标结算，一张留给自己作为目标时的响应阶段
    p1.handCards = [nullify1, nullify2];

    engine.executeIronChainSpell(p0, iron, [p1, p0]);
    expect(engine.state.pendingResponse?.request.nullifyTargetId).toBe(p0.id);

    expect(engine.respondToNullification(p1.id, nullify1.id)).toBe(true);

    // 第一个目标被抵消后，进入第二个目标（p1）自己的无懈可击响应阶段
    expect(await waitFor(() => engine.state.pendingResponse?.request.nullifyTargetId === p1.id)).toBe(true);
    const pending = engine.state.pendingResponse;
    expect(pending.request.nullifyPendingIds).toContain(p1.id);
    expect(p0.isChained).toBe(false);

    // 第二个目标放弃无懈，正常进入连环状态
    engine.declineNullification(p1.id);
    expect(await waitFor(() => p1.isChained && !engine.state.pendingResponse, 5000)).toBe(true);
    expect(p0.isChained).toBe(false);

    // 结构化结算标记：被抵消目标 + 整体结算完成
    const nullifiedAction = actions.find(a => a.spellNullified === true);
    expect(nullifiedAction?.spellTargetResolvedId).toBe(p0.id);
    expect(actions.some(a => a.spellFinished === true)).toBe(true);
  });
});
