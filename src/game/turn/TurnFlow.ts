import {
  GameState, Player, Card, ActionRequest, GameAction, GamePhase, CardType,
  Identity, ResponseType, SpellCardName, BasicCardName,
} from '../../types/game';
import { CardManager } from '../CardManager';
import { ReplayLogger, serializeCard } from '../ReplayLogger';
import { TimerManager } from '../TimerManager';
import { SkillId, hasSkill } from '../Skills';
import { JudgmentManager, JudgmentType, JudgmentResult } from '../JudgmentManager';
import { GAME_CONFIG } from '../GameConfig';

/**
 * 回合流程对引擎能力的依赖
 *
 * 只暴露流程编排真正需要的能力，流程本身（阶段推进、判定、摸牌、弃牌、
 * 回合结束、换人）全部收敛在 TurnFlow 内，避免引擎继续膨胀。
 */
export interface TurnFlowHost {
  readonly state: GameState;
  readonly timers: TimerManager;
  readonly replay: ReplayLogger;
  readonly cardManager: CardManager;
  readonly actionListeners: ((action: ActionRequest) => void)[];
  isPaused(): boolean;
  isGameOver(): boolean;
  getCurrentPlayer(): Player;
  getPlayerOrderFromCurrent(): Player[];
  getAttacksThisTurn(): number;
  setAttacksThisTurn(value: number): void;
  isLijianUsedThisTurn(): boolean;
  setLijianUsedThisTurn(value: boolean): void;
  isAiPlayInFlight(): boolean;
  setAiPlayInFlight(value: boolean): void;
  isPendingTurnEndResume(): boolean;
  setPendingTurnEndResume(value: boolean): void;
  saveDeckState(reason: string, changedCards?: Card[]): void;
  saveDiscardPileState(reason: string, changedCards?: Card[]): void;
  dealDamage(fromId: string, toId: string, amount: number, damageType?: 'normal' | 'fire' | 'thunder', sourceCard?: Card): void;
  enterDyingPhase(playerId: string, pendingDraw?: number): void;
  processAIResponse(targetPlayer: Player): void;
  processDuelResponse(player: Player): void;
  respondToNullification(playerId: string, cardId?: string): boolean;
  playAITurn(player: Player): Promise<void>;
  clearAIPlayBudget(): void;
  createUniqueCardId(): string;
}

// 回合流程：开始 → 判定 → 摸牌 → 出牌 → 弃牌 → 结束 → 下一回合
export class TurnFlow {
  constructor(private host: TurnFlowHost) {}

