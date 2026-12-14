import { describe, it, expect } from 'vitest';
import { BasicCardName, CardType, SpellCardName } from '../../types/game';
import { makeCard, prepareEngine } from './helpers';

describe('卡牌效果注册表（SpellEffects）', () => {
  it('无中生有：摸两张牌并消耗使用的牌', () => {
    const engine = prepareEngine();
    engine.state.players.forEach((p: any) => { p.character.skills = []; });
    const [p0] = engine.state.players;
    const drawTwo = makeCard('draw-2', SpellCardName.DRAW_TWO, CardType.SPELL);
    p0.handCards = [drawTwo];
    const deckBefore = engine.state.deck.length;

    expect(engine.playCard(p0.id, drawTwo.id)).toBe(true);

    // 使用后移除【无中生有】，再摸两张
    expect(p0.handCards.length).toBe(2);
    expect(engine.state.deck.length).toBe(deckBefore - 2);
    expect(p0.handCards.some((c: { id: string }) => c.id === drawTwo.id)).toBe(false);
  });

  it('顺手牵羊：获得目标一张牌，且转移后的牌生成新ID', () => {
    const engine = prepareEngine();
    engine.state.players.forEach((p: any) => { p.character.skills = []; });
    const actions: Array<Record<string, unknown>> = [];
    engine.onAction((action: Record<string, unknown>) => actions.push(action));
    const [p0, p1] = engine.state.players;
    const steal = makeCard('steal-1', SpellCardName.STEAL, CardType.SPELL);
    const victimCard = makeCard('victim-1', BasicCardName.DODGE);
    p0.handCards = [steal];
    p1.handCards = [victimCard];

    expect(engine.playCard(p0.id, steal.id, [p1.id])).toBe(true);

    expect(p1.handCards.length).toBe(0);
    expect(p0.handCards.length).toBe(1);
    expect(p0.handCards[0].name).toBe(BasicCardName.DODGE);
    // 转移后的牌使用新ID，避免与原牌/弃牌堆冲突
    expect(p0.handCards[0].id).not.toBe(victimCard.id);
    // 单目标锦囊生效时带结构化标记（UI 不再解析日志文案）
    expect(actions.some(a => a.spellEffective === true)).toBe(true);
  });

  it('桃园结义：所有受伤角色回复1点体力', () => {
    const engine = prepareEngine();
    engine.state.players.forEach((p: any) => { p.character.skills = []; p.character.maxHp = 4; });
    const [p0, p1] = engine.state.players;
    const peachGarden = makeCard('peach-garden', SpellCardName.PEACH_GARDEN, CardType.SPELL);
    p0.handCards = [peachGarden];
    p0.character.hp = 3;
    p1.character.hp = 2;

    expect(engine.playCard(p0.id, peachGarden.id)).toBe(true);

    expect(p0.character.hp).toBe(4);
    expect(p1.character.hp).toBe(3);
  });

  it('过河拆桥：弃置目标一张牌进入弃牌堆', () => {
    const engine = prepareEngine();
    engine.state.players.forEach((p: any) => { p.character.skills = []; });
    const [p0, p1] = engine.state.players;
    const dismantle = makeCard('dismantle-1', SpellCardName.DISMANTLE, CardType.SPELL);
    const targetCard = makeCard('target-1', BasicCardName.DODGE);
    p0.handCards = [dismantle];
    p1.handCards = [targetCard];
    const discardBefore = engine.state.discardPile.length;

    expect(engine.playCard(p0.id, dismantle.id, [p1.id])).toBe(true);

    expect(p1.handCards.length).toBe(0);
    // 使用的【过河拆桥】与被拆掉的牌各进入弃牌堆
    expect(engine.state.discardPile.length).toBe(discardBefore + 2);
    expect(engine.state.discardPile.some((c: { id: string }) => c.id === targetCard.id)).toBe(true);
  });

  it('五谷丰登：每名存活角色各获得一张牌', () => {
    const engine = prepareEngine();
    engine.state.players.forEach((p: any) => { p.character.skills = []; });
    const [p0, p1, p2, p3] = engine.state.players;
    const grain = makeCard('grain-1', SpellCardName.GRAIN, CardType.SPELL);
    p0.handCards = [grain];
    const deckBefore = engine.state.deck.length;

    expect(engine.playCard(p0.id, grain.id)).toBe(true);

    expect(engine.state.deck.length).toBe(deckBefore - 4);
    expect(p0.handCards.length).toBe(1);
    expect(p1.handCards.length).toBe(1);
    expect(p2.handCards.length).toBe(1);
    expect(p3.handCards.length).toBe(1);
  });

  it('延时锦囊：乐不思蜀/兵粮寸断/闪电进入对应判定区', () => {
    const engine = prepareEngine();
    engine.state.players.forEach((p: any) => { p.character.skills = []; });
    const [p0, p1] = engine.state.players;
    const indulgence = makeCard('indulgence-1', SpellCardName.INDULGENCE, CardType.SPELL);
    const shortage = makeCard('shortage-1', SpellCardName.SUPPLY_SHORTAGE, CardType.SPELL);
    const lightning = makeCard('lightning-1', SpellCardName.LIGHTNING, CardType.SPELL);
    p0.handCards = [indulgence, shortage, lightning];

    expect(engine.playCard(p0.id, indulgence.id, [p1.id])).toBe(true);
    expect(p1.delayedSpells.indulgence?.id).toBe(indulgence.id);

    expect(engine.playCard(p0.id, shortage.id, [p1.id])).toBe(true);
    expect(p1.delayedSpells.supplyShortage?.id).toBe(shortage.id);

    expect(engine.playCard(p0.id, lightning.id)).toBe(true);
    expect(p0.delayedSpells.lightning?.id).toBe(lightning.id);
  });
});
