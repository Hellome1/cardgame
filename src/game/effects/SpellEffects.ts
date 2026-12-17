import {
  GameState, Player, Card, ActionRequest, GameAction, GamePhase,
  ResponseType, SpellCardName,
} from '../../types/game';
import { CardManager } from '../CardManager';
import { DistanceCalculator } from '../DistanceCalculator';
import { SkillId, hasSkill } from '../Skills';

/**
 * 卡牌效果注册表
 *
 * 把原先 GameEngine.executeSpellEffect 里的巨型 switch 拆成"牌名 → 处理函数"的映射。
 * 处理函数只通过 SpellEffectContext 访问引擎能力，便于单独阅读、复用和测试。
 */
export interface SpellEffectContext {
  state: GameState;
  cardManager: CardManager;
  // 通知 UI（替代引擎内部的 actionListeners 派发）
  notify(action: ActionRequest): void;
  saveDeckState(reason: string, changedCards?: Card[]): void;
  saveDiscardPileState(reason: string, changedCards?: Card[]): void;
  // 生成全局唯一卡牌ID（牌被转移后需要新ID，避免 React key 冲突）
  createUniqueCardId(): string;
  heal(playerId: string, amount: number): void;
  startDuel(source: Player, target: Player): void;
  getPlayerOrderFromCurrent(): Player[];
  processAIFireAttackTargetSelect(target: Player): void;
  triggerXiaoJi(player: Player, reason: string): void;
}

export type SpellEffectHandler = (
  ctx: SpellEffectContext,
  player: Player,
  card: Card,
  targets: Player[]
) => boolean;

// 决斗：目标先出杀，交由引擎的决斗流程接管
const duel: SpellEffectHandler = (ctx, player, card, targets) => {
  if (targets.length === 0) return false;
  const duelTarget = targets[0];
  if (duelTarget.isDead) return false;

  ctx.notify({
    action: GameAction.PLAY_CARD,
    playerId: player.id,
    cardId: card.id,
    cardName: card.name,
    targetIds: [duelTarget.id],
    logMessage: `${player.character.name} 对 ${duelTarget.character.name} 使用了【决斗】`,
    isEffectResult: true,
  });

  ctx.startDuel(player, duelTarget);
  return true;
};

// 火攻：目标展示一张手牌，使用者可弃置同花色手牌造成1点火焰伤害
const fireAttack: SpellEffectHandler = (ctx, player, card, targets) => {
  if (targets.length === 0) return false;
  const fireTarget = targets[0];
  if (fireTarget.isDead) return false;

  if (fireTarget.handCards.length === 0) {
    console.log(`${fireTarget.character.name} 没有手牌，火攻无效`);
    return false;
  }

  const isSelfFireAttack = player.id === fireTarget.id;

  // 进入火攻第一阶段：等待目标选择展示牌
  ctx.state.phase = GamePhase.RESPONSE;
  ctx.state.pendingResponse = {
    request: {
      targetPlayerId: fireTarget.id,
      sourcePlayerId: player.id,
      cardName: '火攻',
      responseCardName: isSelfFireAttack ? '选择一张手牌展示（对自己使用）' : '选择一张手牌展示',
      damage: 0,
      responseType: ResponseType.FIRE_ATTACK,
    },
    resolved: false,
    result: false,
    fireAttackState: {
      sourceId: player.id,
      targetId: fireTarget.id,
      waitingForTarget: true,
      isSelfFireAttack,
    },
  };

  const logMessage = isSelfFireAttack
    ? `${player.character.name} 对自己使用了【火攻】，请选择一张手牌展示`
    : `${player.character.name} 对 ${fireTarget.character.name} 使用了【火攻】，等待 ${fireTarget.character.name} 选择一张手牌展示`;

  ctx.notify({
    action: GameAction.PLAY_CARD,
    playerId: player.id,
    cardId: card.id,
    cardName: card.name,
    targetIds: [fireTarget.id],
    logMessage,
    isEffectResult: true,
  } as ActionRequest);

  // AI 目标自动选择一张手牌展示；人类玩家等待手动选择
  if (fireTarget.isAI) {
    ctx.processAIFireAttackTargetSelect(fireTarget);
  }

  return true;
};