  // 处理回合
  processTurn(): void {
    // 检查游戏是否暂停
    if (this.host.isPaused()) {
      console.log('游戏已暂停，暂停回合处理');
      // 延迟检查，等待恢复
      this.host.timers.set(() => {
        if (!this.host.isPaused()) {
          this.processTurn();
        }
      }, 500);
      return;
    }

    const currentPlayer = this.host.getCurrentPlayer();

    if (currentPlayer.isDead) {
      this.nextTurn();
      return;
    }

    console.log(`processTurn: ${currentPlayer.character.name}, 阶段: ${this.host.state.phase}`);

    // 检查游戏是否已经结束
    if (this.host.state.phase === GamePhase.GAME_OVER) {
      console.log('游戏已结束，停止游戏流程');
      return;
    }

    switch (this.host.state.phase) {
      case GamePhase.TURN_START:
        this.handleTurnStart();
        break;
      case GamePhase.JUDGMENT:
        this.handleJudgment();
        break;
      case GamePhase.DRAW:
        this.handleDraw();
        break;
      case GamePhase.PLAY:
        // 如果是AI玩家，自动执行
        if (currentPlayer.isAI) {
          // 已有 AI 出牌循环在运行时不再启动第二个（例如暂停后恢复会再次进入这里）
          if (this.host.isAiPlayInFlight()) {
            console.log(`AI ${currentPlayer.character.name} 的出牌循环已在进行，忽略重复启动`);
            break;
          }
          this.host.setAiPlayInFlight(true);
          this.handleAIPlay(currentPlayer).then(() => {
            this.host.setAiPlayInFlight(false);
            // AI执行完后，根据当前阶段决定下一步
            if (this.host.state.phase === GamePhase.GAME_OVER) {
              // 游戏已结束，停止游戏流程
              console.log('AI出牌后游戏结束，停止游戏流程');
              return;
            } else if (this.host.state.phase === GamePhase.PLAY) {
              if (this.host.getCurrentPlayer().id === currentPlayer.id) {
                // 正常结束出牌阶段，进入弃牌阶段
                this.host.state.phase = GamePhase.DISCARD;
              }
              // 注意：若回合已切换到其他玩家，这里不再改写阶段，直接继续新回合流程
              this.processTurn();
            } else if (this.host.state.phase === GamePhase.RESPONSE) {
              // AI使用杀后进入响应阶段，需要等待响应完成
              console.log('AI出牌后进入响应阶段，等待响应完成...');
              // 不自动进入下一阶段，等待响应处理
            }
          });
        }
        break;
      case GamePhase.RESPONSE:
        // 响应阶段：等待目标玩家响应（打出闪/杀等）
        // 这个阶段由玩家操作或AI自动响应触发，不需要自动处理
        console.log(`响应阶段: 等待 ${this.host.state.pendingResponse?.request.targetPlayerId} 响应`);
        // 检查是否是AI目标，如果是则自动响应
        if (this.host.state.pendingResponse) {
          const pendingResponse = this.host.state.pendingResponse;
          const targetPlayer = this.host.state.players.find(p => p.id === pendingResponse.request.targetPlayerId);

          if (targetPlayer?.isAI) {
            // 根据响应类型选择不同的AI处理方法
            if (pendingResponse.duelState) {
              // 决斗响应
              this.host.processDuelResponse(targetPlayer);
            } else if (pendingResponse.request.responseType === ResponseType.NULLIFY) {
              // 无懈可击响应已在 processAINullificationResponse 中处理
              // 这里不需要额外处理
            } else {
              // 普通响应（闪、杀等）
              this.host.processAIResponse(targetPlayer);
            }
          }
        }
        break;
      case GamePhase.DISCARD:
        this.handleDiscard();
        break;
      case GamePhase.TURN_END:
        this.handleTurnEnd();
        break;
    }
  }

  // 回合开始阶段
  private handleTurnStart(): void {
    console.log(`回合开始: ${this.host.getCurrentPlayer().character.name}`);
    this.host.setAttacksThisTurn(0); // 重置本回合杀计数（克己/杀次数限制）
    this.host.setLijianUsedThisTurn(false); // 重置离间次数（每回合限一次）
    this.host.state.phase = GamePhase.JUDGMENT;
    this.processTurn();
  }

  // 判定阶段
  private handleJudgment(): void {
    const player = this.host.getCurrentPlayer();
    const delayedSpells = player.delayedSpells;

    // 检查是否有延时锦囊牌需要判定
    const hasDelayedSpell = delayedSpells.lightning || delayedSpells.supplyShortage || delayedSpells.indulgence;

    if (!hasDelayedSpell) {
      // 没有延时锦囊牌，直接进入摸牌阶段
      this.host.state.phase = GamePhase.DRAW;
      this.processTurn();
      return;
    }

    // 有延时锦囊牌，进入判定流程
    // 按照顺序处理：闪电 -> 兵粮寸断 -> 乐不思蜀
    this.processDelayedSpells(player);
  }

  // 处理延时锦囊牌判定（带无懈可击时机）
  processDelayedSpells(player: Player): void {
    const delayedSpells = player.delayedSpells;

    // 处理闪电
    if (delayedSpells.lightning) {
      this.startDelayedSpellJudgment(player, 'lightning');
      return;
    }

    // 处理兵粮寸断
    if (delayedSpells.supplyShortage) {
      this.startDelayedSpellJudgment(player, 'supply_shortage');
      return;
    }

    // 处理乐不思蜀
    if (delayedSpells.indulgence) {
      this.startDelayedSpellJudgment(player, 'indulgence');
      return;
    }

    // 所有延时锦囊牌处理完毕，进入摸牌阶段
    this.host.state.phase = GamePhase.DRAW;
    this.processTurn();
  }

