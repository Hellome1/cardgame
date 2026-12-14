import React, { useEffect, useMemo, useState, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useGameStore } from '../../store/gameStore';
import { Card } from '../Card/Card';
import { PlayerAvatar } from '../PlayerAvatar/PlayerAvatar';
import { HandCards } from '../HandCards/HandCards';
import { DebugSetup, DebugConfig } from '../DebugSetup/DebugSetup';
import { UIPreview } from '../UIPreview/UIPreview';
import { ResourcePreview } from '../ResourcePreview/ResourcePreview';
import { ResponseNotice, WaitingNotice } from './ResponseNotice';
import { PlayedCardsArea, PlayedCardInfo } from '../PlayedCardsArea/PlayedCardsArea';
import { GamePhase, Identity, CardType, CardSuit, CardColor, SpellCardName, BasicCardName, ResponseType, Card as GameCard, PendingResponse, Gender } from '../../types/game';
import { DistanceCalculator } from '../../game/DistanceCalculator';
import { SkillId, hasSkill } from '../../game/Skills';
import { uiLogger } from '../../utils/UILogger';
import './GameBoard.css';

// 卡牌使用动画信息
interface CardAnimation {
  sourcePlayerId: string;
  targetPlayerIds: string[];  // 支持多目标
  cardName: string;
  timestamp: number;
}

// 花色显示
const suitDisplay: Record<CardSuit, string> = {
  [CardSuit.SPADE]: '♠',
  [CardSuit.HEART]: '♥',
  [CardSuit.CLUB]: '♣',
  [CardSuit.DIAMOND]: '♦',
};

// 花色颜色
const suitColors: Record<CardSuit, string> = {
  [CardSuit.SPADE]: '#000',
  [CardSuit.HEART]: '#d32f2f',
  [CardSuit.CLUB]: '#000',
  [CardSuit.DIAMOND]: '#d32f2f',
};

// 将函数定义移到组件外部
const getPhaseText = (phase: GamePhase): string => {
  switch (phase) {
    case GamePhase.TURN_START:
      return '回合开始';
    case GamePhase.JUDGMENT:
      return '判定阶段';
    case GamePhase.DRAW:
      return '摸牌阶段';
    case GamePhase.PLAY:
      return '出牌阶段';
    case GamePhase.RESPONSE:
      return '响应阶段';
    case GamePhase.DISCARD:
      return '弃牌阶段';
    case GamePhase.TURN_END:
      return '回合结束';
    case GamePhase.DYING:
      return '濒死阶段';
    case GamePhase.GAME_OVER:
      return '游戏结束';
    default:
      return '';
  }
};

// 检查卡牌是否是有效的响应牌（hasLongdan：龙胆可将杀↔闪转换响应）
const isValidResponseCard = (card: GameCard, responseType: ResponseType, pendingResponse?: PendingResponse, hasLongdan?: boolean): boolean => {
  const isAttackCard = card.name === BasicCardName.ATTACK ||
    card.name === BasicCardName.THUNDER_ATTACK ||
    card.name === BasicCardName.FIRE_ATTACK_CARD;
  switch (responseType) {
    case ResponseType.DODGE:
      // 需要打出闪
      return card.name === BasicCardName.DODGE ||
        // 龙胆：杀可当闪响应
        (!!hasLongdan && isAttackCard);
    case ResponseType.ATTACK:
    case ResponseType.DUEL:
      // 需要打出杀（南蛮入侵或决斗）
      return isAttackCard ||
        // 龙胆：闪可当杀响应
        (!!hasLongdan && card.name === BasicCardName.DODGE);
    case ResponseType.NULLIFY:
      // 需要打出无懈可击
      return card.name === SpellCardName.NULLIFICATION;
    case ResponseType.FIRE_ATTACK:
      // 火攻第一阶段：目标选择展示牌（任何手牌都可以选择）
      // 火攻第二阶段：火攻使用者弃置与展示牌同花色的手牌
      if (pendingResponse?.fireAttackState?.waitingForTarget) {
        // 第一阶段：目标可以选择任何手牌展示
        return true;
      }
      // 第二阶段：需要弃置与展示牌同花色的手牌
      if (!pendingResponse?.fireAttackState?.shownCard) return false;
      return card.suit === pendingResponse.fireAttackState.shownCard.suit;
    default:
      return false;
  }
};

const getWinnerText = (winner: Identity): string => {
  switch (winner) {
    case Identity.LORD:
      return '主公和忠臣胜利！';
    case Identity.REBEL:
      return '反贼胜利！';
    case Identity.TRAITOR:
      return '内奸胜利！';
    default:
      return '';
  }
};

// 渲染闪避响应（万箭齐发/普通杀）的公共组件
interface DodgeResponseProps {
  isWanJian: boolean;
  isTarget: boolean;
  attackerName: string;
  targetName: string;
  cardName: string;
  hasDodge: boolean;
  selectedResponseCard: string | null;
  onRespond: (cardId?: string) => void;
  onSelectResponseCard: (cardId: string | null) => void;
}

const DodgeResponse: React.FC<DodgeResponseProps> = ({
  isWanJian,
  isTarget,
  attackerName,
  targetName,
  cardName,
  hasDodge,
  selectedResponseCard,
  onRespond,
  onSelectResponseCard,
}) => {
  if (!isTarget) {
    return (
      <div className="response-notice-text">
        等待 {targetName} 响应{isWanJian ? '【万箭齐发】' : ''}...
      </div>
    );
  }

  return (
    <>
      <div className="response-notice-text">
        <span className="response-attacker">{attackerName}</span>
        {isWanJian ? (
          '使用了【万箭齐发】'
        ) : (
          <>
            对<span className="response-target">{targetName}</span>
            使用了【{cardName}】，请打出【闪】
          </>
        )}
      </div>
      {isWanJian && (
        <div className="response-notice-hint">
          请打出一张【闪】进行响应，否则受到1点伤害
        </div>
      )}
      <div className="response-notice-buttons">
        <button
          className="action-btn btn-confirm"
          onClick={() => {
            if (isWanJian) {
              // 万箭齐发：自动选择闪
              onRespond();
            } else {
              // 普通杀：使用选中的闪
              if (selectedResponseCard) {
                onRespond(selectedResponseCard);
                onSelectResponseCard(null);
              }
            }
          }}
          disabled={!hasDodge || (!isWanJian && !selectedResponseCard)}
        >
          {isWanJian ? '打出闪' : '确定'}
        </button>
        <button
          className="action-btn btn-cancel"
          onClick={() => {
            onSelectResponseCard(null);
            onRespond();
          }}
        >
          不响应
        </button>
      </div>
    </>
  );
};

