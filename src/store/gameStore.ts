import { create } from 'zustand';
import { GameState, GameAction, GamePhase, ResponseType, SpellCardName, CardType, BasicCardName } from '../types/game';
import { GameEngine } from '../game/GameEngine';
import { uiLogger } from '../utils/UILogger';

// 记录被拒绝的操作，便于回答"我点了但没反应"
const logRejected = (action: string, reason: string, data: Record<string, unknown> = {}) => {
  uiLogger.event('action.rejected', { action, reason, ...data }, 'warn');
};

// 模块级别的标志，确保 initGame 只执行一次
let hasInitialized = false;

// 重置初始化标志的函数（用于重新开始游戏）
export function resetGameInitialization() {
  hasInitialized = false;
}

interface GameStore {
  // 游戏引擎
  engine: GameEngine | null;

  // 游戏状态
  gameState: GameState | null;

  // 选中的卡牌
  selectedCardId: string | null;

  // 选中的目标
  selectedTargetIds: string[];

  // 游戏是否开始
  isGameStarted: boolean;

  // 游戏日志
  logs: string[];

  // 本回合已使用的杀数量
  attackCountThisTurn: number;

  // 计时器状态
  timeLeft: number; // 剩余时间（秒）
  maxTime: number;  // 最大时间（秒）
  isTimerRunning: boolean;

  // 暂停状态
  isPaused: boolean;  // 游戏是否暂停

  // 托管状态
  isTrusteeship: boolean;         // 人类玩家是否处于托管（由 AI 接管）

  // 动作
  initGame: (playerCount?: number, force?: boolean) => void;
  resetGame: (playerCount?: number) => void;
  startGame: (playerCount?: number) => void;
  selectCard: (cardId: string | null) => void;
  selectTarget: (playerId: string) => void;
  clearTarget: () => void;
  playCard: (cardId?: string, targetIds?: string[], asCardName?: string) => void;
  useSkill: (skillId: string) => void;  // 发动主动技能（苦肉等）
  useLijian: (cardId: string, targetIds: string[]) => boolean;  // 离间：弃一张牌令两名男性角色决斗
  endTurn: () => void;
  refreshTimer: () => void;  // 刷新计时器
  discardCard: (cardId: string) => void;
  updateGameState: () => void;
  addLog: (message: string) => void;
  respondToAttack: (cardId?: string) => void;  // 响应攻击（打出闪）
  startTimer: (seconds: number) => void;  // 开始计时
  stopTimer: () => void;  // 停止计时
  handleTimeout: () => void;  // 处理超时
  enterTrusteeship: (playSeconds?: number) => void;  // 超时后进入托管，可选 AI 出牌时间上限
  cancelTrusteeship: () => void;  // 取消托管
  pauseGame: () => void;  // 暂停游戏
  resumeGame: () => void;  // 恢复游戏
  handleDyingResponse: (cardType: 'peach' | 'wine') => boolean;  // 处理濒死阶段响应
  giveUpDying: () => boolean;  // 玩家放弃自救（死亡）
  endGame: (showDebug?: boolean) => void;  // 结束游戏，返回主菜单，可选是否直接显示调试界面
}