  // 开始延时锦囊牌判定（给无懈可击时机）
  private startDelayedSpellJudgment(player: Player, spellType: 'lightning' | 'supply_shortage' | 'indulgence'): void {
    const spellNames: Record<string, string> = {
      'lightning': '闪电',
      'supply_shortage': '兵粮寸断',
      'indulgence': '乐不思蜀',
    };
    const spellName = spellNames[spellType];

    console.log(`${player.character.name} 的判定阶段：【${spellName}】即将判定，等待无懈可击...`);

    // 创建判定执行函数
    const judgeEffect = () => {
      this.executeDelayedSpellJudgment(player, spellType);
    };

    // 创建响应请求，给场上玩家打出无懈可击的机会
    this.host.state.pendingResponse = {
      request: {
        targetPlayerId: player.id, // 延时锦囊牌的目标玩家（即当前判定玩家）
        sourcePlayerId: player.id,
        cardName: spellName,
        responseCardName: SpellCardName.NULLIFICATION,
        damage: 0,
        responseType: ResponseType.NULLIFY,
        spellCardEffect: judgeEffect,
      },
      resolved: false,
      result: false,
    };

    // 进入响应阶段
    this.host.state.phase = GamePhase.RESPONSE;

    // 检查是否有AI可以打出无懈可击
    const hasDelayedSpell = spellType === 'lightning' ? player.delayedSpells.lightning :
      spellType === 'supply_shortage' ? player.delayedSpells.supplyShortage :
        player.delayedSpells.indulgence;
    if (hasDelayedSpell) {
      this.processAINullificationResponseForDelayedSpell(player, spellName, judgeEffect);
    } else {
      // 没有对应的延时锦囊牌，直接执行判定
      judgeEffect();
    }
  }

  // 执行延时锦囊牌判定（无懈可击响应后调用）
  private executeDelayedSpellJudgment(player: Player, spellType: 'lightning' | 'supply_shortage' | 'indulgence'): void {
    let shouldSkipToNext = false;

    switch (spellType) {
      case 'lightning':
        if (player.delayedSpells.lightning) {
          console.log(`${player.character.name} 的判定阶段：【闪电】判定`);
          this.judgeLightning(player);
        }
        break;
      case 'supply_shortage':
        if (player.delayedSpells.supplyShortage) {
          console.log(`${player.character.name} 的判定阶段：【兵粮寸断】判定`);
          const success = this.judgeSupplyShortage(player);
          if (success) {
            // 判定成功，跳过摸牌阶段
            console.log(`${player.character.name} 跳过摸牌阶段`);
            this.host.state.phase = GamePhase.PLAY;
            this.processTurn();
            return;
          }
        }
        break;
      case 'indulgence':
        if (player.delayedSpells.indulgence) {
          console.log(`${player.character.name} 的判定阶段：【乐不思蜀】判定`);
          const success = this.judgeIndulgence(player);
          if (success) {
            // 判定成功，跳过出牌阶段
            console.log(`${player.character.name} 跳过出牌阶段`);
            // 直接进入弃牌阶段
            this.handleDiscard();
            return;
          }
        }
        break;
    }

    // 继续处理下一个延时锦囊牌
    this.processDelayedSpells(player);
  }

  // AI无懈可击响应（用于延时锦囊牌判定前）
  private processAINullificationResponseForDelayedSpell(
    targetPlayer: Player,
    spellName: string,
    judgeEffect: () => void
  ): void {
    // 检查所有AI玩家是否有无懈可击（排除延时锦囊牌的目标玩家自己）
    const otherPlayers = this.host.state.players.filter(p =>
      p.id !== targetPlayer.id && !p.isDead && p.isAI
    );

    // 检查是否有AI玩家有无懈可击
    const playersWithNullification = otherPlayers.filter(player =>
      player.handCards.some(c => c.name === SpellCardName.NULLIFICATION)
    );

    // 如果没有AI玩家有无懈可击，立即执行判定
    if (playersWithNullification.length === 0) {
      console.log(`没有AI玩家有无懈可击，【${spellName}】判定立即进行`);
      judgeEffect();
      return;
    }

    // 延迟一下让AI决定是否使用无懈可击
    this.host.timers.set(() => {
      const currentPending = this.host.state.pendingResponse;
      if (!currentPending || currentPending.resolved) return;
      if (currentPending.request.responseType !== ResponseType.NULLIFY) return;

      // 按血量排序（血量低的优先）
      const sortedPlayers = [...playersWithNullification].sort((a, b) => a.character.hp - b.character.hp);

      for (const player of sortedPlayers) {
        const nullificationCard = player.handCards.find(
          c => c.name === SpellCardName.NULLIFICATION
        );
        if (!nullificationCard) continue;

        // 判断是否使用无懈可击（保护目标玩家）
        const shouldUse = this.shouldUseNullificationForDelayedSpell(player, targetPlayer, spellName);

        if (shouldUse) {
          console.log(`AI ${player.character.name} 打出【无懈可击】抵消【${spellName}】`);
          this.host.respondToNullification(player.id, nullificationCard.id);
          return;
        }
      }

      // 没有AI打出无懈可击，执行判定
      console.log(`没有AI使用无懈可击，【${spellName}】判定进行`);
      judgeEffect();
    }, GAME_CONFIG.AI.RESPONSE_DELAY);
  }