export const GameBoard: React.FC = () => {
  // 选择器订阅：只有依赖的分片发生变化时才触发重渲染
  const {
    engine,
    gameState,
    isGameStarted,
    selectedCardId,
    selectedTargetIds,
    logs,
    attackCountThisTurn,
    timeLeft,
    maxTime,
    isTimerRunning,
    isPaused,
    isTrusteeship,
    cancelTrusteeship,
    initGame,
    startGame,
    selectCard,
    selectTarget,
    clearTarget,
    playCard,
    useSkill,
    useLijian,
    endTurn,
    discardCard,
    updateGameState,
    respondToAttack,
    startTimer,
    stopTimer,
    handleTimeout,
    pauseGame,
    resumeGame,
    handleDyingResponse,
    giveUpDying,
    endGame,
    resetGame,
  } = useGameStore(
    useShallow((state) => ({
      engine: state.engine,
      gameState: state.gameState,
      isGameStarted: state.isGameStarted,
      selectedCardId: state.selectedCardId,
      selectedTargetIds: state.selectedTargetIds,
      logs: state.logs,
      attackCountThisTurn: state.attackCountThisTurn,
      timeLeft: state.timeLeft,
      maxTime: state.maxTime,
      isTimerRunning: state.isTimerRunning,
      isPaused: state.isPaused,
      isTrusteeship: state.isTrusteeship,
      cancelTrusteeship: state.cancelTrusteeship,
      initGame: state.initGame,
      startGame: state.startGame,
      selectCard: state.selectCard,
      selectTarget: state.selectTarget,
      clearTarget: state.clearTarget,
      playCard: state.playCard,
      useSkill: state.useSkill,
      useLijian: state.useLijian,
      endTurn: state.endTurn,
      discardCard: state.discardCard,
      updateGameState: state.updateGameState,
      respondToAttack: state.respondToAttack,
      startTimer: state.startTimer,
      stopTimer: state.stopTimer,
      handleTimeout: state.handleTimeout,
      pauseGame: state.pauseGame,
      resumeGame: state.resumeGame,
      handleDyingResponse: state.handleDyingResponse,
      giveUpDying: state.giveUpDying,
      endGame: state.endGame,
      resetGame: state.resetGame,
    }))
  );

  // 用于强制刷新UI的状态
  const [, forceUpdate] = useState({});

  // Bot 出牌阶段倒计时（显示在对应 Bot 武将牌下方）
  const [botTurnTimer, setBotTurnTimer] = useState<{ timeLeft: number; maxTime: number } | null>(null);

  // 无懈可击提示被「取消」后暂时隐藏（仅隐藏本次响应、本轮、同一目标的提示）
  const [dismissedNullify, setDismissedNullify] = useState<{
    pending: PendingResponse;
    round?: number;
    count?: number;
    targetId?: string;
  } | null>(null);

  // 错误提示状态
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorTimeout, setErrorTimeout] = useState<NodeJS.Timeout | null>(null);

  // 卡牌使用动画状态
  const [cardAnimation, setCardAnimation] = useState<CardAnimation | null>(null);
  const [linePositions, setLinePositions] = useState<{ start: { x: number, y: number }, end: { x: number, y: number } }[]>([]);

  // 出牌显示区域状态 - 支持多张牌排列
  const [playedCards, setPlayedCards] = useState<PlayedCardInfo[]>([]);

  // 无懈可击响应链中展示的牌：保留到结算结果出现后再统一消失
  const heldPlayedCardIdsRef = useRef<Set<string>>(new Set());
  const heldCardsClearTimerRef = useRef<NodeJS.Timeout | null>(null);
  // 逐目标结算的锦囊（南蛮入侵/万箭齐发/铁索连环）：
  // 锦囊本体保留到全部目标结算完成；无懈可击按目标记录，在该目标结算完成后移除
  const perTargetSpellRef = useRef<{ cardName: string; bodyId: string | null } | null>(null);
  const perTargetNullifyCardsRef = useRef<{ uiId: string; targetId?: string }[]>([]);

  // 离间选择模式（选择弃牌 + 两名男性目标）
  const [lijianMode, setLijianMode] = useState(false);

  // 手牌消失动画状态（用于反馈等技能）
  const [disappearingCards, setDisappearingCards] = useState<PlayedCardInfo[]>([]);

  // 牌堆查看弹窗状态
  const [showDeckModal, setShowDeckModal] = useState(false);
  const [deckSortBy, setDeckSortBy] = useState<'original' | 'type'>('original');

  // 弃牌堆查看弹窗状态
  const [showDiscardModal, setShowDiscardModal] = useState(false);
  const [discardSortBy, setDiscardSortBy] = useState<'original' | 'type'>('original');

  // 弃牌阶段选择状态
  const [selectedDiscardCards, setSelectedDiscardCards] = useState<string[]>([]);

  // 响应阶段选择状态
  const [selectedResponseCard, setSelectedResponseCard] = useState<string | null>(null);

  // 濒死阶段选择状态
  const [selectedDyingCard, setSelectedDyingCard] = useState<string | null>(null);

  // 技能提示状态
  const [skillNotice, setSkillNotice] = useState<{ message: string; timestamp: number } | null>(null);

  // 判定动画状态
  const [judgeAnimation, setJudgeAnimation] = useState<{
    judgeType: string;
    judgeTypeName: string;
    judgeCard: GameCard;
    isEffective: boolean;
    playerId: string;
    timestamp: number;
  } | null>(null);

  // 调试模式状态
  const [showDebugSetup, setShowDebugSetup] = useState(false);

  // UI 预览状态
  const [showUIPreview, setShowUIPreview] = useState(false);

  // 游戏资源预览状态（铁索连环等资源选型）
  const [showResourcePreview, setShowResourcePreview] = useState(false);

  // UI 问题报告状态
  const [reportStatus, setReportStatus] = useState<string | null>(null);

  // 玩家头像DOM引用
  const playerRefs = useRef<Map<string, HTMLElement>>(new Map());
  const gameContentRef = useRef<HTMLDivElement>(null);

  // 设置玩家头像ref的回调
  const setPlayerRef = (playerId: string) => (el: HTMLElement | null) => {
    if (el) {
      playerRefs.current.set(playerId, el);
    } else {
      playerRefs.current.delete(playerId);
    }
  };

  useEffect(() => {
    initGame(4);

    // 动态导入 Logger 以触发初始化
    // @ts-ignore - 动态导入 Logger
    import('../../utils/Logger').then(() => {
      console.log('[GameBoard] Logger 初始化完成');
    }).catch(e => {
      console.error('[GameBoard] Logger 初始化失败:', e);
    });
  }, []);

  // 启动时注册 UI 日志状态快照，并清理过期日志（不再清空当日日志）
  const bootRef = useRef(false);
  useEffect(() => {
    if (bootRef.current) return;
    bootRef.current = true;

    uiLogger.setStateProvider(() => {
      const state = useGameStore.getState();
      return {
        isGameStarted: state.isGameStarted,
        isPaused: state.isPaused,
        timeLeft: state.timeLeft,
        maxTime: state.maxTime,
        selectedCardId: state.selectedCardId,
        selectedTargetIds: state.selectedTargetIds,
        gameState: state.gameState,
        logs: state.logs.slice(0, 30),
      };
    });

    (async () => {
      try {
        // @ts-ignore - 动态导入 Logger
        const { logger } = await import('../../utils/Logger');
        const cleanupResult = await logger.cleanupOldLogs();
        if (cleanupResult.success && cleanupResult.count) {
          uiLogger.event('logs.cleanup', {
            count: cleanupResult.count,
            deleted: cleanupResult.deleted,
          });
        }
      } catch (e) {
        console.error('清理旧日志失败:', e);
      }
    })();
  }, []);

  // 布局体检：阶段/选牌/暂停变化后检查是否溢出或重叠
  useEffect(() => {
    if (!isGameStarted) return;
    const timer = window.setTimeout(() => uiLogger.checkLayout('phase'), 350);
    return () => window.clearTimeout(timer);
  }, [
    isGameStarted,
    gameState?.phase,
    gameState?.round,
    selectedCardId,
    selectedTargetIds.length,
    isPaused,
  ]);

  // 计时器效果
  useEffect(() => {
    if (!isGameStarted || !gameState) return;

    // 暂停期间不启动任何计时器，避免暂停后仍发生超时结算
    if (isPaused) {
      stopTimer();
      return;
    }

    const currentPlayer = gameState.players[gameState.currentPlayerIndex];
    const isHumanTurn = !currentPlayer.isAI;
    const isResponsePhase = gameState.phase === GamePhase.RESPONSE;
    const pendingResponse = gameState.pendingResponse;
    // 无懈可击提示：人类玩家在本轮响应名单中即可响应（所有玩家同时响应，含锦囊使用者）
    const isHumanNullifyResponse = isResponsePhase &&
      pendingResponse?.request.responseType === ResponseType.NULLIFY &&
      !pendingResponse.resolved &&
      (pendingResponse.request.nullifyPendingIds
        ? pendingResponse.request.nullifyPendingIds.includes(humanPlayer.id)
        : pendingResponse.request.targetPlayerId === humanPlayer.id) &&
      !humanPlayer.isDead &&
      humanPlayer.handCards.some(c => c.name === SpellCardName.NULLIFICATION);
    const isHumanResponse = isResponsePhase &&
      (gameState.pendingResponse?.request.targetPlayerId === humanPlayer.id || isHumanNullifyResponse);
    // 无懈可击响应阶段：所有玩家共享同一个计时条（即使人类玩家不在本轮响应名单中也运行）
    const isNullifyResponsePhase = isResponsePhase &&
      pendingResponse?.request.responseType === ResponseType.NULLIFY &&
      !pendingResponse.resolved;
    const isDyingPhase = gameState.phase === GamePhase.DYING;
    const isHumanDying = isDyingPhase && gameState.dyingState?.playerId === humanPlayer.id;

    // 只在需要玩家操作的阶段启动计时器
    if ((isHumanTurn && (gameState.phase === GamePhase.PLAY || gameState.phase === GamePhase.DISCARD)) || isHumanResponse || isNullifyResponsePhase || isHumanDying) {
      // 不同阶段不同时间限制
      let timeLimit = 15; // 出牌阶段15秒
      if (gameState.phase === GamePhase.DISCARD) {
        timeLimit = 15; // 弃牌阶段15秒
      } else if (isResponsePhase) {
        // 无懈可击响应8秒，火攻响应8秒，其他响应10秒
        const responseType = gameState.pendingResponse?.request.responseType;
        const isNullifyResponse = responseType === ResponseType.NULLIFY;
        const isFireAttackResponse = responseType === ResponseType.FIRE_ATTACK;
        timeLimit = isNullifyResponse || isFireAttackResponse ? 8 : 10;
      } else if (isDyingPhase) {
        // 濒死阶段10秒
        timeLimit = 10;
      }

      startTimer(timeLimit);

      return () => {
        stopTimer();
      };
    } else {
      stopTimer();
    }
  }, [gameState?.phase, gameState?.currentPlayerIndex, gameState?.pendingResponse,
      gameState?.pendingResponse?.request.targetPlayerId, gameState?.pendingResponse?.request.nullifyCount,
      gameState?.pendingResponse?.request.nullifyRound,
      gameState?.dyingState, isGameStarted, isPaused,
      gameState?.players[0]?.isAI,
      gameState ? gameState.players[gameState.currentPlayerIndex]?.isAI : undefined]);

  // Bot 出牌阶段倒计时：进入 Bot 的出牌阶段时启动，显示在该 Bot 武将牌下方
  useEffect(() => {
    if (!isGameStarted || !gameState || isPaused) {
      setBotTurnTimer(null);
      return;
    }
    const botPlayer = gameState.players[gameState.currentPlayerIndex];
    const isBotPlayPhase = !!botPlayer && botPlayer.isAI && !botPlayer.isDead &&
      gameState.phase === GamePhase.PLAY;
    if (!isBotPlayPhase) {
      setBotTurnTimer(null);
      return;
    }
    const maxTime = 15; // 与人类出牌阶段一致
    setBotTurnTimer({ timeLeft: maxTime, maxTime });
    const interval = setInterval(() => {
      setBotTurnTimer(prev => {
        if (!prev || prev.timeLeft <= 0) return prev;
        return { ...prev, timeLeft: prev.timeLeft - 1 };
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [gameState?.phase, gameState?.currentPlayerIndex, isGameStarted, isPaused]);

  // 濒死阶段计时器超时处理
  useEffect(() => {    if (!isGameStarted || !gameState) return;

    // 如果处于濒死阶段且计时器超时
    if (gameState.phase === GamePhase.DYING && gameState.dyingState && timeLeft === 0 && isTimerRunning) {
      const isHumanDying = gameState.dyingState.playerId === humanPlayer.id;
      if (isHumanDying) {
        console.log('濒死阶段超时，玩家未选择桃或酒自救，自动放弃自救');
        setSelectedDyingCard(null);
        selectCard(null);
        // 超时等同于放弃自救，避免游戏卡在濒死阶段
        giveUpDying();
      }
    }
  }, [timeLeft, isTimerRunning, gameState?.phase, gameState?.dyingState, isGameStarted]);

  // AI回合时定时刷新UI
  useEffect(() => {
    if (!gameState || !isGameStarted) return;

    const currentPlayer = gameState.players[gameState.currentPlayerIndex];

    if (currentPlayer.isAI) {
      // AI回合每500ms刷新一次UI
      const interval = setInterval(() => {
        updateGameState();
        forceUpdate({});
      }, 500);

      return () => clearInterval(interval);
    }
  }, [gameState?.currentPlayerIndex, isGameStarted]);

  // 监听游戏动作以触发动画 - 只在游戏开始时添加一次
  const hasAddedListener = useRef(false);

  // 当游戏未开始时，重置监听器标志
  useEffect(() => {
    if (!isGameStarted) {
      hasAddedListener.current = false;
    }
  }, [isGameStarted]);

  useEffect(() => {
    if (!isGameStarted || hasAddedListener.current) return;

    const engine = useGameStore.getState().engine;
    if (!engine) return;

    hasAddedListener.current = true;

    const handleAction = (action: any) => {
      // 只处理出牌动作且有目标的情况，且action中包含cardName
      // 注意：GameAction.PLAY_CARD 的值是 'play_card'
      // 排除响应动作（如打出闪），不触发动画
      if (action.action === 'play_card' && action.targetIds && action.targetIds.length > 0 && action.cardName && !action.isResponse && !action.isEffectResult) {
        // 触发动画 - 支持多目标（如南蛮入侵、万箭齐发）
        // 锦囊牌只在"打出"时播放一次，效果结算通知（isEffectResult）不再重复播放
        setCardAnimation({
          sourcePlayerId: action.playerId,
          targetPlayerIds: action.targetIds,  // 传递所有目标
          cardName: action.cardName,
          timestamp: Date.now(),
        });
      }

      // 显示出牌信息（包括有目标和无目标的牌，以及决斗/无懈可击响应）
      // 决斗响应打出的杀日志文案不含"决斗"字样，这里用 pendingResponse 结构判断
      const gameStateForDisplay = useGameStore.getState().gameState;
      const isDuelResponse = action.isResponse &&
        gameStateForDisplay?.pendingResponse?.request.responseType === ResponseType.DUEL;
      // 无懈可击响应时引擎会先清除 pendingResponse 再通知，这里直接按牌名判断，确保在牌桌上展示
      const isNullificationResponse = action.isResponse && action.cardName === SpellCardName.NULLIFICATION;
      // 锦囊/响应链的结算结果通知（效果结算、被抵消或生效）：读结构化字段，不解析日志文案
      const isEffectResultAction = action.isEffectResult === true;
      const isSpellResultAction = action.action === 'play_card' && (isEffectResultAction ||
        action.spellNullified === true || action.spellEffective === true);

      // 逐目标结算的锦囊：开始记录本体牌，供全部目标结算完成后移除
      const isPerTargetSpellName = action.cardName === SpellCardName.SAVAGE ||
        action.cardName === SpellCardName.ARCHERY ||
        action.cardName === SpellCardName.IRON_CHAIN;
      if (action.action === 'play_card' && !action.isResponse && !isEffectResultAction) {
        if (isPerTargetSpellName && (action.targetIds?.length ?? 0) > 0) {
          perTargetSpellRef.current = { cardName: action.cardName!, bodyId: null };
          perTargetNullifyCardsRef.current = [];
        } else if (!isPerTargetSpellName) {
          perTargetSpellRef.current = null;
        }
      }
      const perTargetSpell = perTargetSpellRef.current;

      if (action.action === 'play_card' && action.cardName && (!action.isResponse || isDuelResponse || isNullificationResponse)) {
        const gameState = gameStateForDisplay;
        if (gameState) {
          const player = gameState.players.find(p => p.id === action.playerId);
          const target = action.targetIds?.length > 0
            ? gameState.players.find(p => p.id === action.targetIds[0])
            : undefined;

          // 查找卡牌信息
          // 对于决斗响应，卡牌已经在弃牌堆中（因为引擎先移除卡牌再触发监听器）
          let playedCard = player?.handCards.find(c => c.id === action.cardId);
          if (!playedCard && action.cardId) {
            // 从弃牌堆中查找（按时间倒序，找最近的一张）
            playedCard = gameState.discardPile
              .slice()
              .reverse()
              .find(c => c.id === action.cardId);
          }

          // 决斗响应的特殊处理：如果找不到卡牌，创建一个临时卡牌对象
          if (!playedCard && isDuelResponse && action.cardName) {
            playedCard = {
              id: action.cardId || `duel_card_${Date.now()}`,
              name: action.cardName,
              type: 'basic' as CardType,
              suit: CardSuit.SPADE,
              number: 1,
              color: CardColor.BLACK,
              description: '决斗中打出的杀',
            } as GameCard;
          }

          if (player && playedCard) {
            const playedCardId = playedCard.id;
            const newCard: PlayedCardInfo = {
              id: `card_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
              card: playedCard,
              playerName: player.character.name,
              targetName: target?.character.name,
              timestamp: Date.now(),
            };

            // 响应链中的牌（锦囊本体与无懈可击）保留到结算结果出现后再统一消失
            const isChainDisplayCard = !isEffectResultAction && (
              isNullificationResponse ||
              (!action.isResponse && playedCard.type === CardType.SPELL)
            );

            // 添加新牌到列表开头；同一张牌在"打出"与"效果结算"时各通知一次，去重避免重复展示
            setPlayedCards(prev => {
              const duplicated = prev.some(
                c => c.card.id === playedCardId && c.playerName === newCard.playerName
              );
              if (duplicated) return prev;
              return [newCard, ...prev].slice(0, 5); // 最多显示5张牌
            });

            if (isChainDisplayCard) {
              if (perTargetSpell) {
                // 逐目标结算：本体牌单独记录；无懈可击按目标记录，均不进入统一清除集合
                if (isNullificationResponse) {
                  perTargetNullifyCardsRef.current.push({ uiId: newCard.id, targetId: action.targetIds?.[0] });
                } else if (!perTargetSpell.bodyId) {
                  perTargetSpell.bodyId = newCard.id;
                }
              } else {
                // 新一轮响应开始，取消上一次的清除计划，等待本轮结算结果
                if (heldCardsClearTimerRef.current) {
                  clearTimeout(heldCardsClearTimerRef.current);
                  heldCardsClearTimerRef.current = null;
                }
                heldPlayedCardIdsRef.current.add(newCard.id);
              }
            } else {
              // 3秒后移除这张牌
              setTimeout(() => {
                setPlayedCards(prev => prev.filter(c => c.id !== newCard.id));
              }, 3000);
            }
          }
        }

      }

      // 逐目标结算的锦囊：每名目标结算完成后移除其无懈可击，全部结算完成后移除锦囊本体
      const activePerTargetSpell = perTargetSpellRef.current;
      if (activePerTargetSpell && action.action === 'play_card') {
        // 判断刚刚结算完成的目标
        let resolvedTargetId: string | undefined;
        if (action.spellTargetResolvedId) {
          // 引擎结构化标记：该目标本轮结算完成（被无懈抵消 / 铁索状态已变更）
          resolvedTargetId = action.spellTargetResolvedId;
        } else if (action.isResponse && action.cardName !== SpellCardName.NULLIFICATION && action.playerId) {
          // 南蛮入侵/万箭齐发：该目标打出杀/闪或受到伤害，本目标结算完成
          resolvedTargetId = action.playerId;
        }

        if (resolvedTargetId) {
          const removedIds = perTargetNullifyCardsRef.current
            .filter(item => item.targetId === resolvedTargetId)
            .map(item => item.uiId);
          if (removedIds.length > 0) {
            perTargetNullifyCardsRef.current =
              perTargetNullifyCardsRef.current.filter(item => item.targetId !== resolvedTargetId);
            setTimeout(() => {
              setPlayedCards(prev => prev.filter(c => !removedIds.includes(c.id)));
            }, 1000);
          }
        }

        // 所有目标结算完成：移除锦囊本体（spellFinished 由引擎在多目标锦囊收尾时置位）
        const isWholeSpellFinished = action.spellFinished === true;
        if (isWholeSpellFinished) {
          const bodyId = activePerTargetSpell.bodyId;
          if (bodyId) {
            setTimeout(() => {
              setPlayedCards(prev => prev.filter(c => c.id !== bodyId));
            }, 3000);
          }
          perTargetSpellRef.current = null;
          perTargetNullifyCardsRef.current = [];
        }
      }

      // 结算结果出现（单目标锦囊）：响应链展示的牌再保留 3 秒后统一消失
      if (isSpellResultAction && heldPlayedCardIdsRef.current.size > 0) {
        const heldIds = new Set(heldPlayedCardIdsRef.current);
        heldPlayedCardIdsRef.current.clear();
        if (heldCardsClearTimerRef.current) {
          clearTimeout(heldCardsClearTimerRef.current);
        }
        heldCardsClearTimerRef.current = setTimeout(() => {
          heldCardsClearTimerRef.current = null;
          setPlayedCards(prev => prev.filter(c => !heldIds.has(c.id)));
        }, 3000);
      }

      // 处理技能动作（如司马懿的反馈）
      if (action.action === 'use_skill' && action.logMessage) {
        // 在中间提示区显示技能效果
        setSkillNotice({ message: action.logMessage, timestamp: Date.now() });

        // 3秒后清除提示
        setTimeout(() => {
          setSkillNotice(prev => {
            // 只清除当前显示的提示，如果已经被新的提示替换则不清除
            if (prev && prev.message === action.logMessage) {
              return null;
            }
            return prev;
          });
        }, 3000);
      }

      // 处理技能获得手牌（如反馈）
      if (action.action === 'skill_steal_card' && action.stolenCard && action.stolenFromPlayerId) {
        const gameState = useGameStore.getState().gameState;
        if (gameState) {
          const fromPlayer = gameState.players.find(p => p.id === action.stolenFromPlayerId);
          const toPlayer = gameState.players.find(p => p.id === action.playerId);

          if (fromPlayer && toPlayer) {
            // 创建被偷的牌的信息，用于动画显示
            const stolenCardInfo: PlayedCardInfo = {
              id: `stolen_${Date.now()}`,
              card: action.stolenCard,
              playerName: `${fromPlayer.character.name}→${toPlayer.character.name}`,
              timestamp: Date.now(),
              isStolenCard: true, // 标记为被偷的牌
            };

            // 添加到手牌消失动画列表
            setDisappearingCards(prev => [...prev, stolenCardInfo]);

            // 2秒后移除动画
            setTimeout(() => {
              setDisappearingCards(prev => prev.filter(c => c.id !== stolenCardInfo.id));
            }, 2000);
          }
        }
      }

      // 处理火攻展示牌
      if (action.action === 'play_card' && action.cardName === '火攻' && action.fireAttackShownCard) {
        console.log('[GameBoard] 处理火攻展示牌:', action.fireAttackShownCard);
        const gameState = useGameStore.getState().gameState;
        if (gameState) {
          const target = gameState.players.find(p => p.id === action.targetIds?.[0]);
          if (target) {
            // 生成唯一 id，确保不重复
            const cardId = action.fireAttackShownCard.id;
            const shownCardInfo: PlayedCardInfo = {
              id: `fire_attack_shown_${cardId}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
              card: action.fireAttackShownCard,
              playerName: `${target.character.name}展示`,
              timestamp: Date.now(),
              isFireAttackShown: true, // 标记为火攻展示牌
            };
            console.log('[GameBoard] 添加火攻展示牌到 playedCards:', shownCardInfo);
            // 检查是否已存在相同的火攻展示牌（根据卡牌 id 判断）
            setPlayedCards(prev => {
              const existingCard = prev.find(c => c.isFireAttackShown && c.card.id === cardId);
              if (existingCard) {
                console.log('[GameBoard] 火攻展示牌已存在，跳过添加');
                return prev;
              }
              const newCards = [shownCardInfo, ...prev].slice(0, 5);
              console.log('[GameBoard] 更新后的 playedCards:', newCards);
              return newCards;
            });
            // 5秒后移除（火攻展示牌显示更久）
            setTimeout(() => {
              setPlayedCards(prev => prev.filter(c => c.id !== shownCardInfo.id));
            }, 5000);
          } else {
            console.warn('[GameBoard] 火攻展示牌处理失败：找不到目标玩家', action.targetIds);
          }
        } else {
          console.warn('[GameBoard] 火攻展示牌处理失败：gameState 为空');
        }
      }

      // 处理判定动画（兵粮寸断、乐不思蜀、闪电、八卦阵等）
      if (action.action === 'judge' && action.judgeCard) {
        const judgeTypeNames: Record<string, string> = {
          'supply_shortage': '兵粮寸断',
          'indulgence': '乐不思蜀',
          'lightning': '闪电',
          'ba_gua': '八卦阵',
        };
        const judgeTypeName = judgeTypeNames[action.judgeType || ''] || '判定';

        // 设置判定动画状态
        const currentTimestamp = Date.now();
        setJudgeAnimation({
          judgeType: action.judgeType || '',
          judgeTypeName,
          judgeCard: action.judgeCard,
          isEffective: action.isEffective || false,
          playerId: action.playerId,
          timestamp: currentTimestamp,
        });

        // 3秒后清除判定动画
        setTimeout(() => {
          setJudgeAnimation(prev => {
            if (prev && prev.timestamp === currentTimestamp) {
              return null;
            }
            return prev;
          });
        }, 3000);
      }
    };

    // 添加监听器
    const unsubscribe = engine.onAction(handleAction);

    // 返回清理函数
    return () => {
      unsubscribe();
    };
  }, [isGameStarted]);

  // 离开出牌阶段时自动退出离间选择模式
  useEffect(() => {
    if (gameState && gameState.phase !== GamePhase.PLAY && lijianMode) {
      setLijianMode(false);
      selectCard(null);
      clearTarget();
    }
  }, [gameState?.phase, lijianMode]);

  // 当cardAnimation变化时，计算位置并设置线条
  useEffect(() => {
    if (!cardAnimation) return;

    // 多次尝试获取refs，因为React可能需要几个渲染周期
    let retryCount = 0;
    const maxRetries = 10;

    const tryCalculatePosition = () => {
      const sourceEl = playerRefs.current.get(cardAnimation.sourcePlayerId);
      const boardEl = document.querySelector('.game-board') as HTMLElement;

      if (sourceEl && boardEl) {
        const sourceRect = sourceEl.getBoundingClientRect();
        const boardRect = boardEl.getBoundingClientRect();
        const sourceCenter = {
          x: sourceRect.left + sourceRect.width / 2,
          y: sourceRect.top + sourceRect.height / 2,
        };

        // 计算从矩形中心沿指定方向射出后与矩形边缘的交点
        const getEdgePoint = (
          center: { x: number; y: number },
          width: number,
          height: number,
          dirX: number,
          dirY: number
        ) => {
          const scaleX = dirX !== 0 ? (width / 2) / Math.abs(dirX) : Infinity;
          const scaleY = dirY !== 0 ? (height / 2) / Math.abs(dirY) : Infinity;
          const scale = Math.min(scaleX, scaleY);
          return { x: center.x + dirX * scale, y: center.y + dirY * scale };
        };

        // 计算所有目标的连线位置
        const positions: { start: { x: number, y: number }, end: { x: number, y: number } }[] = [];

        for (const targetId of cardAnimation.targetPlayerIds) {
          const targetEl = playerRefs.current.get(targetId);
          if (targetEl) {
            const targetRect = targetEl.getBoundingClientRect();
            const targetCenter = {
              x: targetRect.left + targetRect.width / 2,
              y: targetRect.top + targetRect.height / 2,
            };
            const dx = targetCenter.x - sourceCenter.x;
            const dy = targetCenter.y - sourceCenter.y;
            const length = Math.hypot(dx, dy);
            if (length === 0) continue;
            const dirX = dx / length;
            const dirY = dy / length;

            // 起点：使用者武将牌边缘再向外 8px（从武将牌外出发）
            const startEdge = getEdgePoint(sourceCenter, sourceRect.width, sourceRect.height, dirX, dirY);
            // 终点：目标武将牌边缘（箭头指向武将牌）
            const endEdge = getEdgePoint(targetCenter, targetRect.width, targetRect.height, -dirX, -dirY);

            positions.push({
              start: {
                x: startEdge.x + dirX * 8 - boardRect.left,
                y: startEdge.y + dirY * 8 - boardRect.top,
              },
              end: {
                x: endEdge.x - boardRect.left,
                y: endEdge.y - boardRect.top,
              },
            });
          }
        }

        if (positions.length > 0) {
          setLinePositions(positions);
          return;
        }
      }

      // 如果找不到refs，延迟后重试
      if (retryCount < maxRetries) {
        retryCount++;
        setTimeout(tryCalculatePosition, 100);
      }
    };

    // 等待一下再开始尝试（确保React完成渲染）
    setTimeout(tryCalculatePosition, 100);

    // 2秒后清除动画
    const clearTimer = setTimeout(() => {
      setCardAnimation(null);
      setLinePositions([]);
    }, 2500);

    return () => clearTimeout(clearTimer);
  }, [cardAnimation]);

  // 一键导出 UI 问题报告（截图 + 布局 + 游戏状态 + 最近日志）
  const handleReportUI = async () => {
    const trace = uiLogger.begin('ui.reportIssue', {
      phase: gameState?.phase,
      round: gameState?.round,
    });
    setReportStatus('正在收集诊断信息…');
    try {
      const result = await uiLogger.reportIssue();
      if (result.success) {
        const target = result.relativeDir || result.filePath || result.dir || '';
        setReportStatus(target ? `已保存：${target}` : '诊断报告已生成');
      } else {
        setReportStatus(`导出失败：${result.error || '未知错误'}`);
      }
      trace.end({ ok: !!result.success });
    } catch (e) {
      trace.fail('exception', { message: String(e) });
      setReportStatus('导出失败，请查看控制台日志');
    }
    window.setTimeout(() => setReportStatus(null), 8000);
  };

  // 处理调试模式开始
  const handleDebugStart = (config: DebugConfig) => {
    setShowDebugSetup(false);
    let engine = useGameStore.getState().engine;

    // 如果 engine 为 null（游戏结束后），需要先初始化
    if (!engine) {
      console.log('引擎为null，先初始化游戏');
      initGame(4, true);
      engine = useGameStore.getState().engine;
    }

    if (engine) {
      engine.startDebugGame(config);
      // 获取游戏状态并更新 store
      const gameState = engine.getState();
      const currentPlayer = gameState.players[gameState.currentPlayerIndex];
      useGameStore.setState({
        isGameStarted: true,
        gameState,
        logs: [`游戏开始！${currentPlayer.character.name} 的回合`],
        attackCountThisTurn: 0,
      });
    } else {
      console.error('无法初始化游戏引擎');
    }
  };

  // 渲染版本令牌：引擎会原地修改玩家/手牌数据，React.memo 只能比较引用；
  // 游戏数据、选牌/选目标、托管、离间模式或错误提示变化时更新，
  // 计时器每秒刷新不会触发 memo 子组件重渲染
  const renderVersion = useMemo(
    () => ({ gameState, selectedCardId, selectedTargetIds, isTrusteeship, attackCountThisTurn, lijianMode, errorTimeout }),
    [gameState, selectedCardId, selectedTargetIds, isTrusteeship, attackCountThisTurn, lijianMode, errorTimeout]
  );

  // 游戏未开始时显示主界面或调试界面
  if (!isGameStarted) {
    // 游戏资源预览
    if (showResourcePreview) {
      return <ResourcePreview onClose={() => setShowResourcePreview(false)} />;
    }

    // UI 预览
    if (showUIPreview) {
      return <UIPreview onClose={() => setShowUIPreview(false)} />;
    }

    // 如果应该显示调试界面，直接显示调试界面
    if (showDebugSetup) {
      return (
        <DebugSetup
          onStartDebug={handleDebugStart}
          onCancel={() => setShowDebugSetup(false)}
        />
      );
    }

    return (
      <div className="start-screen" data-ui="start.screen">
        {/* 四角金属角饰 */}
        <div className="start-frame" aria-hidden="true">
          <span className="start-corner tl" />
          <span className="start-corner tr" />
          <span className="start-corner bl" />
          <span className="start-corner br" />
        </div>

        <div className="start-hero">
          <div className="start-title-eng">THREE KINGDOMS · CARD</div>
          <h1 className="start-title">三国卡牌</h1>
          <div className="start-title-rule"><span /></div>
          <div className="start-title-sub">合纵连横 · 逐鹿天下</div>
        </div>

        <div className="start-buttons">
          <button className="start-btn" data-ui="start.play" onClick={() => startGame(4)}>
            开始游戏
          </button>
          <div className="start-sub-buttons">
            <button className="preview-btn" onClick={() => setShowUIPreview(true)}>
              UI 预览
            </button>
            <button
              className="preview-btn resource-btn"
              data-ui="start.resourcePreview"
              onClick={() => setShowResourcePreview(true)}
            >
              游戏资源预览
            </button>
            <button className="debug-btn" onClick={() => setShowDebugSetup(true)}>
              调试模式
            </button>
          </div>
        </div>

        <div className="start-footer">三国题材 · 卡牌对战</div>
      </div>
    );
  }

  if (!gameState) return null;

  const currentPlayer = gameState.players[gameState.currentPlayerIndex];
  const humanPlayer = gameState.players[0];
  const isHumanTurn = currentPlayer.id === humanPlayer.id && !isTrusteeship;
  const opponents = gameState.players.filter((_, index) => index !== 0);

  // 无懈可击响应：轮到人类玩家被询问时提示（支持反无懈连锁）
  const pendingNullify = gameState.phase === GamePhase.RESPONSE &&
    gameState.pendingResponse?.request.responseType === ResponseType.NULLIFY &&
    !gameState.pendingResponse.resolved
    ? gameState.pendingResponse
    : undefined;
  const humanNullifyCard = humanPlayer.handCards.find(c => c.name === SpellCardName.NULLIFICATION);
  const isHumanNullifyPrompt = !!pendingNullify &&
    (pendingNullify.request.nullifyPendingIds
      ? pendingNullify.request.nullifyPendingIds.includes(humanPlayer.id)
      : pendingNullify.request.targetPlayerId === humanPlayer.id) &&
    !humanPlayer.isDead &&
    !!humanNullifyCard;
  const isCounterNullify = ((pendingNullify?.request.nullifyCount ?? 0) % 2) === 1;

  // 无懈可击响应阶段：所有玩家共享同一个倒计时（武将牌下方细黄色计时条）
  const sharedResponseTimer = pendingNullify && isTimerRunning && !isPaused && maxTime > 0
    ? { timeLeft, maxTime }
    : null;

  // 找到主公
  const lordPlayer = gameState.players.find(p => p.identity === Identity.LORD);

  // 座位号：主公为 1 号，其余按牌桌逆时针方向（players 数组顺序）依次编号，出牌顺序与座位号一致
  const seatPlayerCount = gameState.players.length;
  const lordSeatIndex = lordPlayer
    ? gameState.players.findIndex(p => p.id === lordPlayer.id)
    : 0;
  const getSeatNumber = (playerId: string): number => {
    const index = gameState.players.findIndex(p => p.id === playerId);
    if (index < 0) return 0;
    return ((index - lordSeatIndex + seatPlayerCount) % seatPlayerCount) + 1;
  };
  // 逆时针座位：自己的下家在右侧，因此对手按数组顺序反向铺开，保证座位号自右向左递增
  const opponentsInSeatOrder = [...opponents].reverse();

  const handleCardClickInner = (cardId: string) => {
    const clickedCard = humanPlayer.handCards.find(c => c.id === cardId);
    uiLogger.event('ui.cardClick', {
      cardId,
      cardName: clickedCard?.name,
      phase: gameState.phase,
      isHumanTurn,
    }, 'info', { uiId: `hand.card:${cardId}` });

    // 濒死阶段（选择桃或酒）
    if (gameState.phase === GamePhase.DYING && gameState.dyingState) {
      if (gameState.dyingState.playerId === humanPlayer.id) {
        const card = humanPlayer.handCards.find(c => c.id === cardId);
        if (!card) return;

        // 只能选择桃或酒
        if (card.name === BasicCardName.PEACH || card.name === BasicCardName.WINE) {
          setSelectedDyingCard(prev => prev === cardId ? null : cardId);
        } else {
          uiLogger.event('ui.action.rejected', {
            action: 'selectDyingCard',
            reason: 'card_not_peach_or_wine',
            cardId,
            cardName: card.name,
          }, 'warn', { uiId: `hand.card:${cardId}` });
        }
      }
      return;
    }

    // 响应阶段（选择响应牌）
    if (gameState.phase === GamePhase.RESPONSE) {
      const pendingResponse = gameState.pendingResponse;
      if (pendingResponse) {
        // 决斗阶段使用 duelState.currentTurnId 判断
        const isDuel = pendingResponse.request.responseType === ResponseType.DUEL;
        // 火攻阶段
        const isFireAttack = pendingResponse.request.responseType === ResponseType.FIRE_ATTACK;
        let currentTurnId: string;
        if (isDuel && pendingResponse.duelState) {
          currentTurnId = pendingResponse.duelState.currentTurnId;
        } else if (isFireAttack && pendingResponse.fireAttackState) {
          // 火攻第一阶段：目标选择展示牌，使用 targetId
          // 火攻第二阶段：火攻使用者弃牌，使用 sourceId
          if (pendingResponse.fireAttackState.waitingForTarget) {
            currentTurnId = pendingResponse.fireAttackState.targetId;
          } else {
            currentTurnId = pendingResponse.fireAttackState.sourceId;
          }
        } else {
          currentTurnId = pendingResponse.request.targetPlayerId;
        }

        if (currentTurnId === humanPlayer.id) {
          const card = humanPlayer.handCards.find(c => c.id === cardId);
          if (!card) return;

          // 使用辅助函数检查卡牌是否是有效的响应牌（龙胆：杀↔闪转换响应）
          const responseType = pendingResponse.request.responseType;
          if (responseType && isValidResponseCard(card, responseType, pendingResponse, hasSkill(humanPlayer, SkillId.LONGDAN))) {
            setSelectedResponseCard(prev => prev === cardId ? null : cardId);
          } else {
            uiLogger.event('ui.action.rejected', {
              action: 'selectResponseCard',
              reason: 'invalid_response_card',
              cardId,
              cardName: card.name,
              responseType,
            }, 'warn', { uiId: `hand.card:${cardId}` });
          }
        }
      }
      return;
    }

    if (!isHumanTurn) {
      uiLogger.event('ui.action.rejected', {
        action: 'selectCard',
        reason: 'not_human_turn',
        cardId,
        phase: gameState.phase,
      }, 'warn', { uiId: `hand.card:${cardId}` });
      return;
    }

    // 出牌阶段
    if (gameState.phase === GamePhase.PLAY) {
      if (selectedCardId === cardId) {
        selectCard(null);
      } else {
        selectCard(cardId);
      }
    }
    // 弃牌阶段 - 选择要弃置的牌
    else if (gameState.phase === GamePhase.DISCARD) {
      if (discardInfo && discardInfo.cardsToDiscard > 0) {
        // 切换选择状态
        setSelectedDiscardCards(prev => {
          if (prev.includes(cardId)) {
            return prev.filter(id => id !== cardId);
          } else if (prev.length < discardInfo.cardsToDiscard) {
            return [...prev, cardId];
          }
          return prev;
        });
      }
    }
  };

  const handleCardClick = (cardId: string) => {
    uiLogger.withTrace('ui.cardClick', {
      cardId,
      cardName: humanPlayer.handCards.find(c => c.id === cardId)?.name,
      phase: gameState.phase,
      isHumanTurn,
    }, () => {
      handleCardClickInner(cardId);
      return true;
    });
  };

  // ==================== 卡牌目标检查辅助函数 ====================

  /**
   * 检查卡牌是否需要选择目标
   */
  const cardNeedsTarget = (card: GameCard): boolean => {
    // 装备牌不需要选择目标（对自己使用）
    if (card.type === CardType.EQUIPMENT) {
      return false;
    }

    // 基本牌：杀、雷杀、火杀需要目标
    if (card.type === CardType.BASIC) {
      return card.name === BasicCardName.ATTACK ||
             card.name === BasicCardName.THUNDER_ATTACK ||
             card.name === BasicCardName.FIRE_ATTACK_CARD;
    }

    // 锦囊牌
    if (card.type === CardType.SPELL) {
      // 不需要选择目标的锦囊牌
      const noTargetSpells = [
        SpellCardName.DRAW_TWO,     // 无中生有
        SpellCardName.SAVAGE,       // 南蛮入侵
        SpellCardName.ARCHERY,      // 万箭齐发
        SpellCardName.PEACH_GARDEN, // 桃园结义
        SpellCardName.GRAIN,        // 五谷丰登
        SpellCardName.NULLIFICATION, // 无懈可击（响应牌）
      ];
      return !noTargetSpells.includes(card.name as SpellCardName);
    }

    return false;
  };

  /**
   * 检查卡牌是否是单目标牌
   */
  const isSingleTargetCard = (card: GameCard): boolean => {
    if (card.type === CardType.EQUIPMENT) {
      return false; // 装备牌对自己使用，不算"选择目标"
    }

    // 基本牌：杀系列是单目标
    if (card.type === CardType.BASIC) {
      return card.name === BasicCardName.ATTACK ||
             card.name === BasicCardName.THUNDER_ATTACK ||
             card.name === BasicCardName.FIRE_ATTACK_CARD;
    }

    // 锦囊牌
    if (card.type === CardType.SPELL) {
      const singleTargetSpells = [
        SpellCardName.DUEL,             // 决斗
        SpellCardName.FIRE_ATTACK,      // 火攻
        SpellCardName.STEAL,            // 顺手牵羊
        SpellCardName.DISMANTLE,        // 过河拆桥
        SpellCardName.INDULGENCE,       // 乐不思蜀
        SpellCardName.SUPPLY_SHORTAGE,  // 兵粮寸断
        SpellCardName.LIGHTNING,        // 闪电（对自己使用）
      ];
      return singleTargetSpells.includes(card.name as SpellCardName);
    }

    return false;
  };

  /**
   * 检查当前选中的牌是否满足出牌条件
   * - 需要目标的牌必须选择了目标
   * - 单目标牌必须选择且只能选择一个目标
   */
  const canPlaySelectedCard = (): boolean => {
    if (!selectedCardId) return false;

    const selectedCard = humanPlayer.handCards.find(c => c.id === selectedCardId);
    if (!selectedCard) return false;

    // 检查是否需要目标
    if (cardNeedsTarget(selectedCard)) {
      // 需要目标但没有选择目标
      if (selectedTargetIds.length === 0) {
        return false;
      }

      // 单目标牌只能选择一个目标
      if (isSingleTargetCard(selectedCard) && selectedTargetIds.length > 1) {
        return false;
      }
    }

    return true;
  };

  // 选中牌在出牌阶段的目标需求（考虑武圣/龙胆当杀、国色当乐不思蜀的技能转换）
  const getSelectedCardTargetMode = (card: GameCard): 'attack' | 'indulgence' | 'targeted' | 'none' => {
    if (card.type === CardType.EQUIPMENT) return 'none';

    const isAttackName = card.name === BasicCardName.ATTACK ||
      card.name === BasicCardName.THUNDER_ATTACK ||
      card.name === BasicCardName.FIRE_ATTACK_CARD;

    // 杀，或可通过武圣/龙胆当作杀使用
    if (isAttackName ||
      (hasSkill(humanPlayer, SkillId.WUSHENG) && card.color === CardColor.RED) ||
      (hasSkill(humanPlayer, SkillId.LONGDAN) && card.name === BasicCardName.DODGE)) {
      return 'attack';
    }

    // 国色：红桃牌可当作乐不思蜀使用
    if (hasSkill(humanPlayer, SkillId.GUOSE) && card.suit === CardSuit.HEART && card.name !== SpellCardName.INDULGENCE) {
      return 'indulgence';
    }

    // 基本牌中只有杀系列需要指定其他角色（闪/桃/酒均为自用或响应牌）
    if (card.type === CardType.BASIC) return 'none';

    if (card.type === CardType.SPELL) {
      const noTargetSpells = [
        SpellCardName.DRAW_TWO,        // 无中生有
        SpellCardName.SAVAGE,          // 南蛮入侵
        SpellCardName.ARCHERY,         // 万箭齐发
        SpellCardName.PEACH_GARDEN,    // 桃园结义
        SpellCardName.GRAIN,           // 五谷丰登
        SpellCardName.NULLIFICATION,   // 无懈可击（响应牌）
      ];
      return noTargetSpells.includes(card.name as SpellCardName) ? 'none' : 'targeted';
    }

    return 'none';
  };

  // 检查是否可以选择某个玩家作为目标
  const canSelectTarget = (targetPlayer: typeof humanPlayer): boolean => {
    if (!isHumanTurn || gameState.phase !== GamePhase.PLAY) return false;

    // 离间模式：只能选择存活的男性角色
    if (lijianMode) {
      return !targetPlayer.isDead && targetPlayer.character.gender === Gender.MALE;
    }

    if (!selectedCardId) return false; // 没有选牌时不能选目标

    const selectedCard = humanPlayer.handCards.find(c => c.id === selectedCardId);
    if (!selectedCard) return false;

    // 装备牌只能对自己使用
    if (selectedCard.type === CardType.EQUIPMENT) {
      return false;
    }

    // 火攻可以选择自己作为目标
    if (selectedCard.type === CardType.SPELL &&
        selectedCard.name === SpellCardName.FIRE_ATTACK) {
      // 火攻：可以选择任何有手牌的玩家，包括自己
      return !targetPlayer.isDead && targetPlayer.handCards.length > 0;
    }

    // 铁索连环：可以选择任何存活角色（包括自己），用于进入/解除连环状态
    if (selectedCard.type === CardType.SPELL &&
        selectedCard.name === SpellCardName.IRON_CHAIN) {
      return !targetPlayer.isDead;
    }

    // 不能选择其他玩家作为目标（装备牌和火攻已经处理过了）
    if (targetPlayer.id === humanPlayer.id) return false;

    const targetMode = getSelectedCardTargetMode(selectedCard);

    // 杀（含武圣/龙胆转换）：检查攻击范围
    if (targetMode === 'attack') {
      return DistanceCalculator.canAttack(humanPlayer, targetPlayer, gameState.players);
    }

    // 乐不思蜀（含国色转换）：距离限制为1
    if (targetMode === 'indulgence') {
      return DistanceCalculator.calculateDistance(humanPlayer, targetPlayer, gameState.players) <= 1;
    }

    // 不需要选择目标的牌（闪/桃/酒等基本牌、无目标锦囊）
    if (targetMode === 'none') {
      return false;
    }

    // 其他需要指定目标的锦囊牌
    if (selectedCard.name === SpellCardName.STEAL ||
      selectedCard.name === SpellCardName.SUPPLY_SHORTAGE ||
      selectedCard.name === SpellCardName.INDULGENCE) {
      // 顺手牵羊、兵粮寸断、乐不思蜀：距离限制为1
      const distance = DistanceCalculator.calculateDistance(humanPlayer, targetPlayer, gameState.players);
      return distance <= 1;
    }
    // 过河拆桥、决斗等需要选择目标，没有距离限制
    return true;
  };

  // 检查是否应该显示为不可选状态（灰色）- 用于视觉反馈
  const isTargetUnselectable = (targetPlayer: typeof humanPlayer): boolean => {
    if (!isHumanTurn || gameState.phase !== GamePhase.PLAY) return false;

    // 离间模式：非男性或已阵亡的目标置灰
    if (lijianMode) {
      return targetPlayer.isDead || targetPlayer.character.gender !== Gender.MALE;
    }

    if (!selectedCardId) return false; // 没有选牌时不显示灰色
    if (targetPlayer.id === humanPlayer.id) return false; // 自己不显示灰色
    if (targetPlayer.isDead) return false; // 已死亡玩家不显示灰色

    const selectedCard = humanPlayer.handCards.find(c => c.id === selectedCardId);
    if (!selectedCard) return false;

    // 装备牌或不需要选择目标的牌（闪/桃/酒等基本牌、无目标锦囊）：不置灰
    if (getSelectedCardTargetMode(selectedCard) === 'none') {
      return false;
    }

    // 对于需要选择目标但不可选的卡牌，显示灰色
    return !canSelectTarget(targetPlayer);
  };

  const handlePlayerClickInner = (playerId: string) => {
    const targetPlayer = gameState.players.find(p => p.id === playerId);
    const selectedCard = humanPlayer.handCards.find(c => c.id === selectedCardId);

    uiLogger.event('ui.targetClick', {
      playerId,
      targetName: targetPlayer?.character.name,
      cardId: selectedCardId,
      cardName: selectedCard?.name,
      phase: gameState.phase,
      isHumanTurn,
    }, 'info', { uiId: `player.avatar:${playerId}` });

    // 离间模式：选择两名男性角色
    if (lijianMode) {
      if (!targetPlayer || targetPlayer.isDead) return;
      if (targetPlayer.character.gender !== Gender.MALE) {
        uiLogger.event('ui.action.rejected', {
          action: 'lijianTarget',
          reason: 'target_not_male',
          playerId,
        }, 'warn', { uiId: `player.avatar:${playerId}` });
        return;
      }
      if (selectedTargetIds.includes(playerId)) {
        selectTarget(playerId);
      } else if (selectedTargetIds.length < 2) {
        selectTarget(playerId);
      } else {
        uiLogger.event('ui.action.rejected', {
          action: 'lijianTarget',
          reason: 'already_two_targets',
          playerId,
        }, 'warn', { uiId: `player.avatar:${playerId}` });
      }
      return;
    }

    if (!isHumanTurn || gameState.phase !== GamePhase.PLAY) {
      uiLogger.event('ui.action.rejected', {
        action: 'selectTarget',
        reason: 'not_play_phase_or_not_human_turn',
        playerId,
        phase: gameState.phase,
      }, 'warn', { uiId: `player.avatar:${playerId}` });
      return;
    }

    // 装备牌只能对自己使用
    if (selectedCard?.type === CardType.EQUIPMENT) {
      if (playerId === humanPlayer.id) {
        // 点击自己，直接装备
        playCard();
      } else {
        uiLogger.event('ui.action.rejected', {
          action: 'selectTarget',
          reason: 'equipment_self_only',
          playerId,
          cardId: selectedCardId,
        }, 'warn', { uiId: `player.avatar:${playerId}` });
      }
      return;
    }

    // 火攻和铁索连环可以选择自己，其他非装备牌不能选择自己
    if (playerId === humanPlayer.id) {
      if (selectedCard?.type === CardType.SPELL &&
          (selectedCard?.name === SpellCardName.FIRE_ATTACK ||
            selectedCard?.name === SpellCardName.IRON_CHAIN)) {
        // 火攻/铁索连环可以选择自己，继续处理
      } else {
        uiLogger.event('ui.action.rejected', {
          action: 'selectTarget',
          reason: 'self_target_not_allowed',
          playerId,
          cardId: selectedCardId,
          cardName: selectedCard?.name,
        }, 'warn', { uiId: `player.avatar:${playerId}` });
        return; // 其他牌不能选择自己
      }
    }

    if (!targetPlayer) return;

    // 检查是否可以选择该目标
    if (!canSelectTarget(targetPlayer)) {
      if (selectedCard) {
        const distance = DistanceCalculator.calculateDistance(humanPlayer, targetPlayer, gameState.players);
        const attackRange = DistanceCalculator.getAttackRange(humanPlayer);

        // 清除之前的错误提示定时器
        if (errorTimeout) {
          clearTimeout(errorTimeout);
        }

        // 设置错误提示
        setErrorMessage(`${selectedCard.name} 无法选择该目标（距离: ${distance}, 攻击范围: ${attackRange}）`);

        // 3秒后清除错误提示
        const timeout = setTimeout(() => {
          setErrorMessage(null);
        }, 3000);
        setErrorTimeout(timeout);

        uiLogger.event('ui.action.rejected', {
          action: 'selectTarget',
          reason: 'target_not_selectable',
          playerId,
          cardId: selectedCardId,
          cardName: selectedCard.name,
          distance,
          attackRange,
        }, 'warn', { uiId: `player.avatar:${playerId}` });
      }
      return;
    }

    // 对于【杀】等单目标卡牌，切换目标时先清空之前的选择
    if (selectedCard?.name === BasicCardName.ATTACK) {
      // 如果点击的是已选中的目标，则取消选择
      if (selectedTargetIds.includes(playerId)) {
        selectTarget(playerId); // 取消选择
      } else {
        // 先清空所有选择，再选择新目标
        clearTarget();
        selectTarget(playerId);
      }
    } else if (selectedCard?.name === SpellCardName.IRON_CHAIN) {
      // 铁索连环：最多选择2个目标
      if (selectedTargetIds.includes(playerId)) {
        selectTarget(playerId);
      } else if (selectedTargetIds.length < 2) {
        selectTarget(playerId);
      } else {
        uiLogger.event('ui.action.rejected', {
          action: 'selectTarget',
          reason: 'iron_chain_max_two_targets',
          playerId,
          cardId: selectedCardId,
        }, 'warn', { uiId: `player.avatar:${playerId}` });
      }
    } else {
      // 其他卡牌使用原来的toggle逻辑
      selectTarget(playerId);
    }
  };

  const handlePlayerClick = (playerId: string) => {
    uiLogger.withTrace('ui.targetClick', {
      playerId,
      targetName: gameState.players.find(p => p.id === playerId)?.character.name,
      cardId: selectedCardId,
      phase: gameState.phase,
    }, () => {
      handlePlayerClickInner(playerId);
      return true;
    });
  };

  const handlePlayCard = () => {
    if (!selectedCardId) {
      uiLogger.event('ui.action.rejected', {
        action: 'playCard',
        reason: 'no_card_selected',
        phase: gameState.phase,
      }, 'warn');
      return;
    }
    uiLogger.withTrace('ui.playCard', {
      cardId: selectedCardId,
      targetIds: selectedTargetIds,
      phase: gameState.phase,
    }, () => {
      playCard(selectedCardId, selectedTargetIds);
      return true;
    });
  };

  // 计算选中牌可转换的目标牌名（武圣：红色牌当杀；龙胆：闪当杀；国色：红桃牌当乐不思蜀）
  const getTransformableAsCardName = (): string | null => {
    if (!selectedCardId) return null;
    const card = humanPlayer.handCards.find(c => c.id === selectedCardId);
    if (!card || card.type === CardType.EQUIPMENT) return null;
    const isAttack = card.name === BasicCardName.ATTACK ||
      card.name === BasicCardName.THUNDER_ATTACK ||
      card.name === BasicCardName.FIRE_ATTACK_CARD;

    // 武圣：红色非杀牌可当【杀】
    if (hasSkill(humanPlayer, SkillId.WUSHENG) && card.color === CardColor.RED && !isAttack) {
      return BasicCardName.ATTACK;
    }
    // 龙胆：闪可当【杀】
    if (hasSkill(humanPlayer, SkillId.LONGDAN) && card.name === BasicCardName.DODGE) {
      return BasicCardName.ATTACK;
    }
    // 国色：红桃非乐不思蜀牌可当【乐不思蜀】
    if (hasSkill(humanPlayer, SkillId.GUOSE) && card.suit === CardSuit.HEART && card.name !== SpellCardName.INDULGENCE) {
      return SpellCardName.INDULGENCE;
    }
    return null;
  };

  // 技能转换出牌（将选中牌当作目标牌使用）
  const handleTransformPlay = () => {
    if (!selectedCardId) {
      uiLogger.event('ui.action.rejected', {
        action: 'transformPlay',
        reason: 'no_card_selected',
      }, 'warn');
      return;
    }
    const asCardName = getTransformableAsCardName();
    if (!asCardName) {
      uiLogger.event('ui.action.rejected', {
        action: 'transformPlay',
        reason: 'no_transformable_card',
        cardId: selectedCardId,
      }, 'warn');
      return;
    }
    uiLogger.withTrace('ui.transformPlay', {
      cardId: selectedCardId,
      asCardName,
      targetIds: selectedTargetIds,
    }, () => {
      playCard(selectedCardId, selectedTargetIds, asCardName);
      return true;
    });
  };

  // 苦肉按钮对黄盖始终显示；不可用的时机（非自己回合/非出牌阶段/已阵亡）置灰
  // 1点体力也可以发动：先进入濒死，救回后再摸两张牌
  const hasKurou = hasSkill(humanPlayer, SkillId.KUROU);
  const canUseKurou = hasKurou &&
    isHumanTurn &&
    gameState.phase === GamePhase.PLAY &&
    !humanPlayer.isDead;

  // 离间（貂蝉）：弃置一张牌，令两名存活男性角色决斗
  const hasLijian = hasSkill(humanPlayer, SkillId.LIJIAN);
  const lijianMaleTargets = opponents.filter(p => !p.isDead && p.character.gender === Gender.MALE);
  const canUseLijian = hasLijian &&
    isHumanTurn &&
    gameState.phase === GamePhase.PLAY &&
    !humanPlayer.isDead &&
    humanPlayer.handCards.length > 0 &&
    lijianMaleTargets.length >= 2;

  // 计算需要弃置的牌数
  const getDiscardInfo = () => {
    if (!isHumanTurn || gameState.phase !== GamePhase.DISCARD) return null;
    const maxCards = humanPlayer.character.hp;
    const cardsToDiscard = Math.max(0, humanPlayer.handCards.length - maxCards);
    return { maxCards, cardsToDiscard };
  };

  const discardInfo = getDiscardInfo();

  // 检查卡牌是否可用（包括攻击范围和使用次数限制）
  const isCardPlayable = (card: typeof humanPlayer.handCards[0]): boolean => {
    // 如果不是自己的回合或不在出牌阶段，卡牌不可用
    if (!isHumanTurn || gameState.phase !== GamePhase.PLAY) return false;

    // 离间模式：任意手牌都可以选为弃置牌
    if (lijianMode) return true;

    // 无懈可击是响应牌，出牌阶段不能选中，也不能作为出牌目标
    if (card.name === SpellCardName.NULLIFICATION) return false;

    // 检查是否是"杀"卡牌（包括普通杀、雷杀、火杀）
    const isAttackCard = card.type === CardType.BASIC &&
      (card.name === BasicCardName.ATTACK || card.name === BasicCardName.THUNDER_ATTACK || card.name === BasicCardName.FIRE_ATTACK_CARD);
    if (isAttackCard) {
      // 检查本回合是否已经使用过杀（诸葛连弩/咆哮不限次数，由引擎统一判断）
      if (!engine?.canUseAttackThisTurn(humanPlayer.id)) {
        return false; // 已经用过杀，不能再用了
      }

      // 检查是否有可攻击的目标（至少有一个敌人在攻击范围内）
      const canAttackAny = opponents.some(opponent =>
        !opponent.isDead && DistanceCalculator.canAttack(humanPlayer, opponent, gameState.players)
      );
      return canAttackAny;
    }

    // 武圣（关羽）：红色牌可当【杀】使用（红色杀已在上面处理）
    if (hasSkill(humanPlayer, SkillId.WUSHENG) && card.color === CardColor.RED && card.type !== CardType.EQUIPMENT && !isAttackCard) {
      if (!engine?.canUseAttackThisTurn(humanPlayer.id)) {
        return false;
      }
      const canAttackAny = opponents.some(opponent =>
        !opponent.isDead && DistanceCalculator.canAttack(humanPlayer, opponent, gameState.players)
      );
      return canAttackAny;
    }

    // 龙胆（赵云）：闪可当【杀】使用
    if (hasSkill(humanPlayer, SkillId.LONGDAN) && card.name === BasicCardName.DODGE) {
      if (!engine?.canUseAttackThisTurn(humanPlayer.id)) {
        return false;
      }
      const canAttackAny = opponents.some(opponent =>
        !opponent.isDead && DistanceCalculator.canAttack(humanPlayer, opponent, gameState.players)
      );
      return canAttackAny;
    }

    // 国色（大乔）：红桃牌可当【乐不思蜀】使用
    if (hasSkill(humanPlayer, SkillId.GUOSE) && card.suit === CardSuit.HEART && card.type !== CardType.EQUIPMENT && card.name !== SpellCardName.INDULGENCE) {
      return opponents.some(opponent => !opponent.isDead && !opponent.delayedSpells.indulgence);
    }

    // 检查顺手牵羊的距离限制
    if (card.type === CardType.SPELL && card.name === SpellCardName.STEAL) {
      // 检查是否至少有一个目标在顺手牵羊的距离范围内
      const canStealAny = opponents.some(opponent =>
        !opponent.isDead &&
        (opponent.handCards.length > 0 || Object.keys(opponent.equipment).length > 0) &&
        DistanceCalculator.calculateDistance(humanPlayer, opponent, gameState.players) <= 1
      );
      return canStealAny;
    }

    // 检查兵粮寸断的距离限制（距离为1）
    if (card.type === CardType.SPELL && card.name === SpellCardName.SUPPLY_SHORTAGE) {
      // 检查是否至少有一个目标在兵粮寸断的距离范围内（距离1）
      const canUseSupplyShortage = opponents.some(opponent =>
        !opponent.isDead &&
        !opponent.delayedSpells.supplyShortage && // 目标不能有已有的兵粮寸断
        DistanceCalculator.calculateDistance(humanPlayer, opponent, gameState.players) <= 1
      );
      return canUseSupplyShortage;
    }

    // 检查乐不思蜀的距离限制（距离为1）
    if (card.type === CardType.SPELL && card.name === SpellCardName.INDULGENCE) {
      // 检查是否至少有一个目标在乐不思蜀的距离范围内（距离1）
      const canUseIndulgence = opponents.some(opponent =>
        !opponent.isDead &&
        !opponent.delayedSpells.indulgence && // 目标不能有已有的乐不思蜀
        DistanceCalculator.calculateDistance(humanPlayer, opponent, gameState.players) <= 1
      );
      return canUseIndulgence;
    }

    // 闪是响应牌，出牌阶段不能直接使用（武圣/龙胆转换已在上面处理）
    if (card.name === BasicCardName.DODGE) return false;

    // 桃：体力已满时不能使用（武圣/国色转换已在上面处理）
    if (card.name === BasicCardName.PEACH && humanPlayer.character.hp >= humanPlayer.character.maxHp) return false;

    return true;
  };

  // 处理点击游戏板其他区域放下手牌
  const handleBoardClick = (e: React.MouseEvent) => {
    // 检查点击目标是否是游戏板本身或者是game-content（即不是手牌、按钮等交互元素）
    const target = e.target as HTMLElement;
    const isHandCard = target.closest('.hand-card-wrapper') !== null;
    const isCard = target.closest('.card') !== null;
    const isButton = target.closest('button') !== null;
    const isPlayerAvatar = target.closest('.player-avatar') !== null;
    const isSkillItem = target.closest('.skill-item-left') !== null;
    const isModal = target.closest('.deck-modal-overlay') !== null;

    // 如果点击的是手牌、按钮、玩家头像、技能或弹窗，不处理
    if (isHandCard || isCard || isButton || isPlayerAvatar || isSkillItem || isModal) {
      return;
    }

    // 如果在出牌阶段且有选中的手牌，取消选择
    if (gameState.phase === GamePhase.PLAY && selectedCardId) {
      selectCard(null);
    }
  };

  return (
    <div className="game-board" data-ui="board.root" data-ui-layout="region" onClick={handleBoardClick}>
      <div
        className="game-content"
        data-ui="board.content"
        ref={gameContentRef}
        style={{
          width: '100vw',
          height: '100vh',
        }}
      >
        <div className="game-header" data-ui="board.header" data-ui-layout="region">
          <div className="game-title">三国卡牌</div>
          <div className="game-info">
            <span>第 {gameState.round} 轮</span>
            <span className="game-phase">{getPhaseText(gameState.phase)}</span>
            <span className="current-player">当前回合: {currentPlayer.character.name}</span>
            <span
              className="deck-info clickable"
              data-ui="board.deck-badge"
              onClick={() => {
                uiLogger.event('ui.openDeck', { deckCount: gameState.deck.length }, 'info', {
                  uiId: 'board.deck-badge',
                });
                setShowDeckModal(true);
              }}
              title="点击查看牌堆"
            >
              牌堆: {gameState.deck.length} 张
            </span>
            <span
              className="discard-info clickable"
              data-ui="board.discard-badge"
              onClick={() => {
                uiLogger.event('ui.openDiscardPile', { discardCount: gameState.discardPile.length }, 'info', {
                  uiId: 'board.discard-badge',
                });
                setShowDiscardModal(true);
              }}
              title="点击查看弃牌堆"
            >
              弃牌: {gameState.discardPile.length} 张
            </span>
          </div>

          <div className="header-actions">
            {/* 反馈 UI 问题 */}
            <button
              className="ui-report-btn"
              data-ui="board.report-ui"
              onClick={handleReportUI}
              title="导出截图、布局、游戏状态和最近日志，便于排查界面问题"
            >
              反馈UI问题
            </button>

            {/* 暂停/恢复按钮 */}
            <button
              className={`pause-btn ${isPaused ? 'paused' : ''}`}
              data-ui="board.pause"
              onClick={() => {
                uiLogger.event('ui.togglePause', { paused: !isPaused }, 'info', {
                  uiId: 'board.pause',
                });
                if (isPaused) {
                  resumeGame();
                } else {
                  pauseGame();
                }
              }}
            >
              {isPaused ? '▶ 继续' : '⏸ 暂停'}
            </button>
          </div>
        </div>

        {reportStatus && (
          <div className="ui-report-status" data-ui="board.report-status">
            {reportStatus}
          </div>
        )}

        {/* 暂停指示器 */}
        {isPaused && (
          <div className="pause-overlay">
            <div className="pause-content">
              <div className="pause-icon">⏸</div>
              <div className="pause-text">游戏已暂停</div>
              <button className="pause-resume-btn" onClick={resumeGame}>
                ▶ 继续游戏
              </button>
            </div>
          </div>
        )}

        {/* 牌堆查看弹窗 */}
        {showDeckModal && (
          <div className="deck-modal-overlay" onClick={() => setShowDeckModal(false)}>
            <div className="deck-modal-content" onClick={(e) => e.stopPropagation()}>
              <div className="deck-modal-header">
                <h3>牌堆内容 (共 {gameState.deck.length} 张)</h3>
                <div className="deck-modal-actions">
                  <button
                    className={`sort-btn ${deckSortBy === 'original' ? 'active' : ''}`}
                    onClick={() => setDeckSortBy('original')}
                  >
                    原始顺序
                  </button>
                  <button
                    className={`sort-btn ${deckSortBy === 'type' ? 'active' : ''}`}
                    onClick={() => setDeckSortBy('type')}
                  >
                    按类型排序
                  </button>
                  <button className="close-btn" onClick={() => setShowDeckModal(false)}>✕</button>
                </div>
              </div>
              <div className="deck-modal-body">
                {gameState.deck.length === 0 ? (
                  <p>牌堆为空</p>
                ) : (
                  <div className="deck-cards-grid">
                    {(() => {
                      // 根据排序方式准备数据（不影响原始牌堆顺序）
                      let displayCards = [...gameState.deck];
                      if (deckSortBy === 'type') {
                        const typeOrder = { 'basic': 0, 'spell': 1, 'equipment': 2 };
                        displayCards.sort((a, b) => {
                          const typeDiff = (typeOrder[a.type as keyof typeof typeOrder] || 0) - (typeOrder[b.type as keyof typeof typeOrder] || 0);
                          if (typeDiff !== 0) return typeDiff;
                          return a.name.localeCompare(b.name);
                        });
                      }
                      return displayCards.map((card, index) => (
                        <div key={`${card.id}-${index}`} className={`deck-card-visual ${card.type}`}>
                          <div className="card-header">
                            <span className="card-suit-small">{card.suit}</span>
                            <span className="card-number">{card.number}</span>
                          </div>
                          <div className="card-body">
                            <span className="card-name-visual">{card.name}</span>
                          </div>
                          <div className="card-footer">
                            <span className="card-type-badge">{card.type}</span>
                          </div>
                        </div>
                      ));
                    })()}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 弃牌堆查看弹窗 */}
        {showDiscardModal && (
          <div className="deck-modal-overlay" onClick={() => setShowDiscardModal(false)}>
            <div className="deck-modal-content" onClick={(e) => e.stopPropagation()}>
              <div className="deck-modal-header">
                <h3>弃牌堆内容 (共 {gameState.discardPile.length} 张)</h3>
                <div className="deck-modal-actions">
                  <button
                    className={`sort-btn ${discardSortBy === 'original' ? 'active' : ''}`}
                    onClick={() => setDiscardSortBy('original')}
                  >
                    原始顺序
                  </button>
                  <button
                    className={`sort-btn ${discardSortBy === 'type' ? 'active' : ''}`}
                    onClick={() => setDiscardSortBy('type')}
                  >
                    按类型排序
                  </button>
                  <button className="close-btn" onClick={() => setShowDiscardModal(false)}>✕</button>
                </div>
              </div>
              <div className="deck-modal-body">
                {gameState.discardPile.length === 0 ? (
                  <p>弃牌堆为空</p>
                ) : (
                  <div className="deck-cards-grid">
                    {(() => {
                      // 根据排序方式准备数据（不影响原始弃牌堆顺序）
                      let displayCards = [...gameState.discardPile];
                      if (discardSortBy === 'type') {
                        const typeOrder = { 'basic': 0, 'spell': 1, 'equipment': 2 };
                        displayCards.sort((a, b) => {
                          const typeDiff = (typeOrder[a.type as keyof typeof typeOrder] || 0) - (typeOrder[b.type as keyof typeof typeOrder] || 0);
                          if (typeDiff !== 0) return typeDiff;
                          return a.name.localeCompare(b.name);
                        });
                      }
                      return displayCards.map((card, index) => (
                        <div key={`${card.id}-${index}`} className={`deck-card-visual ${card.type}`}>
                          <div className="card-header">
                            <span className="card-suit-small">{card.suit}</span>
                            <span className="card-number">{card.number}</span>
                          </div>
                          <div className="card-body">
                            <span className="card-name-visual">{card.name}</span>
                          </div>
                          <div className="card-footer">
                            <span className="card-type-badge">{card.type}</span>
                          </div>
                        </div>
                      ));
                    })()}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 出牌显示区域 */}
        <PlayedCardsArea playedCards={playedCards} />

        {/* 手牌消失动画区域（用于反馈等技能） */}
        <div className="disappearing-cards-area">
          {disappearingCards.map((item) => (
            <div
              key={item.id}
              className="disappearing-card-item"
              style={{
                left: '50%',
                marginLeft: '-60px',
              }}
            >
              <div className="disappearing-card-wrapper">
                <Card
                  card={item.card}
                  isDisabled={true}
                  showDescription={false}
                />
                <div className="disappearing-card-label">
                  <span className="disappearing-card-text">{item.playerName}</span>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="game-main" data-ui="board.main" data-ui-layout="region">
          {/* 对手区域 */}
          <div className="opponents-area" data-ui="board.opponents" data-ui-layout="region">
            {opponentsInSeatOrder.map((player) => {
              // 判断是否是响应阶段被结算的目标玩家（无懈可击响应时高亮锦囊的实际目标）
              const isResponseTarget = gameState.phase === GamePhase.RESPONSE &&
                (gameState.pendingResponse?.request.responseType === ResponseType.NULLIFY
                  ? gameState.pendingResponse?.request.nullifyTargetId === player.id
                  : gameState.pendingResponse?.request.targetPlayerId === player.id);
              // 响应阶段高亮目标玩家，否则高亮当前回合玩家
              const showHighlight = isResponseTarget ||
                (gameState.phase !== GamePhase.RESPONSE && currentPlayer.id === player.id);

              return (
                <PlayerAvatar
                  key={player.id}
                  player={player}
                  stateVersion={renderVersion}
                  isCurrentTurn={showHighlight}
                  isSelected={selectedTargetIds.includes(player.id)}
                  isHuman={false}
                  showIdentity={true}
                  isLord={lordPlayer?.id === player.id}
                  isSelectable={canSelectTarget(player)}
                  isUnselectable={isTargetUnselectable(player)}
                  onClick={() => handlePlayerClick(player.id)}
                  setRef={setPlayerRef(player.id)}
                  responseTimer={sharedResponseTimer}
                  seatNumber={getSeatNumber(player.id)}
                  turnTimer={currentPlayer.id === player.id ? botTurnTimer : null}
                />
              );
            })}
          </div>

          {/* 错误提示面板 - 显示在对手区域下方 */}
          {errorMessage && (
            <div className="error-panel">
              <div className="error-content">
                <span className="error-icon">⚠️</span>
                <span className="error-text">{errorMessage}</span>
              </div>
            </div>
          )}

          {/* 等待状态提示 - 牌桌中间展示（层级较低） */}
          {(() => {
            // 只在特定情况下显示等待提示
            if (!currentPlayer.isAI) return null;

            let waitingMessage = '';
            const aiPlayerName = currentPlayer.character.name;
            const phase = gameState.phase;

            if (phase === GamePhase.PLAY) {
              waitingMessage = `等待 ${aiPlayerName} 出牌...`;
            } else if (phase === GamePhase.DISCARD) {
              waitingMessage = `等待 ${aiPlayerName} 弃牌...`;
            } else if (phase === GamePhase.JUDGMENT) {
              waitingMessage = `等待 ${aiPlayerName} 判定...`;
            } else if (phase === GamePhase.DRAW) {
              waitingMessage = `等待 ${aiPlayerName} 摸牌...`;
            } else if (phase === GamePhase.RESPONSE) {
              // 响应阶段等待其他玩家响应
              const pendingResponse = gameState.pendingResponse;
              if (pendingResponse) {
                const targetPlayer = gameState.players.find(p => p.id === pendingResponse.request.targetPlayerId);
                if (targetPlayer && !targetPlayer.isAI) {
                  // 人类玩家需要响应，不显示等待
                  return null;
                }
                if (targetPlayer) {
                  waitingMessage = `等待 ${targetPlayer.character.name} 响应...`;
                }
              }
            } else if (phase === GamePhase.DYING) {
              const dyingState = gameState.dyingState;
              if (dyingState) {
                const dyingPlayer = gameState.players.find(p => p.id === dyingState.playerId);
                if (dyingPlayer && !dyingPlayer.isAI) {
                  // 人类玩家濒死，不显示等待
                  return null;
                }
                if (dyingPlayer) {
                  waitingMessage = `等待 ${dyingPlayer.character.name} 濒死自救...`;
                }
              }
            } else {
              return null;
            }

            if (!waitingMessage) return null;

            return <WaitingNotice message={waitingMessage} />;
          })()}

          {/* 技能提示面板 - 显示技能效果（如司马懿反馈） */}
          {skillNotice && (
            <div className="skill-notice-panel">
              <div className="skill-notice-content">
                <span className="skill-notice-icon">✨</span>
                <span className="skill-notice-text">{skillNotice.message}</span>
              </div>
            </div>
          )}

          {/* 判定动画面板 - 显示延时锦囊判定 */}
          {judgeAnimation && (
            <div className="judge-animation-panel">
              <div className="judge-animation-content">
                <div className="judge-type">{judgeAnimation.judgeTypeName}</div>
                <div className="judge-card-display" style={{ color: suitColors[judgeAnimation.judgeCard.suit] }}>
                  <span className="judge-card-suit">{suitDisplay[judgeAnimation.judgeCard.suit]}</span>
                  <span className="judge-card-number">{judgeAnimation.judgeCard.number}</span>
                  <span className="judge-card-name">{judgeAnimation.judgeCard.name}</span>
                </div>
                <div className={`judge-result ${judgeAnimation.isEffective ? 'effective' : 'ineffective'}`}>
                  {judgeAnimation.isEffective ? '✓ 判定生效' : '✗ 判定未生效'}
                </div>
                <div className="judge-hint">
                  {judgeAnimation.judgeType === 'supply_shortage' && (
                    judgeAnimation.isEffective ? '跳过摸牌阶段' : '梅花判定，兵粮寸断失效'
                  )}
                  {judgeAnimation.judgeType === 'indulgence' && (
                    judgeAnimation.isEffective ? '跳过出牌阶段' : '红桃判定，乐不思蜀失效'
                  )}
                  {judgeAnimation.judgeType === 'lightning' && (
                    judgeAnimation.isEffective ? '受到3点雷电伤害' : '闪电转移给下家'
                  )}
                  {judgeAnimation.judgeType === 'ba_gua' && (
                    judgeAnimation.isEffective ? '视为打出【闪】' : '判定失败'
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 自己区域 */}
          <div className="self-area" data-ui="board.self" data-ui-layout="region">
            <div className="player-avatar-section">
              <PlayerAvatar
                player={humanPlayer}
                stateVersion={renderVersion}
                isCurrentTurn={currentPlayer.id === humanPlayer.id || (gameState.phase === GamePhase.RESPONSE &&
                  (gameState.pendingResponse?.request.responseType === ResponseType.NULLIFY
                    ? gameState.pendingResponse?.request.nullifyTargetId === humanPlayer.id
                    : gameState.pendingResponse?.request.targetPlayerId === humanPlayer.id))}
                isSelected={selectedTargetIds.includes(humanPlayer.id)}
                isHuman={true}
                showIdentity={true}
                isLord={lordPlayer?.id === humanPlayer.id}
                isSelectable={canSelectTarget(humanPlayer)}
                isUnselectable={isTargetUnselectable(humanPlayer)}
                onClick={() => handlePlayerClick(humanPlayer.id)}
                setRef={setPlayerRef(humanPlayer.id)}
                gamePhase={gameState.phase}
                responseTimer={sharedResponseTimer}
                seatNumber={getSeatNumber(humanPlayer.id)}
              />

              {/* 托管状态：由 AI 接管，点击可取消 */}
              {isTrusteeship && (
                <button
                  className="trusteeship-btn"
                  data-ui="action.cancel-trusteeship"
                  onClick={() => cancelTrusteeship()}
                  title="当前由 AI 托管出牌，点击取消托管"
                >
                  AI 托管中 · 取消
                </button>
              )}

              {/* 技能按钮：贴在武将牌外侧左下角，始终显示，不可用时置灰 */}
              {hasKurou && (
                <button
                  className="action-btn btn-skill player-skill-btn"
                  data-ui="action.kurou"
                  disabled={!canUseKurou}
                  onClick={() => {
                    uiLogger.withTrace('ui.useSkill', { skillId: SkillId.KUROU }, () => {
                      useSkill(SkillId.KUROU);
                      return true;
                    });
                  }}
                  title="发动【苦肉】：失去1点体力，摸两张牌"
                >
                  苦肉
                </button>
              )}

              {/* 离间（貂蝉）：弃置一张牌，令两名男性角色决斗 */}
              {hasLijian && (
                <button
                  className="action-btn btn-skill player-skill-btn"
                  data-ui="action.lijian"
                  disabled={!canUseLijian || lijianMode}
                  onClick={() => {
                    uiLogger.withTrace('ui.useSkill', { skillId: SkillId.LIJIAN }, () => {
                      setLijianMode(true);
                      selectCard(null);
                      clearTarget();
                      return true;
                    });
                  }}
                  title="发动【离间】：弃置一张牌，令两名男性角色决斗"
                >
                  离间
                </button>
              )}
            </div>

            <div className="hand-cards-section">
              {/* 玩家操作区域 - 提示和按钮 */}
              <div className="player-action-area">
                {/* 出牌阶段提示 */}
                {isHumanTurn && gameState.phase === GamePhase.PLAY && selectedCardId && (
                  (() => {
                    const selectedCard = humanPlayer.handCards.find(c => c.id === selectedCardId);
                    if (!selectedCard) return null;

                    // 检查是否需要选择目标
                    if (cardNeedsTarget(selectedCard) && selectedTargetIds.length === 0) {
                      const cardName = selectedCard.name;
                      let hintText = '';

                      if (isSingleTargetCard(selectedCard)) {
                        hintText = `【${cardName}】需要选择一个目标`;
                      } else if (selectedCard.name === SpellCardName.IRON_CHAIN) {
                        hintText = '【铁索连环】可以选择1-2个目标';
                      }

                      if (hintText) {
                        return (
                          <div className="play-hint-panel">
                            <div className="play-hint-text">
                              {hintText}
                            </div>
                          </div>
                        );
                      }
                    }

                    return null;
                  })()
                )}

                {/* 响应阶段提示（无懈可击/反无懈） - 只提示该牌即将对谁生效/失效，三选项：确认 / 取消 / 本轮不打出 */}
                {isHumanNullifyPrompt && humanNullifyCard && pendingNullify && (() => {
                  const request = pendingNullify.request;
                  // 本次响应中已点过「取消」，同一轮同一目标不再重复弹出
                  if (dismissedNullify &&
                    dismissedNullify.pending === pendingNullify &&
                    dismissedNullify.round === request.nullifyRound &&
                    dismissedNullify.count === request.nullifyCount &&
                    dismissedNullify.targetId === request.nullifyTargetId) {
                    return null;
                  }
                  const nullifyTargetName = request.nullifyTargetId
                    ? gameState.players.find(p => p.id === request.nullifyTargetId)?.character.name
                    : undefined;
                  return (
                    <ResponseNotice
                      title={`【${request.cardName}】${nullifyTargetName ? `对 ${nullifyTargetName} ` : ''}即将${isCounterNullify ? '失效' : '生效'}`}
                      hint="是否打出【无懈可击】？"
                      onConfirm={() => respondToAttack(humanNullifyCard.id)}
                      onCancel={() => setDismissedNullify({
                        pending: pendingNullify,
                        round: request.nullifyRound,
                        count: request.nullifyCount,
                        targetId: request.nullifyTargetId,
                      })}
                      onDecline={() => respondToAttack()}
                      confirmText="确认"
                      cancelText="取消"
                      declineText="本轮不打出"
                    />
                  );
                })()}

                {/* 响应阶段提示（南蛮入侵） */}
                {gameState.phase === GamePhase.RESPONSE && gameState.pendingResponse?.request.responseType === ResponseType.ATTACK && !humanPlayer.isDead && (
                  gameState.pendingResponse.request.targetPlayerId === humanPlayer.id ? (
                    <ResponseNotice
                      title={`${gameState.players.find(p => p.id === gameState.pendingResponse?.request.sourcePlayerId)?.character.name} 使用了【南蛮入侵】`}
                      hint={hasSkill(humanPlayer, SkillId.LONGDAN) ? '请打出一张【杀】进行响应（龙胆：可用【闪】当【杀】）' : '请打出一张【杀】进行响应'}
                      onConfirm={() => {
                        const hasLongdan = hasSkill(humanPlayer, SkillId.LONGDAN);
                        const attackCard = humanPlayer.handCards.find(
                          c => c.name === BasicCardName.ATTACK ||
                            c.name === BasicCardName.THUNDER_ATTACK ||
                            c.name === BasicCardName.FIRE_ATTACK_CARD
                        ) || (hasLongdan
                          ? humanPlayer.handCards.find(c => c.name === BasicCardName.DODGE)
                          : undefined);
                        if (attackCard) {
                          respondToAttack(attackCard.id);
                        }
                      }}
                      onCancel={() => respondToAttack()}
                      confirmDisabled={!humanPlayer.handCards.some(
                        c => c.name === BasicCardName.ATTACK ||
                          c.name === BasicCardName.THUNDER_ATTACK ||
                          c.name === BasicCardName.FIRE_ATTACK_CARD ||
                          (hasSkill(humanPlayer, SkillId.LONGDAN) && c.name === BasicCardName.DODGE)
                      )}
                      confirmText="确定"
                      cancelText="取消"
                    />
                  ) : null
                )}

                {/* 响应阶段提示（万箭齐发/普通杀） */}
                {gameState.phase === GamePhase.RESPONSE && gameState.pendingResponse?.request.responseType === ResponseType.DODGE && !humanPlayer.isDead && (
                  gameState.pendingResponse.request.targetPlayerId === humanPlayer.id ? (
                    <ResponseNotice
                      title={`${gameState.players.find(p => p.id === gameState.pendingResponse?.request.sourcePlayerId)?.character.name} 使用了【${gameState.pendingResponse.request.cardName}】`}
                      hint={hasSkill(humanPlayer, SkillId.LONGDAN) ? '请打出一张【闪】进行响应（龙胆：可用【杀】当【闪】）' : '请打出一张【闪】进行响应'}
                      onConfirm={() => {
                        const hasLongdan = hasSkill(humanPlayer, SkillId.LONGDAN);
                        const dodgeCard = humanPlayer.handCards.find(c => c.name === BasicCardName.DODGE) ||
                          (hasLongdan
                            ? humanPlayer.handCards.find(c =>
                              c.name === BasicCardName.ATTACK ||
                              c.name === BasicCardName.THUNDER_ATTACK ||
                              c.name === BasicCardName.FIRE_ATTACK_CARD)
                            : undefined);
                        if (dodgeCard) {
                          respondToAttack(dodgeCard.id);
                        }
                      }}
                      onCancel={() => respondToAttack()}
                      confirmDisabled={!humanPlayer.handCards.some(c =>
                        c.name === BasicCardName.DODGE ||
                        (hasSkill(humanPlayer, SkillId.LONGDAN) &&
                          (c.name === BasicCardName.ATTACK ||
                            c.name === BasicCardName.THUNDER_ATTACK ||
                            c.name === BasicCardName.FIRE_ATTACK_CARD))
                      )}
                      confirmText="确定"
                      cancelText="取消"
                    />
                  ) : null
                )}

                {/* 响应阶段提示（决斗） */}
                {gameState.phase === GamePhase.RESPONSE && gameState.pendingResponse?.request.responseType === ResponseType.DUEL && !humanPlayer.isDead && (
                  (() => {
                    const pendingResponse = gameState.pendingResponse;
                    const isDuel = pendingResponse?.request.responseType === ResponseType.DUEL;
                    const currentTurnId = isDuel && pendingResponse?.duelState
                      ? pendingResponse.duelState.currentTurnId
                      : pendingResponse?.request.targetPlayerId;
                    const isCurrentPlayerTurn = currentTurnId === humanPlayer.id;

                    return isCurrentPlayerTurn ? (
                      <ResponseNotice
                        title="【决斗】请打出一张【杀】"
                        hint={hasSkill(humanPlayer, SkillId.LONGDAN) ? '否则受到1点伤害（龙胆：可用【闪】当【杀】）' : '否则受到1点伤害'}
                        onConfirm={() => {
                          if (selectedResponseCard) {
                            respondToAttack(selectedResponseCard);
                            setSelectedResponseCard(null);
                          }
                        }}
                        onCancel={() => {
                          setSelectedResponseCard(null);
                          respondToAttack();
                        }}
                        confirmDisabled={!selectedResponseCard}
                        confirmText="确定"
                        cancelText="取消"
                      />
                    ) : null;
                  })()
                )}

                {/* 响应阶段提示（火攻） */}
                {gameState.phase === GamePhase.RESPONSE && gameState.pendingResponse?.request.responseType === ResponseType.FIRE_ATTACK && !humanPlayer.isDead && (
                  (() => {
                    const pendingResponse = gameState.pendingResponse;
                    const fireAttackState = pendingResponse?.fireAttackState;
                    const isSource = fireAttackState?.sourceId === humanPlayer.id;
                    const isTarget = fireAttackState?.targetId === humanPlayer.id;
                    const shownCard = fireAttackState?.shownCard;
                    const isWaitingForTarget = fireAttackState?.waitingForTarget;
                    const hasSameSuit = humanPlayer.handCards.some(c => c.suit === shownCard?.suit);

                    // 第一阶段：目标选择展示牌
                    if (isWaitingForTarget && isTarget) {
                      return (
                        <ResponseNotice
                          title="请选择一张手牌"
                          onConfirm={() => {
                            if (selectedResponseCard) {
                              respondToAttack(selectedResponseCard);
                              setSelectedResponseCard(null);
                            }
                          }}
                          onCancel={() => {
                            setSelectedResponseCard(null);
                          }}
                          confirmDisabled={!selectedResponseCard}
                          confirmText="确定"
                          cancelText="取消"
                          showCancel={true}
                        />
                      );
                    }

                    // 第二阶段：火攻使用者选择是否弃牌
                    if (isSource && !isWaitingForTarget) {
                      return (
                        <ResponseNotice
                          title={hasSameSuit 
                            ? `请弃置一张${shownCard?.suit}花色的牌，对目标造成1点火焰伤害`
                            : '没有同花色的手牌，无法造成伤害'
                          }
                          onConfirm={() => {
                            if (selectedResponseCard) {
                              respondToAttack(selectedResponseCard);
                              setSelectedResponseCard(null);
                            }
                          }}
                          onCancel={() => {
                            setSelectedResponseCard(null);
                            respondToAttack();
                          }}
                          confirmDisabled={!selectedResponseCard || !hasSameSuit}
                          confirmText="确定"
                          cancelText="取消"
                        />
                      );
                    }

                    return null;
                  })()
                )}

                {/* 出牌按钮 / 离间确认 */}
                {isHumanTurn && gameState.phase === GamePhase.PLAY && (
                  <div className="action-buttons" data-ui="action.buttons" data-ui-layout="region">
                    {lijianMode ? (
                      <>
                        <div className="lijian-hint" data-ui="lijian.hint">
                          离间：{selectedCardId ? '已选弃置牌' : '请选择要弃置的手牌'}，男性目标 {selectedTargetIds.length}/2
                        </div>
                        <button
                          className="action-btn btn-play"
                          data-ui="action.lijian.confirm"
                          disabled={!selectedCardId || selectedTargetIds.length !== 2}
                          onClick={() => {
                            if (!selectedCardId || selectedTargetIds.length !== 2) return;
                            const success = useLijian(selectedCardId, selectedTargetIds);
                            if (success) {
                              setLijianMode(false);
                              selectCard(null);
                              clearTarget();
                            }
                          }}
                        >
                          确定离间
                        </button>
                        <button
                          className="action-btn btn-end"
                          data-ui="action.lijian.cancel"
                          onClick={() => {
                            setLijianMode(false);
                            selectCard(null);
                            clearTarget();
                          }}
                        >
                          取消
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          className="action-btn btn-play"
                          data-ui="action.play"
                          onClick={handlePlayCard}
                          disabled={!canPlaySelectedCard()}
                          title={!selectedCardId ? '请选择一张牌' :
                                 (cardNeedsTarget(humanPlayer.handCards.find(c => c.id === selectedCardId)!) && selectedTargetIds.length === 0)
                                   ? '请选择目标'
                                   : '出牌'}
                        >
                          出牌
                        </button>
                        {/* 技能转换出牌（武圣/龙胆当杀、国色当乐不思蜀） */}
                        {getTransformableAsCardName() && (
                          <button
                            className="action-btn btn-play"
                            data-ui="action.transform"
                            onClick={handleTransformPlay}
                            title={`发动技能，将选中牌当作【${getTransformableAsCardName()}】使用`}
                          >
                            当作【{getTransformableAsCardName()}】
                          </button>
                        )}
                        <button
                          className="action-btn btn-end"
                          data-ui="action.end-turn"
                          onClick={() => {
                            uiLogger.withTrace('ui.endTurn', {
                              round: gameState.round,
                              phase: gameState.phase,
                            }, () => {
                              endTurn();
                              return true;
                            });
                          }}
                        >
                          结束回合
                        </button>
                      </>
                    )}
                  </div>
                )}

                {/* 计时器 - 移到底部 */}
                {isTimerRunning && !isPaused && (
                  <div className="timer-container">
                    <div className="timer-bar-wrapper">
                      <div className="timer-bar" style={{ width: `${(timeLeft / maxTime) * 100}%` }} />
                    </div>
                    <span className="timer-text">{timeLeft}s</span>
                  </div>
                )}

                {/* 弃牌阶段提示 */}
                {discardInfo && discardInfo.cardsToDiscard > 0 && (
                  <div className="discard-panel">
                    <div className="discard-info">
                      需弃置 {discardInfo.cardsToDiscard} 张牌
                    </div>
                    <div className="discard-buttons">
                      <button
                        className="action-btn btn-confirm"
                        data-ui="action.discard-confirm"
                        onClick={() => {
                          if (selectedDiscardCards.length !== discardInfo.cardsToDiscard) {
                            uiLogger.event('ui.action.rejected', {
                              action: 'discard',
                              reason: 'discard_count_mismatch',
                              selected: selectedDiscardCards.length,
                              required: discardInfo.cardsToDiscard,
                            }, 'warn', { uiId: 'action.discard-confirm' });
                            return;
                          }
                          uiLogger.withTrace('ui.discard', {
                            cardIds: selectedDiscardCards,
                          }, () => {
                            // 确认弃牌
                            selectedDiscardCards.forEach(cardId => {
                              discardCard(cardId);
                            });
                            setSelectedDiscardCards([]);
                            return true;
                          });
                        }}
                        disabled={selectedDiscardCards.length !== discardInfo.cardsToDiscard}
                      >
                        确定
                      </button>
                      <button
                        className="action-btn btn-cancel"
                        data-ui="action.discard-cancel"
                        onClick={() => {
                          // 取消选择
                          setSelectedDiscardCards([]);
                        }}
                      >
                        取消
                      </button>
                    </div>
                  </div>
                )}

                {/* 濒死阶段提示 - 体力降至0时需要使用桃或酒自救 */}
                {gameState.phase === GamePhase.DYING && gameState.dyingState && (
                  <div className="dying-simple-panel">
                    {gameState.dyingState.playerId === humanPlayer.id ? (
                      // 当前玩家濒死，需要自救
                      <>
                        <div className="dying-simple-text">
                          已进入濒死状态，需要一个【桃】或【酒】来自救
                        </div>
                        <div className="dying-simple-buttons">
                          <button
                            className="dying-btn dying-btn-confirm"
                            onClick={() => {
                              if (selectedDyingCard) {
                                const card = humanPlayer.handCards.find(c => c.id === selectedDyingCard);
                                if (card) {
                                  if (card.name === BasicCardName.PEACH) {
                                    handleDyingResponse('peach');
                                  } else if (card.name === BasicCardName.WINE) {
                                    handleDyingResponse('wine');
                                  }
                                  setSelectedDyingCard(null);
                                }
                              }
                            }}
                            disabled={!selectedDyingCard}
                          >
                            确定
                          </button>
                          <button
                            className="dying-btn dying-btn-cancel"
                            onClick={() => {
                              // 放弃自救，角色死亡
                              giveUpDying();
                              setSelectedDyingCard(null);
                              selectCard(null);
                            }}
                          >
                            取消
                          </button>
                        </div>
                      </>
                    ) : (
                      // 等待其他玩家濒死自救
                      <div className="dying-simple-text">
                        等待 {gameState.players.find(p => p.id === gameState.dyingState?.playerId)?.character.name} 进行濒死自救...
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 手牌区域 - 使用自适应堆叠算法 */}
              <HandCards
                cards={humanPlayer.handCards}
                stateVersion={renderVersion}
                gamePhase={gameState.phase}
                isHumanTurn={isHumanTurn}
                humanPlayer={humanPlayer}
                selectedCardId={selectedCardId}
                selectedDiscardCards={selectedDiscardCards}
                selectedResponseCard={selectedResponseCard}
                selectedDyingCard={selectedDyingCard}
                discardInfo={discardInfo}
                pendingResponse={gameState.pendingResponse}
                isCardPlayable={isCardPlayable}
                onCardClick={handleCardClick}
              />
            </div>
          </div>
        </div>

        {/* 游戏日志 */}
        <div className="game-log" data-ui="board.log" data-ui-layout="region">
          <div className="log-title">游戏记录</div>
          <div className="log-content">
            {logs.map((log, index) => (
              <div key={index} className="log-entry">{log}</div>
            ))}
          </div>
        </div>

        {/* 游戏结束 */}
        {gameState.phase === GamePhase.GAME_OVER && gameState.winner && (
          <div className="game-over">
            <div className="game-over-title">游戏结束</div>
            <div className="game-over-winner">{getWinnerText(gameState.winner)}</div>
            <div className="game-over-menu">
              <button
                className="game-over-btn game-over-btn-primary"
                onClick={() => endGame()}
              >
                回到主界面
              </button>
              <button
                className="game-over-btn game-over-btn-secondary"
                onClick={() => {
                  endGame();
                  setShowDebugSetup(true);
                }}
              >
                调试模式重新开始
              </button>
            </div>
          </div>
        )}

        {/* 卡牌使用动画 */}
        {cardAnimation && linePositions.length > 0 && (
          <div className="card-animation-container">
            <svg className="card-animation-svg" style={{ width: '100%', height: '100%' }}>
              <defs>
                <filter id="glow">
                  <feGaussianBlur stdDeviation="2" result="coloredBlur" />
                  <feMerge>
                    <feMergeNode in="coloredBlur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
                {/* 每条线一个渐变：起点（使用者）较浅，终点（目标）颜色逐渐加深 */}
                {linePositions.map((pos, index) => (
                  <linearGradient
                    key={`card-animation-gradient-${index}`}
                    id={`card-animation-gradient-${index}`}
                    gradientUnits="userSpaceOnUse"
                    x1={pos.start.x}
                    y1={pos.start.y}
                    x2={pos.end.x}
                    y2={pos.end.y}
                  >
                    <stop offset="0%" stopColor="#ffe98a" stopOpacity={0.75} />
                    <stop offset="55%" stopColor="#ffd700" stopOpacity={0.9} />
                    <stop offset="100%" stopColor="#8a5a00" stopOpacity={1} />
                  </linearGradient>
                ))}
              </defs>

              {/* 多条细黄色线条 - 从使用者武将牌外指向目标武将牌（支持多目标） */}
              {linePositions.map((pos, index) => (
                <line
                  key={index}
                  x1={pos.start.x}
                  y1={pos.start.y}
                  x2={pos.end.x}
                  y2={pos.end.y}
                  stroke={`url(#card-animation-gradient-${index})`}
                  strokeWidth={2}
                  strokeLinecap="round"
                  className="card-animation-line"
                />
              ))}
            </svg>

            {/* 卡牌名称标签 - 显示在第一条线的中间位置 */}
            {linePositions.length > 0 && (
              <div
                className="card-animation-label"
                style={{
                  position: 'absolute',
                  left: `${(linePositions[0].start.x + linePositions[0].end.x) / 2}px`,
                  top: `${(linePositions[0].start.y + linePositions[0].end.y) / 2 - 20}px`,
                  transform: 'translateX(-50%)',
                }}
              >
                {(() => {
                  const sourceName = gameState.players.find(p => p.id === cardAnimation.sourcePlayerId)?.character.name ?? '';
                  const targetNames = cardAnimation.targetPlayerIds
                    .map(id => gameState.players.find(p => p.id === id)?.character.name)
                    .filter(Boolean)
                    .join('、');
                  return `【${cardAnimation.cardName}】${sourceName} → ${targetNames}`;
                })()}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