// 顺手牵羊：获得目标一张牌（距离限制为1）
const steal: SpellEffectHandler = (ctx, player, card, targets) => {
  if (targets.length === 0) return false;
  const stealTarget = targets[0];
  if (stealTarget.isDead) return false;

  // 谦逊（陆逊）：不能成为顺手牵羊的目标
  if (hasSkill(stealTarget, SkillId.QIANXUN)) {
    console.log(`${stealTarget.character.name} 发动【谦逊】，不能成为【顺手牵羊】的目标`);
    return false;
  }

  const stealDistance = DistanceCalculator.calculateDistance(player, stealTarget, ctx.state.players);
  if (stealDistance > 1) {
    console.log(`${player.character.name} 无法对 ${stealTarget.character.name} 使用顺手牵羊，距离太远（距离: ${stealDistance}）`);
    return false;
  }

  // 收集目标所有可偷的牌（手牌 + 装备区）
  const availableCards: { type: 'hand' | 'equipment', key?: string, card: Card }[] = [];
  stealTarget.handCards.forEach(targetCard => {
    availableCards.push({ type: 'hand', card: targetCard });
  });
  if (stealTarget.equipment.weapon) {
    availableCards.push({ type: 'equipment', key: 'weapon', card: stealTarget.equipment.weapon });
  }
  if (stealTarget.equipment.armor) {
    availableCards.push({ type: 'equipment', key: 'armor', card: stealTarget.equipment.armor });
  }
  if (stealTarget.equipment.horsePlus) {
    availableCards.push({ type: 'equipment', key: 'horsePlus', card: stealTarget.equipment.horsePlus });
  }
  if (stealTarget.equipment.horseMinus) {
    availableCards.push({ type: 'equipment', key: 'horseMinus', card: stealTarget.equipment.horseMinus });
  }

  if (availableCards.length === 0) {
    console.log(`${stealTarget.character.name} 没有可以偷的牌`);
    return false;
  }

  const randomIndex = Math.floor(Math.random() * availableCards.length);
  const stolenItem = availableCards[randomIndex];

  if (stolenItem.type === 'hand') {
    const cardIndex = stealTarget.handCards.findIndex(c => c.id === stolenItem.card.id);
    if (cardIndex !== -1) {
      stealTarget.handCards.splice(cardIndex, 1);
    }
  } else if (stolenItem.type === 'equipment' && stolenItem.key) {
    stealTarget.equipment[stolenItem.key as keyof Player['equipment']] = undefined;
  }

  // 转移后的牌生成新ID，避免与原牌重复
  const stolenCard = {
    ...stolenItem.card,
    id: ctx.createUniqueCardId(),
  };

  player.handCards.push(stolenCard);
  const cardSource = stolenItem.type === 'hand' ? '手牌' : '装备区';
  console.log(`${player.character.name} 从 ${stealTarget.character.name} 的${cardSource}获得了【${stolenCard.suit}${stolenCard.number} ${stolenCard.name}】`);

  ctx.notify({
    action: GameAction.PLAY_CARD,
    playerId: player.id,
    cardId: card.id,
    cardName: card.name,
    targetIds: [stealTarget.id],
    logMessage: `${player.character.name} 对 ${stealTarget.character.name} 使用了【顺手牵羊】，从${cardSource}获得了【${stolenCard.suit}${stolenCard.number} ${stolenCard.name}】`,
    isEffectResult: true,
  });

  // 顺手牵羊只是转移牌，不影响牌堆和弃牌堆数量，不记录
  return true;
};