  // 判断是否应对延时锦囊牌使用无懈可击
  private shouldUseNullificationForDelayedSpell(player: Player, targetPlayer: Player, spellName: string): boolean {
    // 判断是否为盟友
    const isAlly = (identity1: Identity, identity2: Identity): boolean => {
      if ((identity1 === Identity.LORD || identity1 === Identity.LOYALIST) &&
        (identity2 === Identity.LORD || identity2 === Identity.LOYALIST)) {
        return true;
      }
      if (identity1 === Identity.REBEL && identity2 === Identity.REBEL) {
        return true;
      }
      return false;
    };

    const targetIsAlly = isAlly(player.identity, targetPlayer.identity);

    // 根据延时锦囊牌类型和盟友关系决定是否使用无懈可击
    switch (spellName) {
      case '闪电':
        // 闪电：通常不使用无懈可击，因为可能转移到自己身上
        return false;
      case '兵粮寸断':
        // 兵粮寸断：对盟友使用无懈可击保护
        return targetIsAlly;
      case '乐不思蜀':
        // 乐不思蜀：对盟友使用无懈可击保护
        return targetIsAlly;
      default:
        return false;
    }
  }

  // 判定乐不思蜀
  private judgeIndulgence(player: Player): boolean {
    const card = player.delayedSpells.indulgence;
    if (!card) return false;

    // 进行判定
    const judgeResult = this.performJudgment(player, JudgmentType.INDULGENCE);
    if (!judgeResult) return false;

    // 将乐不思蜀放入弃牌堆
    this.host.state.discardPile.push(card);
    player.delayedSpells.indulgence = undefined;

    if (judgeResult.isEffective) {
      console.log(`【乐不思蜀】生效！${player.character.name} 跳过出牌阶段`);
    } else {
      console.log(`【乐不思蜀】未生效（红桃）`);
    }

    return judgeResult.isEffective;
  }

  // 判定兵粮寸断
  private judgeSupplyShortage(player: Player): boolean {
    const card = player.delayedSpells.supplyShortage;
    if (!card) return false;

    // 进行判定
    const judgeResult = this.performJudgment(player, JudgmentType.SUPPLY_SHORTAGE);
    if (!judgeResult) return false;

    // 将兵粮寸断放入弃牌堆
    this.host.state.discardPile.push(card);
    player.delayedSpells.supplyShortage = undefined;

    if (judgeResult.isEffective) {
      console.log(`【兵粮寸断】生效！${player.character.name} 跳过摸牌阶段`);
    } else {
      console.log(`【兵粮寸断】未生效（梅花）`);
    }

    return judgeResult.isEffective;
  }