export const useGameStore = create<GameStore>((set, get) => ({
  engine: null,
  gameState: null,
  selectedCardId: null,
  selectedTargetIds: [],
  isGameStarted: false,
  logs: [],
  attackCountThisTurn: 0,
  timeLeft: 0,
  maxTime: 0,
  isTimerRunning: false,
  isPaused: false,
  isTrusteeship: false,

  initGame: (playerCount = 4, force = false) => {
    // 防止重复初始化（除非强制重新初始化）
    if (hasInitialized && !force) {
      console.log('游戏已经初始化，跳过重复初始化');
      return;
    }
    hasInitialized = true;

    // 销毁上一局引擎，取消其所有未执行的延时任务，避免旧对局回调干扰新对局
    get().engine?.dispose();

    const engine = new GameEngine(playerCount);

    // 监听游戏状态变化
    engine.onAction((action) => {
      const state = get();
      const gameState = engine.getState();

      // 添加动作日志
      let logMessage = '';

      // 根据 action.playerId 获取执行动作的玩家
      const actingPlayer = gameState.players.find(p => p.id === action.playerId);

      if (!actingPlayer) {
        set({ gameState });
        return;
      }

      // 记录引擎动作，和 UI 点击通过 traceId 串联
      uiLogger.event('game.action', {
        action: action.action,
        playerId: action.playerId,
        playerName: actingPlayer.character.name,
        cardId: action.cardId,
        cardName: action.cardName,
        targetIds: action.targetIds,
        isEffectResult: action.isEffectResult,
        isResponse: action.isResponse,
      });

      switch (action.action) {
        case GameAction.PLAY_CARD: {
          // 如果是锦囊牌效果执行后的结果通知，跳过默认日志生成
          // 因为详细日志已经在效果执行时发送了
          if (action.isEffectResult) {
            // 使用提供的日志消息，但不生成额外的默认日志
            if (action.logMessage) {
              logMessage = action.logMessage;
            }
          } else if (action.logMessage) {
            // 如果有预定义的日志消息（如响应结果），直接使用
            logMessage = action.logMessage;
          } else {
            // 使用action中传递的cardName
            const usedCardName = action.cardName;

            // 响应动作（如打出闪）不记录为"使用"
            if (usedCardName && !action.isResponse) {
              const targetNames = action.targetIds?.map(id => {
                const target = gameState.players.find(p => p.id === id);
                return target?.character.name;
              }).filter(Boolean).join('、') || '';

              if (targetNames) {
                logMessage = `${actingPlayer.character.name} 对 ${targetNames} 使用了【${usedCardName}】`;
              } else {
                logMessage = `${actingPlayer.character.name} 使用了【${usedCardName}】`;
              }
            }
          }
          break;
        }
        case GameAction.USE_SKILL:
          // 技能发动日志（引擎已提供详细消息，如"发动【苦肉】，失去1点体力，摸两张牌"）
          logMessage = action.logMessage || `${actingPlayer.character.name} 发动了技能`;
          break;
        case GameAction.END_TURN:
          logMessage = `${actingPlayer.character.name} 结束回合`;
          break;
        case GameAction.DISCARD_CARD: {
          // 如果有传递cardName（AI弃牌），使用传递的cardName
          if (action.cardName) {
            logMessage = `${actingPlayer.character.name} 弃置了【${action.cardName}】`;
          } else {
            // 从弃牌堆找到刚弃置的牌（人类玩家弃牌）
            const discardedCard = gameState.discardPile[gameState.discardPile.length - 1];
            if (discardedCard) {
              logMessage = `${actingPlayer.character.name} 弃置了【${discardedCard.name}】`;
            } else {
              logMessage = `${actingPlayer.character.name} 弃置了卡牌`;
            }
          }
          break;
        }
      }

      if (logMessage) {
        const newLogs = [logMessage, ...state.logs].slice(0, 50);
        set({
          gameState,
          logs: newLogs
        });
        // 触发文件日志保存事件
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('game-log', { detail: logMessage }));
        }
      } else {
        set({ gameState });
      }

      // 每次动作后都检查游戏是否结束，确保状态同步
      const latestState = engine.getState();
      if (latestState.phase === 'game_over') {
        console.log('游戏已结束，更新store状态');
        set({ gameState: latestState });
      }
    });

    set({
      engine,
      gameState: engine.getState(),
      isGameStarted: false,
      selectedCardId: null,
      selectedTargetIds: [],
      logs: [],
      attackCountThisTurn: 0,
    });
  },

  resetGame: (playerCount = 4) => {
    // 重置初始化标志
    resetGameInitialization();
    // 停止计时器
    get().stopTimer();
    // 重新初始化游戏
    get().initGame(playerCount, true);
  },

  startGame: (playerCount = 4) => {
    console.log(`store.startGame 被调用，playerCount: ${playerCount}`);
    const { engine, logs } = get();
    if (engine) {
      console.log(`调用 engine.startGame(${playerCount})`);
      engine.startGame(playerCount);
      const gameState = engine.getState();
      const currentPlayer = gameState.players[gameState.currentPlayerIndex];

      set({
        isGameStarted: true,
        gameState,
        logs: [`游戏开始！${currentPlayer.character.name} 的回合`, ...logs].slice(0, 50),
        attackCountThisTurn: 0,
        isTrusteeship: false,
      });
    }
  },

  addLog: (message: string) => {
    const { logs } = get();
    set({ logs: [message, ...logs].slice(0, 50) });
    // 触发文件日志保存事件
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('game-log', { detail: message }));
    }
  },

  selectCard: (cardId: string | null) => {
    const { gameState, selectedCardId, selectedTargetIds } = get();
    if (gameState) {
      const currentPlayer = gameState.players[gameState.currentPlayerIndex];
      if (cardId) {
        const selectedCard = currentPlayer.handCards.find(c => c.id === cardId);
        if (selectedCard) {
          console.log(`玩家 ${currentPlayer.character.name} 选择了手牌: 【${selectedCard.name}】[${selectedCard.suit}${selectedCard.number}]`);
        }
        // 如果切换了手牌（选择了不同的牌），清空之前选择的目标
        if (selectedCardId && selectedCardId !== cardId && selectedTargetIds.length > 0) {
          console.log('切换手牌，清空之前选择的目标');
          set({ selectedTargetIds: [] });
        }
      } else if (selectedCardId) {
        // 取消选择时记录
        const prevCard = currentPlayer.handCards.find(c => c.id === selectedCardId);
        if (prevCard) {
          console.log(`玩家 ${currentPlayer.character.name} 取消选择了手牌: 【${prevCard.name}】`);
        }
      }
    }
    set({ selectedCardId: cardId });
    uiLogger.event('ui.selectCard', {
      cardId,
      previousCardId: selectedCardId,
    });
  },

  selectTarget: (playerId: string) => {
    const { selectedTargetIds, gameState } = get();
    if (gameState) {
      const currentPlayer = gameState.players[gameState.currentPlayerIndex];
      const targetPlayer = gameState.players.find(p => p.id === playerId);
      if (targetPlayer) {
        const isDeselect = selectedTargetIds.includes(playerId);
        if (isDeselect) {
          console.log(`玩家 ${currentPlayer.character.name} 取消选择了目标武将: ${targetPlayer.character.name}`);
          set({
            selectedTargetIds: selectedTargetIds.filter(id => id !== playerId)
          });
        } else {
          console.log(`玩家 ${currentPlayer.character.name} 选择了目标武将: ${targetPlayer.character.name}`);
          set({
            selectedTargetIds: [...selectedTargetIds, playerId]
          });
        }
        uiLogger.event('ui.selectTarget', {
          playerId,
          targetName: targetPlayer.character.name,
          selected: !isDeselect,
          selectedTargetIds: isDeselect
            ? selectedTargetIds.filter(id => id !== playerId)
            : [...selectedTargetIds, playerId],
        });
      }
    }
  },

  clearTarget: () => {
    set({ selectedTargetIds: [] });
  },

  playCard: (cardId?: string, targetIds?: string[], asCardName?: string) => {
    const { engine, selectedCardId: storeCardId, selectedTargetIds: storeTargetIds, gameState, attackCountThisTurn } = get();
    if (!engine || !gameState) {
      logRejected('playCard', 'engine_not_ready');
      return;
    }

    const finalCardId = cardId || storeCardId;
    let finalTargetIds = targetIds || storeTargetIds;

    if (!finalCardId) {
      logRejected('playCard', 'no_card_selected', { targetIds: finalTargetIds });
      return;
    }

    const currentPlayer = gameState.players[gameState.currentPlayerIndex];

    // 检查是否是杀（含技能转换出的杀），且是否超过使用限制（诸葛连弩/咆哮不限）
    const card = currentPlayer.handCards.find(c => c.id === finalCardId);
    const isAttack = asCardName === BasicCardName.ATTACK || (card &&
      (card.name === BasicCardName.ATTACK || card.name === BasicCardName.THUNDER_ATTACK || card.name === BasicCardName.FIRE_ATTACK_CARD));
    if (isAttack) {
      if (!engine.canUseAttackThisTurn(currentPlayer.id)) {
        console.log('本回合已经使用过杀，无法再使用');
        logRejected('playCard', 'attack_limit_reached', {
          playerId: currentPlayer.id,
          cardId: finalCardId,
        });
        return;
      }

      // 杀只能指定一个目标，如果选了多个，只使用最后一个
      if (finalTargetIds && finalTargetIds.length > 1) {
        finalTargetIds = [finalTargetIds[finalTargetIds.length - 1]];
      }
    }

    // 注意：日志由 engine.onAction 统一处理，避免重复记录
    const success = engine.executeAction({
      action: GameAction.PLAY_CARD,
      playerId: currentPlayer.id,
      cardId: finalCardId,
      targetIds: finalTargetIds && finalTargetIds.length > 0 ? finalTargetIds : undefined,
      asCardName,
    });

    if (success) {
      // 如果使用成功且是杀（包括转换出的杀），同步本地计数（供UI显示）
      const newAttackCount = isAttack ? attackCountThisTurn + 1 : attackCountThisTurn;

      // 检查是否是锦囊牌（需要等待无懈可击响应）
      if (card && card.type === CardType.SPELL && card.name !== SpellCardName.NULLIFICATION) {
        // 锦囊牌需要等待无懈可击响应，启动8秒计时器
        get().stopTimer();
        get().startTimer(8);
      } else {
        // 其他牌刷新计时器
        get().refreshTimer();
      }

      set({
        selectedCardId: null,
        selectedTargetIds: [],
        // 注意：gameState 由 engine.onAction 回调更新，避免重复更新
        attackCountThisTurn: newAttackCount,
      });

      uiLogger.event('ui.action.done', {
        action: 'playCard',
        playerId: currentPlayer.id,
        cardId: finalCardId,
        cardName: card?.name,
        asCardName,
        targetIds: finalTargetIds,
      });
    } else {
      logRejected('playCard', 'engine_rejected', {
        playerId: currentPlayer.id,
        cardId: finalCardId,
        cardName: card?.name,
        targetIds: finalTargetIds,
      });
    }
  },

  useSkill: (skillId: string) => {
    const { engine, gameState, logs } = get();
    if (!engine || !gameState) {
      logRejected('useSkill', 'engine_not_ready', { skillId });
      return;
    }

    const currentPlayer = gameState.players[gameState.currentPlayerIndex];

    const success = engine.executeAction({
      action: GameAction.USE_SKILL,
      playerId: currentPlayer.id,
      skillId,
    });

    if (success) {
      const logMessage = `${currentPlayer.character.name} 发动了技能`;
      set({
        gameState: engine.getState(),
        logs: [logMessage, ...logs].slice(0, 50),
        selectedCardId: null,
        selectedTargetIds: [],
      });
      get().refreshTimer();
      uiLogger.event('ui.action.done', {
        action: 'useSkill',
        playerId: currentPlayer.id,
        skillId,
      });
    } else {
      logRejected('useSkill', 'engine_rejected', {
        playerId: currentPlayer.id,
        skillId,
      });
    }
  },

  useLijian: (cardId: string, targetIds: string[]) => {
    const { engine, gameState, logs } = get();
    if (!engine || !gameState) {
      logRejected('useLijian', 'engine_not_ready', { cardId, targetIds });
      return false;
    }

    const currentPlayer = gameState.players[gameState.currentPlayerIndex];
    const success = engine.useLijian(currentPlayer.id, cardId, targetIds);

    if (success) {
      set({
        gameState: engine.getState(),
        logs: [`${currentPlayer.character.name} 发动【离间】`, ...logs].slice(0, 50),
        selectedCardId: null,
        selectedTargetIds: [],
      });
      uiLogger.event('ui.action.done', {
        action: 'useLijian',
        playerId: currentPlayer.id,
        cardId,
        targetIds,
      });
    } else {
      logRejected('useLijian', 'engine_rejected', {
        playerId: currentPlayer.id,
        cardId,
        targetIds,
      });
    }
    return success;
  },

  endTurn: () => {
    const { engine, gameState } = get();
    if (!engine || !gameState) {
      logRejected('endTurn', 'engine_not_ready');
      return;
    }

    const currentPlayer = gameState.players[gameState.currentPlayerIndex];

    const success = engine.executeAction({
      action: GameAction.END_TURN,
      playerId: currentPlayer.id,
    });

    if (success) {
      set({
        selectedCardId: null,
        selectedTargetIds: [],
        gameState: engine.getState(),
        attackCountThisTurn: 0, // 结束回合时重置杀计数
      });
      uiLogger.event('ui.action.done', {
        action: 'endTurn',
        playerId: currentPlayer.id,
      });
    } else {
      logRejected('endTurn', 'engine_rejected', { playerId: currentPlayer.id });
    }
  },

  discardCard: (cardId: string) => {
    const { engine, gameState } = get();
    if (!engine || !gameState) {
      logRejected('discardCard', 'engine_not_ready', { cardId });
      return;
    }

    const currentPlayer = gameState.players[gameState.currentPlayerIndex];

    // 注意：日志由 engine.onAction 统一处理，避免重复记录
    engine.executeAction({
      action: GameAction.DISCARD_CARD,
      playerId: currentPlayer.id,
      cardId,
    });
    uiLogger.event('ui.discardCard', {
      playerId: currentPlayer.id,
      cardId,
    });
    // 注意：gameState 由 engine.onAction 回调更新，避免重复更新
  },

  updateGameState: () => {
    const { engine } = get();
    if (engine) {
      set({ gameState: engine.getState() });
    }
  },

  respondToAttack: (cardId?: string) => {
    const { engine, gameState, logs } = get();
    if (!engine || !gameState) {
      logRejected('respond', 'engine_not_ready', { cardId });
      return;
    }

    const pendingResponse = engine.getPendingResponse();
    if (!pendingResponse) {
      logRejected('respond', 'no_pending_response', { cardId });
      return;
    }

    uiLogger.event('ui.respond', {
      cardId,
      responseType: pendingResponse.request.responseType,
      cardName: pendingResponse.request.cardName,
    });

    // 获取当前需要响应的玩家
    let targetPlayerId = pendingResponse.request.targetPlayerId;

    // 对于决斗，使用 duelState.currentTurnId 确定当前该出牌的玩家
    if (pendingResponse.request.responseType === ResponseType.DUEL && pendingResponse.duelState) {
      targetPlayerId = pendingResponse.duelState.currentTurnId;
    }

    // 对于火攻，检查当前阶段
    // 第一阶段：目标选择展示牌，使用 targetId
    // 第二阶段：火攻使用者弃牌，使用 sourceId
    if (pendingResponse.request.responseType === ResponseType.FIRE_ATTACK && pendingResponse.fireAttackState) {
      if (pendingResponse.fireAttackState.waitingForTarget) {
        // 第一阶段：目标选择展示牌
        targetPlayerId = pendingResponse.fireAttackState.targetId;
      } else {
        // 第二阶段：火攻使用者弃牌
        targetPlayerId = pendingResponse.fireAttackState.sourceId;
      }
    }

    // 无懈可击为所有玩家同时响应，没有单独的响应目标，由人类玩家代表响应
    if (pendingResponse.request.responseType === ResponseType.NULLIFY) {
      targetPlayerId = gameState.players.find(p => !p.isAI)?.id ?? '';
    }

    const targetPlayer = gameState.players.find(p => p.id === targetPlayerId);
    if (!targetPlayer) return;

    // 对于无懈可击响应，任何玩家都可以响应，获取当前人类玩家
    let respondingPlayer = targetPlayer;
    if (pendingResponse.request.responseType === ResponseType.NULLIFY) {
      // 找到人类玩家（假设第一个玩家是人类）
      const humanPlayer = gameState.players.find(p => !p.isAI);
      if (humanPlayer) {
        respondingPlayer = humanPlayer;
      }
    }

    let success = false;
    let logMessage = '';

    // 根据响应类型处理不同的响应逻辑
    if (pendingResponse.request.responseType === ResponseType.NULLIFY) {
      // 无懈可击响应（含连锁反无懈）：具体文案由引擎动作日志统一记录，避免错误与重复
      success = engine.respondToNullification(respondingPlayer.id, cardId);
    } else if (pendingResponse.request.responseType === ResponseType.DUEL) {
      // 决斗响应 - 双方轮流出杀
      success = engine.respondToDuel(targetPlayer.id, cardId);
      if (success) {
        if (cardId) {
          // 打出了杀，继续决斗，不添加结束日志
          const playedCard = targetPlayer.handCards.find(c => c.id === cardId);
          logMessage = `${targetPlayer.character.name} 打出【${playedCard?.name || '杀'}】响应决斗`;
        } else {
          // 没出杀，受到伤害
          logMessage = `${targetPlayer.character.name} 没有打出【杀】，受到【决斗】的1点伤害`;
        }
      }
    } else if (pendingResponse.request.responseType === ResponseType.ATTACK) {
      // 南蛮入侵响应（需要打出杀）
      success = engine.respondToAttack(targetPlayer.id, cardId);
      if (success) {
        if (cardId) {
          logMessage = `${targetPlayer.character.name} 打出了【杀】，抵消了【南蛮入侵】`;
        } else {
          logMessage = `${targetPlayer.character.name} 没有打出【杀】，受到【南蛮入侵】的1点伤害`;
        }
      }
    } else if (pendingResponse.request.responseType === ResponseType.DODGE) {
      // 检查是否是万箭齐发或多目标响应
      const isArchery = pendingResponse.request.cardName === '万箭齐发' || pendingResponse.multiTargetQueue;
      success = engine.respondToAttack(targetPlayer.id, cardId);
      if (success) {
        if (cardId) {
          logMessage = `${targetPlayer.character.name} 打出了【闪】，抵消了【${isArchery ? '万箭齐发' : pendingResponse.request.cardName}】`;
        } else {
          logMessage = `${targetPlayer.character.name} 没有打出【闪】，受到【${isArchery ? '万箭齐发' : pendingResponse.request.cardName}】的${pendingResponse.request.damage}点伤害`;
        }
      }
    } else if (pendingResponse.request.responseType === ResponseType.FIRE_ATTACK) {
      // 火攻响应 - 分两个阶段
      if (pendingResponse.fireAttackState?.waitingForTarget) {
        // 第一阶段：目标选择展示牌
        if (cardId) {
          success = engine.handleFireAttackTargetSelect(targetPlayer.id, cardId);
          if (success) {
            const selectedCard = targetPlayer.handCards.find(c => c.id === cardId);
            logMessage = `${targetPlayer.character.name} 展示了手牌【${selectedCard?.name || ''}】`;
          }
        }
      } else {
        // 第二阶段：火攻使用者弃置同花色牌造成火焰伤害
        success = engine.respondToFireAttack(targetPlayer.id, cardId);
        if (success) {
          if (cardId) {
            const playedCard = targetPlayer.handCards.find(c => c.id === cardId);
            logMessage = `${targetPlayer.character.name} 弃置了【${playedCard?.name || '牌'}】，对 ${gameState.players.find(p => p.id === pendingResponse.fireAttackState?.targetId)?.character.name} 造成1点火焰伤害`;
          } else {
            logMessage = `${targetPlayer.character.name} 选择不弃牌，火攻结束`;
          }
        }
      }
    } else {
      // 普通响应（闪）
      success = engine.respondToAttack(targetPlayer.id, cardId);
      if (success) {
        if (cardId) {
          logMessage = `${targetPlayer.character.name} 打出了【闪】，抵消了【${pendingResponse.request.cardName}】`;
        } else {
          logMessage = `${targetPlayer.character.name} 受到【${pendingResponse.request.cardName}】的${pendingResponse.request.damage}点伤害`;
        }
      }
    }

    if (success) {
      set({
        gameState: engine.getState(),
        logs: logMessage ? [logMessage, ...logs].slice(0, 50) : logs,
        selectedCardId: null,
        selectedTargetIds: [],
        isTimerRunning: false,
      });
      uiLogger.event('ui.action.done', {
        action: 'respond',
        cardId,
        responseType: pendingResponse.request.responseType,
      });
    } else {
      logRejected('respond', 'engine_rejected', {
        cardId,
        responseType: pendingResponse.request.responseType,
        targetPlayerId,
      });
    }
  },

  startTimer: (seconds: number) => {
    // 先停止之前的计时器
    get().stopTimer();

    set({
      timeLeft: seconds,
      maxTime: seconds,
      isTimerRunning: true,
    });

    // 每秒减少时间
    const timer = setInterval(() => {
      const { timeLeft, isTimerRunning } = get();
      if (!isTimerRunning || timeLeft <= 0) {
        clearInterval(timer);
        return;
      }
      set({ timeLeft: timeLeft - 1 });
    }, 1000);

    // 设置超时处理
    const timeoutId = setTimeout(() => {
      const { isTimerRunning } = get();
      if (isTimerRunning) {
        get().handleTimeout();
      }
    }, seconds * 1000);

    // 存储 timer 和 timeoutId 以便清除
    (get() as any).timerId = timer;
    (get() as any).timeoutId = timeoutId;
  },

  stopTimer: () => {
    const { timerId, timeoutId } = get() as any;
    if (timerId) {
      clearInterval(timerId);
    }
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
    set({ isTimerRunning: false });
  },

  handleTimeout: () => {
    const { gameState, engine } = get();
    if (!gameState || !engine) return;

    const currentPlayer = gameState.players[gameState.currentPlayerIndex];

    // 根据当前阶段处理超时
    switch (gameState.phase) {
      case 'play':
        // 人类玩家超时：立即进入托管，并给 AI 3 秒出牌时间（不直接进入弃牌阶段）
        if (!currentPlayer.isAI) {
          console.log('出牌阶段超时，进入托管，AI 获得 3 秒出牌时间');
          get().enterTrusteeship(3);
          return;
        }
        // AI 兜底：自动结束回合
        console.log('出牌阶段超时，自动结束回合');
        get().endTurn();
        break;
      case 'discard':
        // 弃牌阶段超时，自动随机弃牌
        console.log('弃牌阶段超时，自动随机弃牌');
        const maxCards = currentPlayer.character.hp;
        const cardsToDiscard = currentPlayer.handCards.length - maxCards;
        if (cardsToDiscard > 0) {
          // 随机选择要弃置的牌
          const handCards = [...currentPlayer.handCards];
          const cardsToRemove: string[] = [];
          for (let i = 0; i < cardsToDiscard; i++) {
            if (handCards.length > 0) {
              const randomIndex = Math.floor(Math.random() * handCards.length);
              const card = handCards.splice(randomIndex, 1)[0];
              if (card) {
                cardsToRemove.push(card.id);
              }
            }
          }
          // 执行弃牌
          cardsToRemove.forEach(cardId => {
            get().discardCard(cardId);
          });
        }
        break;
      case 'response': {
        // 检查是否还在响应阶段（可能已经被处理了）
        const currentState = get().gameState;
        if (!currentState || currentState.phase !== 'response' || !currentState.pendingResponse) {
          console.log('响应阶段已结束，无需处理超时');
          break;
        }

        const pendingResponse = currentState.pendingResponse;
        const request = pendingResponse.request;
        const humanPlayer = currentState.players[0];
        const humanId = humanPlayer?.id;

        // 判断本次响应是否轮到人类玩家（无懈可击为多名玩家同时响应）
        let expectedResponderId: string | undefined;
        if (request.responseType === ResponseType.NULLIFY) {
          expectedResponderId = request.nullifyPendingIds
            ? (humanId && request.nullifyPendingIds.includes(humanId) ? humanId : undefined)
            : request.targetPlayerId;
        } else if (pendingResponse.duelState) {
          expectedResponderId = pendingResponse.duelState.currentTurnId;
        } else if (request.responseType === ResponseType.FIRE_ATTACK && pendingResponse.fireAttackState) {
          expectedResponderId = pendingResponse.fireAttackState.waitingForTarget
            ? pendingResponse.fireAttackState.targetId
            : pendingResponse.fireAttackState.sourceId;
        } else {
          expectedResponderId = request.targetPlayerId;
        }

        // 与出牌阶段保持一致：第一次超时进入托管，由 AI 接管本次响应
        if (humanPlayer && !humanPlayer.isDead && !humanPlayer.isAI && humanId && expectedResponderId === humanId) {
          console.log('响应阶段超时，进入托管，由 AI 接管本次响应');
          get().enterTrusteeship();
          engine.processTrusteeshipResponse(humanId);
          return;
        }

        // 火攻特殊处理
        if (request.responseType === ResponseType.FIRE_ATTACK && pendingResponse.fireAttackState) {
          const { waitingForTarget, targetId, sourceId } = pendingResponse.fireAttackState;

          if (waitingForTarget) {
            // 火攻第一阶段超时：目标未亮牌，由AI自动选择一张牌亮出
            console.log('火攻第一阶段超时，目标未选择亮牌，由AI自动选择');
            const targetPlayer = currentState.players.find(p => p.id === targetId);
            if (targetPlayer && targetPlayer.handCards.length > 0) {
              // AI自动选择第一张手牌亮出
              const autoSelectedCard = targetPlayer.handCards[0];
              console.log(`AI自动为 ${targetPlayer.character.name} 选择展示【${autoSelectedCard.name}】`);
              engine.handleFireAttackTargetSelect(targetId, autoSelectedCard.id);
              // 更新游戏状态
              set({ gameState: engine.getState() });

              // 为火攻使用者启动新的计时器（第二阶段）
              setTimeout(() => {
                const updatedState = get().gameState;
                if (updatedState?.phase === 'response' &&
                    updatedState?.pendingResponse?.request.responseType === ResponseType.FIRE_ATTACK &&
                    !updatedState?.pendingResponse?.fireAttackState?.waitingForTarget) {
                  console.log('火攻第二阶段：为火攻使用者启动计时器');
                  get().startTimer(8);
                }
              }, 500);
            }
          } else {
            // 火攻第二阶段超时：火攻使用者未选择弃牌，视为放弃
            console.log('火攻第二阶段超时，火攻使用者未选择弃牌，视为放弃');
            engine.respondToFireAttack(sourceId);
            // 更新游戏状态
            set({ gameState: engine.getState() });
          }
        } else {
          // 其他响应阶段超时，视为放弃操作
          console.log('响应阶段超时，视为放弃操作');
          get().respondToAttack();
        }
        break;
      }
    }

    set({ isTimerRunning: false });
  },

  // 超时进入托管：交由 AI 接管人类玩家的操作
  // playSeconds：AI 接管后的出牌时间上限（到点后直接进入弃牌阶段）
  enterTrusteeship: (playSeconds?: number) => {
    const { engine, gameState } = get();
    if (!engine || !gameState) return;
    const humanPlayer = gameState.players[0];
    if (!humanPlayer || humanPlayer.isDead) return;

    engine.setTrusteeship(humanPlayer.id, true, playSeconds ? playSeconds * 1000 : undefined);
    get().stopTimer();
    set({
      gameState: engine.getState(),
      isTrusteeship: true,
      selectedCardId: null,
      selectedTargetIds: [],
      logs: [
        playSeconds
          ? `已超时，进入托管状态，AI 将在 ${playSeconds} 秒内接管出牌`
          : '已超时，进入托管状态，由 AI 接管出牌',
        ...get().logs,
      ].slice(0, 50),
    });
  },

  // 取消托管：恢复手动操作
  cancelTrusteeship: () => {
    const { engine, gameState } = get();
    if (!engine || !gameState) return;
    const humanPlayer = gameState.players[0];
    if (!humanPlayer) return;

    engine.setTrusteeship(humanPlayer.id, false);
    const nextState = engine.getState();
    set({ gameState: nextState, isTrusteeship: false });

    // 若正处于自己的出牌/弃牌阶段，恢复计时器
    const currentPlayer = nextState.players[nextState.currentPlayerIndex];
    if (currentPlayer.id === humanPlayer.id &&
        (nextState.phase === 'play' || nextState.phase === 'discard')) {
      get().startTimer(15);
    }
    get().addLog('已取消托管，恢复手动操作');
  },

  // 刷新计时器（出牌后重置时间）
  refreshTimer: () => {
    const { isTimerRunning, maxTime, isPaused } = get();
    // 只有在计时器运行且游戏未暂停时才刷新
    if (isTimerRunning && !isPaused) {
      // 停止当前计时器
      get().stopTimer();
      // 重新启动计时器（重置为最大时间）
      get().startTimer(maxTime);
      console.log('计时器已刷新，重置为', maxTime, '秒');
    }
  },

  // 暂停游戏
  pauseGame: () => {
    const { isPaused, engine } = get();
    if (!isPaused) {
      console.log('游戏已暂停');
      uiLogger.event('ui.pauseGame', { timeLeft: get().timeLeft });
      set({ isPaused: true });
      // 暂停时停止计时器
      get().stopTimer();
      // 通知游戏引擎暂停
      if (engine) {
        engine.setPaused(true);
      }
    }
  },

  // 恢复游戏
  resumeGame: () => {
    const { isPaused, gameState, engine } = get();
    if (isPaused) {
      console.log('游戏已恢复');
      uiLogger.event('ui.resumeGame', { timeLeft: get().timeLeft });
      set({ isPaused: false });
      // 通知游戏引擎恢复
      if (engine) {
        engine.setPaused(false);
      }
      // 恢复时如果是玩家回合，重新启动计时器
      if (gameState) {
        const currentPlayer = gameState.players[gameState.currentPlayerIndex];
        const isHumanTurn = !currentPlayer.isAI;
        const isResponsePhase = gameState.phase === GamePhase.RESPONSE;
        const pendingRequest = gameState.pendingResponse?.request;
        const isHumanNullify = pendingRequest?.responseType === ResponseType.NULLIFY &&
          (pendingRequest.nullifyPendingIds?.includes(gameState.players[0].id) ?? false);
        const isHumanResponse = isResponsePhase && !!pendingRequest &&
          (pendingRequest.targetPlayerId === gameState.players[0].id || isHumanNullify);

        if ((isHumanTurn && (gameState.phase === 'play' || gameState.phase === 'discard')) || isHumanResponse) {
          let timeLimit = 15;
          if (gameState.phase === 'discard') {
            timeLimit = 15;
          } else if (isResponsePhase) {
            timeLimit = 10;
          }
          get().startTimer(timeLimit);
        }
      }
    }
  },

  // 处理濒死阶段响应（使用桃或酒）
  handleDyingResponse: (cardType: 'peach' | 'wine') => {
    const { engine, gameState, logs } = get();
    if (!engine || !gameState || !gameState.dyingState) return false;

    const dyingPlayerId = gameState.dyingState.playerId;
    const result = engine.handleDyingResponse(dyingPlayerId, cardType);

    if (result) {
      // 更新游戏状态
      const newGameState = engine.getState();
      const clonedState = JSON.parse(JSON.stringify(newGameState));

      const dyingPlayer = clonedState.players.find((p: { id: string }) => p.id === dyingPlayerId);
      const cardName = cardType === 'peach' ? '桃' : '酒';

      set({
        gameState: clonedState,
        logs: [`${dyingPlayer.character.name} 使用【${cardName}】自救，回复1点体力`, ...logs].slice(0, 50),
      });

      return true;
    }

    return false;
  },

  // 玩家放弃自救（死亡）
  giveUpDying: () => {
    const { engine, gameState, logs } = get();
    if (!engine || !gameState || !gameState.dyingState) return false;

    const dyingPlayerId = gameState.dyingState.playerId;
    const result = engine.giveUpDying(dyingPlayerId);

    if (result) {
      // 更新游戏状态
      const newGameState = engine.getState();
      const clonedState = JSON.parse(JSON.stringify(newGameState));

      const dyingPlayer = clonedState.players.find((p: { id: string }) => p.id === dyingPlayerId);

      set({
        gameState: clonedState,
        logs: [`${dyingPlayer.character.name} 放弃自救，角色死亡`, ...logs].slice(0, 50),
      });

      return true;
    }

    return false;
  },

  // 结束游戏，返回主菜单
  endGame: (showDebug = false) => {
    const { stopTimer, engine } = get();
    // 停止计时器
    stopTimer();
    // 销毁引擎，取消所有未执行的延时任务
    engine?.dispose();
    // 重置游戏状态
    set({
      isGameStarted: false,
      gameState: null,
      engine: null,
      selectedCardId: null,
      selectedTargetIds: [],
      logs: [],
      attackCountThisTurn: 0,
    });
    // 重置初始化标志
    resetGameInitialization();
  },
}));