// 过河拆桥：弃置目标一张牌
const dismantle: SpellEffectHandler = (ctx, player, card, targets) => {
  if (targets.length === 0) return false;
  const dismantleTarget = targets[0];
  if (dismantleTarget.isDead) return false;

  const dismantleCards: { type: 'hand' | 'equipment', key?: string, card: Card }[] = [];
  dismantleTarget.handCards.forEach(targetCard => {
    dismantleCards.push({ type: 'hand', card: targetCard });
  });
  if (dismantleTarget.equipment.weapon) {
    dismantleCards.push({ type: 'equipment', key: 'weapon', card: dismantleTarget.equipment.weapon });
  }
  if (dismantleTarget.equipment.armor) {
    dismantleCards.push({ type: 'equipment', key: 'armor', card: dismantleTarget.equipment.armor });
  }
  if (dismantleTarget.equipment.horsePlus) {
    dismantleCards.push({ type: 'equipment', key: 'horsePlus', card: dismantleTarget.equipment.horsePlus });
  }
  if (dismantleTarget.equipment.horseMinus) {
    dismantleCards.push({ type: 'equipment', key: 'horseMinus', card: dismantleTarget.equipment.horseMinus });
  }

  if (dismantleCards.length === 0) {
    console.log(`${dismantleTarget.character.name} 没有可以弃置的牌`);
    return false;
  }

  const dismantleIndex = Math.floor(Math.random() * dismantleCards.length);
  const dismantleItem = dismantleCards[dismantleIndex];

  if (dismantleItem.type === 'hand') {
    const cardIndex = dismantleTarget.handCards.findIndex(c => c.id === dismantleItem.card.id);
    if (cardIndex !== -1) {
      dismantleTarget.handCards.splice(cardIndex, 1);
    }
  } else if (dismantleItem.type === 'equipment' && dismantleItem.key) {
    dismantleTarget.equipment[dismantleItem.key as keyof Player['equipment']] = undefined;
    // 枭姬（孙尚香）：失去装备区里的一张牌后摸两张牌
    ctx.triggerXiaoJi(dismantleTarget, '装备被过河拆桥');
  }

  ctx.state.discardPile.push(dismantleItem.card);
  const dismantleCardSource = dismantleItem.type === 'hand' ? '手牌' : '装备区';
  console.log(`${player.character.name} 弃置了 ${dismantleTarget.character.name} ${dismantleCardSource}中的【${dismantleItem.card.suit}${dismantleItem.card.number} ${dismantleItem.card.name}】`);

  ctx.saveDiscardPileState(`${player.character.name}过河拆桥`, [dismantleItem.card]);

  ctx.notify({
    action: GameAction.PLAY_CARD,
    playerId: player.id,
    cardId: card.id,
    cardName: card.name,
    targetIds: [dismantleTarget.id],
    logMessage: `${player.character.name} 对 ${dismantleTarget.character.name} 使用了【过河拆桥】，弃置了${dismantleCardSource}中的【${dismantleItem.card.suit}${dismantleItem.card.number} ${dismantleItem.card.name}】`,
    isEffectResult: true,
    discardedCards: [dismantleItem.card],
  });

  return true;
};

// 桃园结义：所有角色回复1点体力
const peachGarden: SpellEffectHandler = (ctx, player, card) => {
  const healedPlayers = ctx.state.players.filter(p => !p.isDead && p.character.hp < p.character.maxHp);
  const healedNames = healedPlayers.map(p => p.character.name).join('、');

  ctx.state.players.forEach(p => {
    if (!p.isDead && p.character.hp < p.character.maxHp) {
      ctx.heal(p.id, 1);
    }
  });

  const peachGardenLog = healedNames
    ? `${player.character.name} 使用了【桃园结义】，${healedNames} 回复了1点体力`
    : `${player.character.name} 使用了【桃园结义】，但所有角色体力已满`;

  ctx.notify({
    action: GameAction.PLAY_CARD,
    playerId: player.id,
    cardId: card.id,
    cardName: card.name,
    logMessage: peachGardenLog,
    isEffectResult: true,
  });

  return true;
};