  // 判定闪电
  private judgeLightning(player: Player): void {
    const card = player.delayedSpells.lightning;
    if (!card) return;

    // 进行判定
    const judgeResult = this.performJudgment(player, JudgmentType.LIGHTNING);
    if (!judgeResult) return;

    if (judgeResult.isEffective) {
      console.log(`【闪电】生效！${player.character.name} 受到3点雷电伤害`);
      // 将闪电放入弃牌堆
      this.host.state.discardPile.push(card);
      player.delayedSpells.lightning = undefined;
      // 造成3点雷电伤害
      this.host.dealDamage(player.id, player.id, 3);
    } else {
      console.log(`【闪电】未生效，移动到下家`);
      // 将闪电移动到下家
      player.delayedSpells.lightning = undefined;
      const nextPlayerIndex = (this.host.state.currentPlayerIndex + 1) % this.host.state.players.length;
      const nextPlayer = this.host.state.players[nextPlayerIndex];
      nextPlayer.delayedSpells.lightning = card;
      console.log(`【闪电】移动到 ${nextPlayer.character.name} 的判定区`);
    }
  }

  /**
   * 执行通用判定
   * @param player 进行判定的玩家
   * @param judgeType 判定类型
   * @returns 判定结果，如果牌堆已空则返回 null
   */
  performJudgment(player: Player, judgeType: JudgmentType): JudgmentResult | null {
    // 从牌堆顶摸一张判定牌
    const drawResult = this.host.cardManager.draw(this.host.state.deck, 1);
    if (drawResult.cards.length === 0) {
      console.log('牌堆已空，无法判定');
      return null;
    }

    const judgeCard = drawResult.cards[0];
    this.host.state.deck = drawResult.remaining;

    // 使用 JudgmentManager 执行判定逻辑
    const judgmentResult = JudgmentManager.executeJudgment({
      player,
      judgeType,
      judgeCard,
    });

    console.log(judgmentResult.message);

    // 通知前端显示判定动画
    this.host.actionListeners.forEach(listener => listener({
      action: GameAction.JUDGE,
      playerId: player.id,
      cardId: judgeCard.id,
      cardName: judgeCard.name,
      judgeType: judgeType,
      judgeCard: judgeCard,
      isEffective: judgmentResult.isEffective,
      logMessage: judgmentResult.message,
    }));

    // 将判定牌放入弃牌堆
    this.host.state.discardPile.push(judgeCard);

    return judgmentResult;
  }

  // 摸牌阶段
  private handleDraw(): void {
    const player = this.host.getCurrentPlayer();

    // 突袭（张辽）：摸牌阶段可以改为获得两名其他玩家各一张手牌（自动选择手牌最多的玩家）
    if (this.executeTuxiIfApplicable(player)) {
      this.host.state.phase = GamePhase.PLAY;
      this.processTurn();
      return;
    }

    // 英姿（周瑜）：摸牌阶段多摸一张
    const baseDrawCount = 2 + (hasSkill(player, SkillId.YINGZI) ? 1 : 0);
    if (hasSkill(player, SkillId.YINGZI)) {
      const logMessage = `${player.character.name} 发动【英姿】，摸牌阶段多摸一张牌`;
      console.log(logMessage);
      this.host.actionListeners.forEach(listener => listener({
        action: GameAction.USE_SKILL,
        playerId: player.id,
        skillId: SkillId.YINGZI,
        logMessage,
      }));
      this.host.replay.log('skill', { playerId: player.id, skillId: SkillId.YINGZI, effect: 'draw+1' });
    }

    // 检查牌堆是否足够，不够则从弃牌堆重新洗牌
    if (this.host.state.deck.length < baseDrawCount) {
      this.reshuffleDiscardPile();
    }

    const drawCount = Math.min(baseDrawCount, this.host.state.deck.length);
    const drawResult = this.host.cardManager.draw(this.host.state.deck, drawCount);

    player.handCards.push(...drawResult.cards);
    this.host.state.deck = drawResult.remaining;

    // 打印摸到的牌的具体信息
    const cardNames = drawResult.cards.map(c => `【${c.name}】`).join('、');
    console.log(`${player.character.name} 摸了 ${drawResult.cards.length} 张牌: ${cardNames}，当前手牌: ${player.handCards.length}`);

    // 记录牌堆变化（摸牌是减少牌堆，变化的牌是摸到的牌）
    // 确保 changedCards 是纯数组
    const changedCards = drawResult.cards ? [...drawResult.cards] : [];
    this.host.saveDeckState(`${player.character.name}摸牌`, changedCards);

    // 记录回放事件
    this.host.replay.log('draw', {
      playerId: player.id,
      cards: drawResult.cards.map(serializeCard),
      count: drawResult.cards.length,
    });

    this.host.state.phase = GamePhase.PLAY;
    // 继续执行下一阶段
    this.processTurn();
  }

  // 突袭（张辽）：摸牌阶段改为获得其他玩家手牌，不足两张的部分正常摸牌
  private executeTuxiIfApplicable(player: Player): boolean {
    if (!hasSkill(player, SkillId.TUXI)) return false;

    // 选择手牌最多的其他存活玩家（自动简化策略，对人类与AI一致）
    const candidates = this.host.state.players
      .filter(p => p.id !== player.id && !p.isDead && p.handCards.length > 0)
      .sort((a, b) => b.handCards.length - a.handCards.length);

    if (candidates.length === 0) {
      // 没有可获得的牌，正常摸牌
      return false;
    }

    console.log(`${player.character.name} 发动【突袭】，改为获得其他玩家的手牌`);
    const stealCount = Math.min(2, candidates.length);
    const stolenDetails: string[] = [];

    for (let i = 0; i < stealCount; i++) {
      const victim = candidates[i];
      const cardIndex = Math.floor(Math.random() * victim.handCards.length);
      const stolenCard = victim.handCards.splice(cardIndex, 1)[0];
      // 生成新的唯一ID，避免与原牌重复（与顺手牵羊一致）
      const newCard = { ...stolenCard, id: this.host.createUniqueCardId() };
      player.handCards.push(newCard);
      stolenDetails.push(`${victim.character.name}的【${stolenCard.suit}${stolenCard.number} ${stolenCard.name}】`);
      this.host.replay.log('skill', {
        playerId: player.id,
        skillId: SkillId.TUXI,
        fromPlayerId: victim.id,
        card: serializeCard(stolenCard),
      });
    }

    const logMessage = `${player.character.name} 发动【突袭】，获得了${stolenDetails.join('、')}`;
    this.host.actionListeners.forEach(listener => listener({
      action: GameAction.USE_SKILL,
      playerId: player.id,
      skillId: SkillId.TUXI,
      logMessage,
    }));

    // 不足两张的部分正常摸牌补足
    const remainingDraw = 2 - stealCount;
    if (remainingDraw > 0) {
      if (this.host.state.deck.length < remainingDraw) {
        this.reshuffleDiscardPile();
      }
      const drawResult = this.host.cardManager.draw(this.host.state.deck, Math.min(remainingDraw, this.host.state.deck.length));
      player.handCards.push(...drawResult.cards);
      this.host.state.deck = drawResult.remaining;
      this.host.saveDeckState(`${player.character.name}突袭补摸牌`, [...drawResult.cards]);
      this.host.replay.log('draw', {
        playerId: player.id,
        cards: drawResult.cards.map(serializeCard),
        count: drawResult.cards.length,
      });
    }

    return true;
  }

  // 从弃牌堆重新洗牌到牌堆
  reshuffleDiscardPile(): void {
    const discardCount = this.host.state.discardPile.length;
    if (discardCount === 0) {
      console.log('牌堆和弃牌堆都为空，无法摸牌');
      return;
    }

    console.log(`牌堆不足，从弃牌堆重新洗牌 (${discardCount} 张)`);

    // 将弃牌堆洗牌后加入牌堆
    const shuffled = this.host.cardManager.shuffle(this.host.state.discardPile);
    this.host.state.deck.push(...shuffled);
    this.host.state.discardPile = [];

    console.log(`重新洗牌完成，牌堆现在有 ${this.host.state.deck.length} 张牌`);

    // 记录牌堆和弃牌堆变化
    this.host.saveDeckState('重新洗牌');
    this.host.saveDiscardPileState('重新洗牌');

    // 记录洗牌后的新牌堆顺序（复现对局的关键事件）
    this.host.replay.log('reshuffle', {
      deckOrder: this.host.state.deck.map(serializeCard),
      deckCount: this.host.state.deck.length,
    });
  }

  // 处理AI出牌
  private async handleAIPlay(player: Player): Promise<void> {
    console.log(`开始执行 AI ${player.character.name} 的回合`);
    try {
      await this.host.playAITurn(player);
    } finally {
      // 本次出牌结束后清除时间上限，后续回合不再受限
      this.host.clearAIPlayBudget();
      this.host.setAiPlayInFlight(false);
    }
    console.log(`AI ${player.character.name} 的回合执行完成`);
  }