// 无中生有：摸两张牌
const drawTwo: SpellEffectHandler = (ctx, player, card) => {
  // CardManager.draw 会原地移除牌堆前 N 张并返回剩余牌堆
  const { cards, remaining } = ctx.cardManager.draw(ctx.state.deck, 2);
  player.handCards.push(...cards);
  ctx.state.deck = remaining;

  const drawnCardsDesc = cards.map(c => `【${c.suit}${c.number} ${c.name}】`).join('、');
  console.log(`${player.character.name} 摸了 ${cards.length} 张牌：${drawnCardsDesc}`);

  ctx.notify({
    action: GameAction.PLAY_CARD,
    playerId: player.id,
    cardId: card.id,
    cardName: card.name,
    logMessage: `${player.character.name} 使用了【无中生有】，摸到了${drawnCardsDesc}`,
    isEffectResult: true,
  });

  ctx.saveDeckState(`${player.character.name}无中生有`, cards);
  return true;
};

// 乐不思蜀：置于目标判定区
const indulgence: SpellEffectHandler = (ctx, player, card, targets) => {
  if (targets.length === 0) return false;
  const indulgenceTarget = targets[0];
  if (indulgenceTarget.isDead) return false;

  // 谦逊（陆逊）：不能成为乐不思蜀的目标
  if (hasSkill(indulgenceTarget, SkillId.QIANXUN)) {
    console.log(`${indulgenceTarget.character.name} 发动【谦逊】，不能成为【乐不思蜀】的目标`);
    return false;
  }

  if (indulgenceTarget.delayedSpells.indulgence) {
    console.log(`${indulgenceTarget.character.name} 已经有【乐不思蜀】了`);
    return false;
  }

  indulgenceTarget.delayedSpells.indulgence = card;
  console.log(`${player.character.name} 对 ${indulgenceTarget.character.name} 使用了【乐不思蜀】`);

  ctx.notify({
    action: GameAction.PLAY_CARD,
    playerId: player.id,
    cardId: card.id,
    cardName: card.name,
    targetIds: [indulgenceTarget.id],
    logMessage: `${player.character.name} 对 ${indulgenceTarget.character.name} 使用了【乐不思蜀】`,
    isEffectResult: true,
  });
  return true;
};

// 兵粮寸断：置于目标判定区（无懈可击时点在判定阶段开始前）
const supplyShortage: SpellEffectHandler = (ctx, player, card, targets) => {
  if (targets.length === 0) return false;
  const shortageTarget = targets[0];
  if (shortageTarget.isDead) return false;
  if (shortageTarget.delayedSpells.supplyShortage) {
    console.log(`${shortageTarget.character.name} 已经有【兵粮寸断】了`);
    return false;
  }

  shortageTarget.delayedSpells.supplyShortage = card;
  console.log(`${player.character.name} 对 ${shortageTarget.character.name} 使用了【兵粮寸断】`);

  ctx.notify({
    action: GameAction.PLAY_CARD,
    playerId: player.id,
    cardId: card.id,
    cardName: card.name,
    targetIds: [shortageTarget.id],
    logMessage: `${player.character.name} 对 ${shortageTarget.character.name} 使用了【兵粮寸断】`,
    isEffectResult: true,
  });
  return true;
};

// 闪电：置于自己判定区
const lightning: SpellEffectHandler = (ctx, player, card) => {
  if (player.delayedSpells.lightning) {
    console.log(`${player.character.name} 已经有【闪电】了`);
    return false;
  }

  player.delayedSpells.lightning = card;
  console.log(`${player.character.name} 使用了【闪电】`);

  ctx.notify({
    action: GameAction.PLAY_CARD,
    playerId: player.id,
    cardId: card.id,
    cardName: card.name,
    logMessage: `${player.character.name} 使用了【闪电】`,
    isEffectResult: true,
  });
  return true;
};