  // 弃牌阶段
  private handleDiscard(): void {
    const player = this.host.getCurrentPlayer();
    const maxCards = player.character.hp;

    console.log(`弃牌阶段: ${player.character.name}, 手牌${player.handCards.length}, 上限${maxCards}`);

    // 克己（吕蒙）：本回合未使用或打出过杀，跳过弃牌阶段
    if (hasSkill(player, SkillId.KEJI) && this.host.getAttacksThisTurn() === 0 && player.handCards.length > maxCards) {
      const logMessage = `${player.character.name} 发动【克己】，本回合未使用过【杀】，跳过弃牌阶段`;
      console.log(logMessage);
      this.host.actionListeners.forEach(listener => listener({
        action: GameAction.USE_SKILL,
        playerId: player.id,
        skillId: SkillId.KEJI,
        logMessage,
      }));
      this.host.replay.log('skill', { playerId: player.id, skillId: SkillId.KEJI, effect: 'skip_discard' });
      this.host.state.phase = GamePhase.TURN_END;
      this.processTurn();
      return;
    }

    if (player.handCards.length > maxCards) {
      const cardsToDiscard = player.handCards.length - maxCards;

      if (player.isAI) {
        console.log(`AI ${player.character.name} 自动弃牌 ${cardsToDiscard} 张`);
        // AI自动弃牌 - 优先保留闪/桃/酒/无懈可击等保命牌，优先弃置其他牌
        const keepPriority = (card: Card): number => {
          if (card.name === BasicCardName.PEACH) return 100;
          if (card.name === BasicCardName.DODGE) return 95;
          if (card.name === SpellCardName.NULLIFICATION) return 90;
          if (card.name === BasicCardName.WINE) return 85;
          if (card.type === CardType.EQUIPMENT) return 40;
          if (card.type === CardType.SPELL) return 30;
          return 10; // 其他基本牌（杀）
        };
        const sortedCards = [...player.handCards].sort((a, b) => keepPriority(a) - keepPriority(b));

        const cardsToRemove = sortedCards.slice(0, cardsToDiscard);
        const discardedCardNames: string[] = [];
        const discardedCards: Card[] = [];
        cardsToRemove.forEach(card => {
          const index = player.handCards.findIndex(c => c.id === card.id);
          if (index !== -1) {
            const removedCard = player.handCards.splice(index, 1)[0];
            this.host.state.discardPile.push(removedCard);
            discardedCards.push(removedCard);
            discardedCardNames.push(removedCard.name);
            console.log(`${player.character.name} 弃置了 ${removedCard.name}`);
          }
        });

        // 记录弃牌堆变化
        this.host.saveDiscardPileState(`${player.character.name}弃牌`, discardedCards);

        // 记录回放事件
        this.host.replay.log('discard', {
          playerId: player.id,
          reason: 'discard_phase',
          cards: discardedCards.map(serializeCard),
        });

        // AI弃牌完成后通知监听器，记录所有弃置的牌
        this.host.actionListeners.forEach(listener => listener({
          action: GameAction.DISCARD_CARD,
          playerId: player.id,
          cardName: discardedCardNames.join('、'),
          discardedCards,
        }));

        this.host.state.phase = GamePhase.TURN_END;
        this.processTurn();
      } else {
        // 人类玩家需要手动弃牌 - 等待玩家操作
        console.log(`${player.character.name} 需要弃置 ${cardsToDiscard} 张牌`);
        // 不自动进入下一阶段，等待玩家点击卡牌弃牌
      }
    } else {
      console.log(`${player.character.name} 不需要弃牌`);
      this.host.state.phase = GamePhase.TURN_END;
      this.processTurn();
    }
  }

  // 回合结束阶段
  private handleTurnEnd(): void {
    const player = this.host.getCurrentPlayer();
    console.log(`回合结束: ${player.character.name}`);

    // 检查游戏是否已经结束
    if (this.host.state.phase === GamePhase.GAME_OVER) {
      console.log('游戏已结束，不再进入下一回合');
      return;
    }

    // 闭月（貂蝉）：结束阶段摸一张牌
    if (hasSkill(player, SkillId.BIYUE) && !player.isDead) {
      if (this.host.state.deck.length < 1) {
        this.reshuffleDiscardPile();
      }
      const drawResult = this.host.cardManager.draw(this.host.state.deck, Math.min(1, this.host.state.deck.length));
      player.handCards.push(...drawResult.cards);
      this.host.state.deck = drawResult.remaining;
      this.host.saveDeckState(`${player.character.name}闭月摸牌`, [...drawResult.cards]);

      const logMessage = `${player.character.name} 发动【闭月】，摸一张牌`;
      console.log(logMessage);
      this.host.actionListeners.forEach(listener => listener({
        action: GameAction.USE_SKILL,
        playerId: player.id,
        skillId: SkillId.BIYUE,
        logMessage,
      }));
      this.host.replay.log('skill', {
        playerId: player.id,
        skillId: SkillId.BIYUE,
        effect: 'draw+1',
      });
    }

    // 崩坏（董卓）：回合结束时若体力不是全场最低则失去1点体力
    if (hasSkill(player, SkillId.BENGHUAI) && !player.isDead && player.character.hp > 0) {
      const alivePlayers = this.host.state.players.filter(p => !p.isDead);
      const minHp = Math.min(...alivePlayers.map(p => p.character.hp));
      if (player.character.hp > minHp) {
        player.character.hp -= 1; // 失去体力（非伤害，不触发伤害技能）
        const logMessage = `${player.character.name} 的【崩坏】触发：体力不是全场最低，失去1点体力，剩余体力: ${player.character.hp}`;
        console.log(logMessage);
        this.host.actionListeners.forEach(listener => listener({
          action: GameAction.USE_SKILL,
          playerId: player.id,
          skillId: SkillId.BENGHUAI,
          logMessage,
        }));
        this.host.replay.log('skill', {
          playerId: player.id,
          skillId: SkillId.BENGHUAI,
          effect: 'lose_hp',
          hpAfter: player.character.hp,
        });
        if (player.character.hp <= 0) {
          this.host.replay.log('dying', { playerId: player.id, reason: 'benghuai' });
          // 标记回合末濒死，濒死结算完成后由 exitDyingPhase 恢复回合流程
          this.host.setPendingTurnEndResume(true);
          this.host.enterDyingPhase(player.id);
          // AI 的濒死会在 enterDyingPhase 内同步结算（resume 标记已被消费并推进回合）
          if (this.host.isPendingTurnEndResume()) {
            // 人类玩家濒死等待自救中，暂停回合结束流程
            return;
          }
          // AI 濒死已同步结算完成（含死亡与获救两种情况）
          if (!this.host.isGameOver()) {
            this.nextTurn();
          }
          return;
        }
      }
    }

    this.nextTurn();
  }

  // 下一回合
  nextTurn(): void {
    // 检查游戏是否已经结束
    if (this.host.state.phase === GamePhase.GAME_OVER) {
      console.log('游戏已结束，不再切换回合');
      return;
    }

    const currentPlayer = this.host.getCurrentPlayer();
    console.log(`${currentPlayer.character.name} 的回合结束，进入下一回合`);

    do {
      this.host.state.currentPlayerIndex = (this.host.state.currentPlayerIndex + 1) % this.host.state.players.length;
      if (this.host.state.currentPlayerIndex === 0) {
        this.host.state.round++;
      }
    } while (this.host.getCurrentPlayer().isDead);

    const nextPlayer = this.host.getCurrentPlayer();
    console.log(`下一回合: ${nextPlayer.character.name}`);

    this.host.state.phase = GamePhase.TURN_START;

    // AI 回合开始前停顿 1 秒，避免上一回合结束阶段的技能/出牌通知与下一回合操作挤在一起
    if (nextPlayer.isAI) {
      const expectedIndex = this.host.state.currentPlayerIndex;
      this.host.timers.set(() => {
        if (this.host.state.phase !== GamePhase.TURN_START) return;
        if (this.host.state.currentPlayerIndex !== expectedIndex) return;
        this.processTurn();
      }, GAME_CONFIG.AI.ACTION_DELAY);
      return;
    }

    this.processTurn();
  }
}