// 五谷丰登：亮出等同于存活角色数的牌，每名角色依次获得一张
const grain: SpellEffectHandler = (ctx, player, card) => {
  const alivePlayers = ctx.state.players.filter(p => !p.isDead);
  const cardCount = Math.min(alivePlayers.length, ctx.state.deck.length);

  if (cardCount === 0) {
    console.log('牌堆为空，无法使用五谷丰登');
    return false;
  }

  const shownCards = ctx.state.deck.slice(0, cardCount);
  console.log(`五谷丰登亮出 ${shownCards.length} 张牌: ${shownCards.map(c => c.name).join(', ')}`);

  const playerOrder = ctx.getPlayerOrderFromCurrent();
  const selectedCards: { playerName: string; card: Card }[] = [];

  for (const p of playerOrder) {
    if (p.isDead) continue;
    if (shownCards.length === 0) break;

    // AI 随机选择，人类玩家默认选择第一张（简化处理）
    const selectedIndex = p.isAI ? Math.floor(Math.random() * shownCards.length) : 0;
    const selectedCard = shownCards.splice(selectedIndex, 1)[0];

    p.handCards.push(selectedCard);
    selectedCards.push({ playerName: p.character.name, card: selectedCard });
    console.log(`${p.character.name} 选择了【${selectedCard.suit}${selectedCard.number} ${selectedCard.name}】`);
  }

  ctx.state.deck = ctx.state.deck.slice(cardCount);

  const selectedCardsDesc = selectedCards.map(s => `${s.playerName}获得【${s.card.name}】`).join('、');

  ctx.notify({
    action: GameAction.PLAY_CARD,
    playerId: player.id,
    cardId: card.id,
    cardName: card.name,
    logMessage: `${player.character.name} 使用了【五谷丰登】，${selectedCardsDesc}`,
    isEffectResult: true,
  });

  ctx.saveDeckState(`${player.character.name}五谷丰登`, ctx.state.deck);
  return true;
};

// 铁索连环：令1-2名角色横置/重置（逐目标无懈流程由引擎的 executeIronChainSpell 处理，这里作为兜底）
const ironChain: SpellEffectHandler = (ctx, player, card, targets) => {
  const chainTargets = targets.filter(t => t && !t.isDead);
  if (chainTargets.length === 0 || chainTargets.length > 2) {
    console.log('【铁索连环】目标数量无效');
    return false;
  }

  const chainedNames: string[] = [];
  const unchainedNames: string[] = [];
  chainTargets.forEach(t => {
    if (t.isChained) {
      t.isChained = false;
      unchainedNames.push(t.character.name);
    } else {
      t.isChained = true;
      chainedNames.push(t.character.name);
    }
  });

  const effectParts: string[] = [];
  if (chainedNames.length > 0) {
    effectParts.push(`${chainedNames.join('、')} 进入连环状态`);
  }
  if (unchainedNames.length > 0) {
    effectParts.push(`${unchainedNames.join('、')} 解除连环状态`);
  }

  console.log(`${player.character.name} 使用【铁索连环】，${effectParts.join('，')}`);
  ctx.notify({
    action: GameAction.PLAY_CARD,
    playerId: player.id,
    cardId: card.id,
    cardName: card.name,
    targetIds: chainTargets.map(t => t.id),
    logMessage: `${player.character.name} 使用【铁索连环】，${effectParts.join('，')}`,
    isEffectResult: true,
  });
  return true;
};

export const SPELL_EFFECTS: Partial<Record<SpellCardName, SpellEffectHandler>> = {
  [SpellCardName.DUEL]: duel,
  [SpellCardName.FIRE_ATTACK]: fireAttack,
  [SpellCardName.STEAL]: steal,
  [SpellCardName.DISMANTLE]: dismantle,
  [SpellCardName.PEACH_GARDEN]: peachGarden,
  // 万箭齐发 / 南蛮入侵：已由多目标逐目标流程处理
  [SpellCardName.ARCHERY]: () => true,
  [SpellCardName.SAVAGE]: () => true,
  [SpellCardName.DRAW_TWO]: drawTwo,
  [SpellCardName.INDULGENCE]: indulgence,
  [SpellCardName.SUPPLY_SHORTAGE]: supplyShortage,
  [SpellCardName.LIGHTNING]: lightning,
  [SpellCardName.GRAIN]: grain,
  [SpellCardName.IRON_CHAIN]: ironChain,
};
