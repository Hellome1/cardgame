import {
  GameState, Player, Identity, GamePhase, Gender,
  ActionRequest, GameAction, Card, CardType, CardSuit, CardColor, BasicCardName, SpellCardName, ResponseType,
  DuelState, PendingResponse
} from '../types/game';
import { CardManager, setDeckLogCallback, logDeckState } from './CardManager';
import { CardDealer } from './CardDealer';
import { CharacterManager } from './CharacterManager';
import { AIPlayer } from './AIPlayer';
import { DistanceCalculator } from './DistanceCalculator';
import { EquipmentManager } from './EquipmentManager';
import { JudgmentManager, JudgmentType, JudgmentResult } from './JudgmentManager';
import { DebugConfig } from '../components/DebugSetup/DebugSetup';
import { SkillId, hasSkill } from './Skills';
import { ReplayLogger, serializeCard } from './ReplayLogger';
import { GAME_CONFIG } from './GameConfig';

// 判断是否为杀（普通杀/雷杀/火杀）
function isAttackCardName(name: string): boolean {
  return name === BasicCardName.ATTACK ||
    name === BasicCardName.THUNDER_ATTACK ||
    name === BasicCardName.FIRE_ATTACK_CARD;
}

export class GameEngine {
  private state: GameState;
  private cardManager: CardManager;
  private characterManager: CharacterManager;
  private actionListeners: ((action: ActionRequest) => void)[] = [];
  private aiPlayer: AIPlayer;
  // 托管接管时的 AI 出牌时间上限（毫秒）与截止时间戳
  private aiPlayBudgetMs: number | null = null;
  private aiPlayDeadline: number | null = null;
  // AI 出牌循环是否正在执行（防止暂停恢复/重复调用时并行启动多个循环）
  private aiPlayInFlight = false;
  private static instanceCount = 0;
  private static cardIdCounter = 0;
  private isPaused: boolean = false; // 游戏暂停状态
  private gameStartedFlag: boolean = false; // 游戏是否已开始
  private replay = new ReplayLogger();            // 结构化对局重放日志
  private attacksThisTurn = 0;                    // 本回合使用/打出的杀数量（克己用）
  private lijianUsedThisTurn = false;             // 本回合是否已发动离间
  private damageDepth = 0;                        // 伤害递归深度（防止技能连锁无限递归）
  private pendingTurnEndResume = false;           // 崩坏回合末濒死结算后需恢复回合流程

  constructor(
    // @ts-ignore - 保留以备后续使用
    playerCount: number = 4
  ) {
    GameEngine.instanceCount++;
    console.log(`创建 GameEngine 实例... (第 ${GameEngine.instanceCount} 次)`);
    this.cardManager = CardManager.getInstance();
    this.characterManager = CharacterManager.getInstance();
    // 初始化空游戏状态，不创建牌堆和玩家
    this.state = this.createEmptyGameState();
    this.aiPlayer = new AIPlayer(this);

    // 设置牌堆日志回调
    this.setupDeckLogCallback();

    // 为回放日志绑定上下文（每条事件自动附加当前回合数与阶段）
    this.replay.bindContext(() => ({ round: this.state.round, phase: this.state.phase }));
  }

  // 设置牌堆日志回调
  private setupDeckLogCallback(): void {
    setDeckLogCallback((reason: string, cards: Card[], changedCards?: Card[]) => {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('deck-state-update', {
          detail: {
            reason,
            cards,
            changedCards
          }
        }));
      }
    });
  }

  // 记录牌堆状态到日志文件
  private saveDeckState(reason: string, changedCards?: Card[]): void {
    if (typeof window !== 'undefined') {
      const deck = this.state?.deck;
      const cards = Array.isArray(deck) ? deck : [];
      window.dispatchEvent(new CustomEvent('deck-state-update', {
        detail: {
          reason,
          cards,
          changedCards
        }
      }));
    }
  }

  // 记录弃牌堆状态到日志文件
  private saveDiscardPileState(reason: string, changedCards?: Card[]): void {
    if (typeof window !== 'undefined') {
      const discardPile = this.state?.discardPile;
      const cards = Array.isArray(discardPile) ? discardPile : [];
      window.dispatchEvent(new CustomEvent('discard-pile-state-update', {
        detail: {
          reason,
          cards,
          changedCards
        }
      }));
    }
  }

  // 创建空游戏状态（游戏开始前）
  private createEmptyGameState(): GameState {
    return {
      players: [],
      currentPlayerIndex: 0,
      phase: GamePhase.GAME_START,
      deck: [],
      discardPile: [],
      round: 1,
    };
  }

  // 设置暂停状态
  setPaused(paused: boolean): void {
    if (this.isPaused === paused) {
      return; // 状态没有变化，不记录日志
    }
    this.isPaused = paused;
    console.log(`GameEngine: 游戏${paused ? '暂停' : '恢复'}`);

    // 如果恢复游戏，继续执行回合处理
    if (!paused) {
      // 检查游戏是否已经结束
      if (this.state.phase === GamePhase.GAME_OVER) {
        console.log('GameEngine: 游戏已结束，不继续执行回合流程');
        return;
      }
      console.log('GameEngine: 继续执行回合流程');
      // 使用 setTimeout 确保状态更新后再执行，避免阻塞
      setTimeout(() => {
        this.processTurn();
      }, 0);
    }
  }

  // 获取暂停状态
  isGamePaused(): boolean {
    return this.isPaused;
  }

  // 生成全局唯一的卡牌ID
  static generateUniqueCardId(): string {
    return `card_${Date.now()}_${++GameEngine.cardIdCounter}`;
  }

  private initializeGame(playerCount: number): GameState {
    // 创建牌堆
    const deck = this.cardManager.createStandardDeck();

    // 创建临时状态以便记录初始牌堆（发牌前）
    const tempState: GameState = {
      players: [],
      currentPlayerIndex: 0,
      phase: GamePhase.GAME_START,
      deck: [...deck],
      discardPile: [],
      round: 1,
    };
    this.state = tempState;

    // 记录初始牌堆状态（发牌前）
    this.saveDeckState('游戏初始化-发牌前');

    // 分配身份
    const identities = this.assignIdentities(playerCount);

    // 随机选择武将
    const characters = this.characterManager.getRandomCharacters(playerCount);
    console.log(`获取到 ${characters.length} 个武将角色`);

    // 记录发牌前抽出的所有牌
    const allDealtCards: Card[] = [];

    // 创建玩家
    const players: Player[] = characters.map((char, index) => {
      const isAI = index !== 0; // 第一个玩家是人类，其他是AI
      // 从deck开头抽取4张牌，并直接修改deck
      const cards = deck.splice(0, 4);
      // 记录发出的牌
      allDealtCards.push(...cards);

      // 更新this.state.deck以反映当前牌堆状态（用于日志记录）
      this.state.deck = [...deck];

      // 记录给该玩家发的牌到牌堆日志
      this.saveDeckState(`发给${char.name}4张牌`, cards);

      return {
        id: `player_${index}`,
        character: { ...char, hp: char.maxHp },
        identity: identities[index],
        handCards: cards,
        equipment: {},
        delayedSpells: {},
        isDead: false,
        isAI,
        isChained: false,
      };
    });

    // 找到主公的索引，确保游戏从主公开始
    console.log(`players数组长度: ${players.length}`);
    const lordIndex = players.findIndex(p => p.identity === Identity.LORD);
    const startingPlayerIndex = lordIndex >= 0 ? lordIndex : 0;
    console.log(`lordIndex: ${lordIndex}, startingPlayerIndex: ${startingPlayerIndex}`);
    if (players.length === 0 || startingPlayerIndex >= players.length) {
      console.error('错误：玩家数组为空或索引超出范围');
      throw new Error('玩家数组为空或索引超出范围');
    }
    console.log(`游戏初始化: 主公是 ${players[startingPlayerIndex].character.name}, 从主公开始游戏`);

    // 打印每个玩家的初始手牌
    console.log('\n========== 玩家初始手牌 ==========');
    players.forEach(player => {
      const handCardsStr = player.handCards.map(c => `${c.name}[${c.suit}${c.number}]`).join(', ');
      console.log(`${player.character.name} (${player.identity}): ${handCardsStr}`);
    });
    console.log('==================================\n');

    // 发牌后剩余的牌堆
    const remainingDeck = [...deck];

    const initialState: GameState = {
      players,
      currentPlayerIndex: startingPlayerIndex,
      phase: GamePhase.GAME_START,
      deck: remainingDeck,
      discardPile: [],
      round: 1,
    };

    // 设置状态以便saveDeckState可以访问
    this.state = initialState;

    // 记录发牌后的牌堆状态（变化的牌是发给玩家的所有牌）
    this.saveDeckState('游戏初始化-发牌后', allDealtCards);

    // 记录对局开始的完整初始状态（用于精确复现对局）
    this.replay.reset();
    this.replay.log('game_start', {
      mode: 'random',
      players: players.map((p, i) => ({
        seat: i,
        id: p.id,
        character: p.character.name,
        characterId: p.character.id,
        skills: p.character.skills.map(s => s.id),
        identity: p.identity,
        isAI: p.isAI,
        maxHp: p.character.maxHp,
        handCards: p.handCards.map(serializeCard),
      })),
      startingPlayerIndex,
      fullDeckOrder: [...allDealtCards, ...remainingDeck].map(serializeCard),
      deckCount: remainingDeck.length,
    });

    return initialState;
  }

  private assignIdentities(count: number): Identity[] {
    // 每场游戏必须有且只有一名主公
    const identities: Identity[] = [Identity.LORD];

    // 根据人数分配其他身份（总数必须与玩家人数一致，否则主公可能被挤掉）
    if (count === 2) {
      identities.push(Identity.REBEL);
    } else if (count === 3) {
      identities.push(Identity.LOYALIST, Identity.REBEL);
    } else if (count === 5) {
      identities.push(Identity.LOYALIST, Identity.REBEL, Identity.REBEL, Identity.TRAITOR);
    } else if (count >= 6) {
      // 6人及以上：1 主公 + 1 忠臣 + 1 内奸 + 其余反贼
      identities.push(Identity.LOYALIST, Identity.TRAITOR);
      for (let i = 0; i < count - 3; i++) {
        identities.push(Identity.REBEL);
      }
    } else {
      // 默认4人配置
      identities.push(Identity.LOYALIST, Identity.REBEL, Identity.TRAITOR);
    }

    // 打乱身份（主公的位置也随机）
    return identities.sort(() => Math.random() - 0.5);
  }

  // 获取游戏状态
  getState(): GameState {
    return { ...this.state };
  }

  // 获取当前玩家
  getCurrentPlayer(): Player {
    return this.state.players[this.state.currentPlayerIndex];
  }

  // 开启/关闭托管：交由 AI 接管该玩家的操作
  // playBudgetMs：本次 AI 出牌的时间上限（超时后直接进入弃牌阶段）
  setTrusteeship(playerId: string, enabled: boolean, playBudgetMs?: number): void {
    const player = this.state.players.find(p => p.id === playerId);
    if (!player || player.isDead) return;
    player.isAI = enabled;
    if (!enabled) {
      this.aiPlayBudgetMs = null;
      this.aiPlayDeadline = null;
      return;
    }
    this.aiPlayBudgetMs = playBudgetMs && playBudgetMs > 0 ? playBudgetMs : null;
    this.aiPlayDeadline = null;
    // 开启托管时，若正处于该玩家的操作阶段，立即由 AI 接管
    if (this.state.phase !== GamePhase.GAME_OVER &&
        this.getCurrentPlayer().id === playerId) {
      this.processTurn();
    }
  }

  // 开始计算 AI 出牌时间（在 AI 真正开始出牌前调用）
  startAIPlayBudget(): void {
    this.aiPlayDeadline = this.aiPlayBudgetMs !== null ? Date.now() + this.aiPlayBudgetMs : null;
  }

  // AI 出牌时间是否已用完（托管接管时使用）
  isAIPlayTimeUp(): boolean {
    return this.aiPlayDeadline !== null && Date.now() >= this.aiPlayDeadline;
  }

  // 获取从当前玩家开始的玩家顺序（用于五谷丰登等牌）
  private getPlayerOrderFromCurrent(): Player[] {
    const players = this.state.players;
    const currentIndex = this.state.currentPlayerIndex;
    const orderedPlayers: Player[] = [];

    // 从当前玩家开始，按顺序添加所有存活玩家
    for (let i = 0; i < players.length; i++) {
      const index = (currentIndex + i) % players.length;
      orderedPlayers.push(players[index]);
    }

    return orderedPlayers;
  }

  // 检查游戏是否已开始
  checkGameStarted(): boolean {
    return this.gameStartedFlag;
  }

  // 开始游戏
  startGame(playerCount: number = 4): void {
    console.log(`GameEngine.startGame 被调用，playerCount: ${playerCount}`);
    // 如果游戏尚未开始，先初始化
    if (!this.gameStartedFlag) {
      console.log(`游戏尚未开始，开始初始化，playerCount: ${playerCount}`);
      this.state = this.initializeGame(playerCount);
      this.gameStartedFlag = true;
    }
    this.state.phase = GamePhase.TURN_START;
    this.processTurn();
  }

  // 使用调试配置开始游戏
  startDebugGame(config: DebugConfig): void {
    console.log('GameEngine.startDebugGame 被调用', config);
    if (!this.gameStartedFlag) {
      console.log('使用调试配置初始化游戏');
      this.state = this.initializeGameWithConfig(config);
      this.gameStartedFlag = true;
    }
    this.state.phase = GamePhase.TURN_START;
    this.processTurn();
  }

  // 使用调试配置初始化游戏
  private initializeGameWithConfig(config: DebugConfig): GameState {
    console.log('使用调试配置初始化游戏');

    // 创建牌堆
    const deck = this.cardManager.createStandardDeck();

    // 创建发牌系统
    const cardDealer = new CardDealer(deck);

    // 根据配置创建玩家（先不发放手牌）
    const players: Player[] = config.players.map((playerConfig, index) => {
      const character = this.characterManager.getCharacter(playerConfig.characterId);
      if (!character) {
        throw new Error(`武将 ${playerConfig.characterId} 不存在`);
      }

      const isAI = index !== 0;

      return {
        id: `player_${index}`,
        character: { ...character, hp: character.maxHp },
        identity: playerConfig.identity,
        handCards: [],
        equipment: {},
        delayedSpells: {},
        isDead: false,
        isAI,
        isChained: false,
      };
    });

    // 使用发牌系统发放初始手牌（统一使用CardDealer，避免直接操作deck）
    players.forEach((player, index) => {
      const playerConfig = config.players[index];
      const cardNames = playerConfig.initialHandCardNames || [];

      // 统一使用CardDealer处理所有发牌逻辑
      const dealtCards = cardDealer.dealInitialHandCardsByName(player, cardNames);

      // 记录发牌后的牌堆状态
      logDeckState(`${player.character.name}手牌发放完成`, deck, dealtCards);
    });

    // 记录所有玩家发牌完成后的最终牌堆状态
    logDeckState('所有玩家初始手牌发放完成-最终牌堆', deck);

    // 每场游戏必须有主公：调试配置未指定主公时，默认第一个玩家为主公
    if (!players.some(p => p.identity === Identity.LORD)) {
      console.warn('调试配置中没有主公，自动将第一个玩家设为主公');
      players[0].identity = Identity.LORD;
    }

    // 找到主公的索引
    const lordIndex = players.findIndex(p => p.identity === Identity.LORD);
    const startingPlayerIndex = lordIndex >= 0 ? lordIndex : 0;

    // 构建游戏状态（deck 已经被发牌系统修改）
    const gameState: GameState = {
      players,
      deck,
      discardPile: [],
      currentPlayerIndex: startingPlayerIndex,
      phase: GamePhase.GAME_START,
      round: 1,
    };

    // 打印调试信息
    console.log('\n========== 调试模式 - 游戏初始化完成 ==========');
    console.log(`玩家数量: ${players.length}`);
    players.forEach(player => {
      const handCardsStr = player.handCards.map(c => `${c.name}[${c.suit}${c.number}]`).join(', ');
      console.log(`${player.character.name} (${player.identity}): ${handCardsStr}`);
    });
    console.log(`牌堆剩余: ${deck.length} 张牌`);
    console.log('==============================================\n');

    // 记录对局开始的完整初始状态（用于精确复现对局）
    this.replay.reset();
    this.replay.log('game_start', {
      mode: 'debug',
      players: players.map((p, i) => ({
        seat: i,
        id: p.id,
        character: p.character.name,
        characterId: p.character.id,
        skills: p.character.skills.map(s => s.id),
        identity: p.identity,
        isAI: p.isAI,
        maxHp: p.character.maxHp,
        handCards: p.handCards.map(serializeCard),
      })),
      startingPlayerIndex,
      deckOrder: deck.map(serializeCard),
      deckCount: deck.length,
    });

    return gameState;
  }

  // 处理回合
  private processTurn(): void {
    // 检查游戏是否暂停
    if (this.isPaused) {
      console.log('游戏已暂停，暂停回合处理');
      // 延迟检查，等待恢复
      setTimeout(() => {
        if (!this.isPaused) {
          this.processTurn();
        }
      }, 500);
      return;
    }

    const currentPlayer = this.getCurrentPlayer();

    if (currentPlayer.isDead) {
      this.nextTurn();
      return;
    }

    console.log(`processTurn: ${currentPlayer.character.name}, 阶段: ${this.state.phase}`);

    // 检查游戏是否已经结束
    if (this.state.phase === GamePhase.GAME_OVER) {
      console.log('游戏已结束，停止游戏流程');
      return;
    }

    switch (this.state.phase) {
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
          if (this.aiPlayInFlight) {
            console.log(`AI ${currentPlayer.character.name} 的出牌循环已在进行，忽略重复启动`);
            break;
          }
          this.aiPlayInFlight = true;
          this.handleAIPlay(currentPlayer).then(() => {
            this.aiPlayInFlight = false;
            // AI执行完后，根据当前阶段决定下一步
            if (this.state.phase === GamePhase.GAME_OVER) {
              // 游戏已结束，停止游戏流程
              console.log('AI出牌后游戏结束，停止游戏流程');
              return;
            } else if (this.state.phase === GamePhase.PLAY) {
              if (this.getCurrentPlayer().id === currentPlayer.id) {
                // 正常结束出牌阶段，进入弃牌阶段
                this.state.phase = GamePhase.DISCARD;
              }
              // 注意：若回合已切换到其他玩家，这里不再改写阶段，直接继续新回合流程
              this.processTurn();
            } else if (this.state.phase === GamePhase.RESPONSE) {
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
        console.log(`响应阶段: 等待 ${this.state.pendingResponse?.request.targetPlayerId} 响应`);
        // 检查是否是AI目标，如果是则自动响应
        if (this.state.pendingResponse) {
          const pendingResponse = this.state.pendingResponse;
          const targetPlayer = this.state.players.find(p => p.id === pendingResponse.request.targetPlayerId);

          if (targetPlayer?.isAI) {
            // 根据响应类型选择不同的AI处理方法
            if (pendingResponse.duelState) {
              // 决斗响应
              this.processDuelResponse(targetPlayer);
            } else if (pendingResponse.request.responseType === ResponseType.NULLIFY) {
              // 无懈可击响应已在 processAINullificationResponse 中处理
              // 这里不需要额外处理
            } else {
              // 普通响应（闪、杀等）
              this.processAIResponse(targetPlayer);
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
    console.log(`回合开始: ${this.getCurrentPlayer().character.name}`);
    this.attacksThisTurn = 0; // 重置本回合杀计数（克己/杀次数限制）
    this.lijianUsedThisTurn = false; // 重置离间次数（每回合限一次）
    this.state.phase = GamePhase.JUDGMENT;
    this.processTurn();
  }

  // 判定阶段
  private handleJudgment(): void {
    const player = this.getCurrentPlayer();
    const delayedSpells = player.delayedSpells;

    // 检查是否有延时锦囊牌需要判定
    const hasDelayedSpell = delayedSpells.lightning || delayedSpells.supplyShortage || delayedSpells.indulgence;

    if (!hasDelayedSpell) {
      // 没有延时锦囊牌，直接进入摸牌阶段
      this.state.phase = GamePhase.DRAW;
      this.processTurn();
      return;
    }

    // 有延时锦囊牌，进入判定流程
    // 按照顺序处理：闪电 -> 兵粮寸断 -> 乐不思蜀
    this.processDelayedSpells(player);
  }

  // 处理延时锦囊牌判定（带无懈可击时机）
  private processDelayedSpells(player: Player): void {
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
    this.state.phase = GamePhase.DRAW;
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
    this.state.pendingResponse = {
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
    this.state.phase = GamePhase.RESPONSE;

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
            this.state.phase = GamePhase.PLAY;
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
    const otherPlayers = this.state.players.filter(p =>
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
    setTimeout(() => {
      const currentPending = this.state.pendingResponse;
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
          this.respondToNullification(player.id, nullificationCard.id);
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
    this.state.discardPile.push(card);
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
    this.state.discardPile.push(card);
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
      this.state.discardPile.push(card);
      player.delayedSpells.lightning = undefined;
      // 造成3点雷电伤害
      this.dealDamage(player.id, player.id, 3);
    } else {
      console.log(`【闪电】未生效，移动到下家`);
      // 将闪电移动到下家
      player.delayedSpells.lightning = undefined;
      const nextPlayerIndex = (this.state.currentPlayerIndex + 1) % this.state.players.length;
      const nextPlayer = this.state.players[nextPlayerIndex];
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
  private performJudgment(player: Player, judgeType: JudgmentType): JudgmentResult | null {
    // 从牌堆顶摸一张判定牌
    const drawResult = this.cardManager.draw(this.state.deck, 1);
    if (drawResult.cards.length === 0) {
      console.log('牌堆已空，无法判定');
      return null;
    }

    const judgeCard = drawResult.cards[0];
    this.state.deck = drawResult.remaining;

    // 使用 JudgmentManager 执行判定逻辑
    const judgmentResult = JudgmentManager.executeJudgment({
      player,
      judgeType,
      judgeCard,
    });

    console.log(judgmentResult.message);

    // 通知前端显示判定动画
    this.actionListeners.forEach(listener => listener({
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
    this.state.discardPile.push(judgeCard);

    return judgmentResult;
  }

  // 摸牌阶段
  private handleDraw(): void {
    const player = this.getCurrentPlayer();

    // 突袭（张辽）：摸牌阶段可以改为获得两名其他玩家各一张手牌（自动选择手牌最多的玩家）
    if (this.executeTuxiIfApplicable(player)) {
      this.state.phase = GamePhase.PLAY;
      this.processTurn();
      return;
    }

    // 英姿（周瑜）：摸牌阶段多摸一张
    const baseDrawCount = 2 + (hasSkill(player, SkillId.YINGZI) ? 1 : 0);
    if (hasSkill(player, SkillId.YINGZI)) {
      const logMessage = `${player.character.name} 发动【英姿】，摸牌阶段多摸一张牌`;
      console.log(logMessage);
      this.actionListeners.forEach(listener => listener({
        action: GameAction.USE_SKILL,
        playerId: player.id,
        skillId: SkillId.YINGZI,
        logMessage,
      }));
      this.replay.log('skill', { playerId: player.id, skillId: SkillId.YINGZI, effect: 'draw+1' });
    }

    // 检查牌堆是否足够，不够则从弃牌堆重新洗牌
    if (this.state.deck.length < baseDrawCount) {
      this.reshuffleDiscardPile();
    }

    const drawCount = Math.min(baseDrawCount, this.state.deck.length);
    const drawResult = this.cardManager.draw(this.state.deck, drawCount);

    player.handCards.push(...drawResult.cards);
    this.state.deck = drawResult.remaining;

    // 打印摸到的牌的具体信息
    const cardNames = drawResult.cards.map(c => `【${c.name}】`).join('、');
    console.log(`${player.character.name} 摸了 ${drawResult.cards.length} 张牌: ${cardNames}，当前手牌: ${player.handCards.length}`);

    // 记录牌堆变化（摸牌是减少牌堆，变化的牌是摸到的牌）
    // 确保 changedCards 是纯数组
    const changedCards = drawResult.cards ? [...drawResult.cards] : [];
    this.saveDeckState(`${player.character.name}摸牌`, changedCards);

    // 记录回放事件
    this.replay.log('draw', {
      playerId: player.id,
      cards: drawResult.cards.map(serializeCard),
      count: drawResult.cards.length,
    });

    this.state.phase = GamePhase.PLAY;
    // 继续执行下一阶段
    this.processTurn();
  }

  // 突袭（张辽）：摸牌阶段改为获得其他玩家手牌，不足两张的部分正常摸牌
  private executeTuxiIfApplicable(player: Player): boolean {
    if (!hasSkill(player, SkillId.TUXI)) return false;

    // 选择手牌最多的其他存活玩家（自动简化策略，对人类与AI一致）
    const candidates = this.state.players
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
      const newCard = { ...stolenCard, id: GameEngine.generateUniqueCardId() };
      player.handCards.push(newCard);
      stolenDetails.push(`${victim.character.name}的【${stolenCard.suit}${stolenCard.number} ${stolenCard.name}】`);
      this.replay.log('skill', {
        playerId: player.id,
        skillId: SkillId.TUXI,
        fromPlayerId: victim.id,
        card: serializeCard(stolenCard),
      });
    }

    const logMessage = `${player.character.name} 发动【突袭】，获得了${stolenDetails.join('、')}`;
    this.actionListeners.forEach(listener => listener({
      action: GameAction.USE_SKILL,
      playerId: player.id,
      skillId: SkillId.TUXI,
      logMessage,
    }));

    // 不足两张的部分正常摸牌补足
    const remainingDraw = 2 - stealCount;
    if (remainingDraw > 0) {
      if (this.state.deck.length < remainingDraw) {
        this.reshuffleDiscardPile();
      }
      const drawResult = this.cardManager.draw(this.state.deck, Math.min(remainingDraw, this.state.deck.length));
      player.handCards.push(...drawResult.cards);
      this.state.deck = drawResult.remaining;
      this.saveDeckState(`${player.character.name}突袭补摸牌`, [...drawResult.cards]);
      this.replay.log('draw', {
        playerId: player.id,
        cards: drawResult.cards.map(serializeCard),
        count: drawResult.cards.length,
      });
    }

    return true;
  }

  // 从弃牌堆重新洗牌到牌堆
  private reshuffleDiscardPile(): void {
    const discardCount = this.state.discardPile.length;
    if (discardCount === 0) {
      console.log('牌堆和弃牌堆都为空，无法摸牌');
      return;
    }

    console.log(`牌堆不足，从弃牌堆重新洗牌 (${discardCount} 张)`);

    // 将弃牌堆洗牌后加入牌堆
    const shuffled = this.cardManager.shuffle(this.state.discardPile);
    this.state.deck.push(...shuffled);
    this.state.discardPile = [];

    console.log(`重新洗牌完成，牌堆现在有 ${this.state.deck.length} 张牌`);

    // 记录牌堆和弃牌堆变化
    this.saveDeckState('重新洗牌');
    this.saveDiscardPileState('重新洗牌');

    // 记录洗牌后的新牌堆顺序（复现对局的关键事件）
    this.replay.log('reshuffle', {
      deckOrder: this.state.deck.map(serializeCard),
      deckCount: this.state.deck.length,
    });
  }

  // 处理AI出牌
  private async handleAIPlay(player: Player): Promise<void> {
    console.log(`开始执行 AI ${player.character.name} 的回合`);
    try {
      await this.aiPlayer.playTurn(player);
    } finally {
      // 本次出牌结束后清除时间上限，后续回合不再受限
      this.aiPlayBudgetMs = null;
      this.aiPlayDeadline = null;
      this.aiPlayInFlight = false;
    }
    console.log(`AI ${player.character.name} 的回合执行完成`);
  }

  // 出牌阶段（asCardName：技能转换出牌，如武圣将红色牌当【杀】使用）
  playCard(playerId: string, cardId: string, targetIds?: string[], asCardName?: string): boolean {
    // 检查当前是否是出牌阶段
    if (this.state.phase !== GamePhase.PLAY) {
      console.log(`出牌失败: 当前不是出牌阶段，当前阶段是 ${this.state.phase}`);
      return false;
    }

    const player = this.state.players.find(p => p.id === playerId);
    if (!player || player.isDead) {
      console.log(`出牌失败: 玩家不存在或已死亡`);
      return false;
    }

    const cardIndex = player.handCards.findIndex(c => c.id === cardId);
    if (cardIndex === -1) {
      console.log(`出牌失败: 找不到卡牌 ${cardId}`);
      return false;
    }

    const card = player.handCards[cardIndex];

    // 技能转换出牌校验（武圣/龙胆/国色）
    let effectiveCard = card;
    if (asCardName) {
      if (!this.canTransformCard(player, card, asCardName)) {
        console.log(`出牌失败: ${player.character.name} 无法将【${card.name}】当作【${asCardName}】使用`);
        return false;
      }
      const transformedType = asCardName === BasicCardName.ATTACK ? CardType.BASIC : CardType.SPELL;
      effectiveCard = { ...card, name: asCardName, type: transformedType, description: `由【${card.name}】转化` };
    }

    // 杀使用次数限制（每回合1张；诸葛连弩/咆哮除外），转换出的杀同样受限（先于技能日志，避免失败时误记）
    if (isAttackCardName(effectiveCard.name) && !this.canUseAttackThisTurn(player.id)) {
      console.log(`出牌失败: ${player.character.name} 本回合已使用过【杀】`);
      return false;
    }

    // 记录技能转换（转换校验与次数检查已通过）
    if (asCardName) {
      const skillId = this.getTransformSkillId(player, card, asCardName);
      const logMessage = `${player.character.name} 发动【${skillId === SkillId.WUSHENG ? '武圣' : skillId === SkillId.LONGDAN ? '龙胆' : '国色'}】，将【${card.suit}${card.number} ${card.name}】当作【${asCardName}】使用`;
      console.log(logMessage);
      this.actionListeners.forEach(listener => listener({
        action: GameAction.USE_SKILL,
        playerId: player.id,
        skillId,
        logMessage,
      }));
      this.replay.log('skill', {
        playerId: player.id,
        skillId,
        effect: 'transform',
        card: serializeCard(card),
        asCardName,
      });
    }

    console.log(`${player.character.name} 尝试使用 ${effectiveCard.name}`);

    // 执行卡牌效果
    const effectSuccess = this.executeCardEffect(player, effectiveCard, targetIds);
    if (!effectSuccess) {
      console.log(`出牌失败: 卡牌效果执行失败`);
      return false;
    }

    // 对于装备牌，保存日志消息到卡牌对象（在移除前）
    let equipmentLogMessage: string | undefined;
    if (effectiveCard.type === CardType.EQUIPMENT) {
      equipmentLogMessage = (effectiveCard as any).logMessage;
    }

    // 移除手牌
    player.handCards.splice(cardIndex, 1);

    // 将日志消息重新附加到卡牌对象（用于executeAction获取）
    if (equipmentLogMessage) {
      (card as any).logMessage = equipmentLogMessage;
    }

    // 统计本回合使用的杀（克己技能判断用；转换出牌同样计入）
    if (isAttackCardName(effectiveCard.name)) {
      this.attacksThisTurn++;
    }

    // 装备牌会被executeEquipmentCard放到装备区，不需要再放到弃牌堆
    // 只有非装备牌才放到弃牌堆
    if (effectiveCard.type !== CardType.EQUIPMENT) {
      // 奸雄（曹操）：若此伤害牌已被曹操在受伤时获得（伤害发生在AI自动响应等场景，牌尚在结算中），直接交给曹操
      const claimedBy = (effectiveCard as any).__claimedByJianXiong as string | undefined;
      const claimer = claimedBy ? this.state.players.find(p => p.id === claimedBy && !p.isDead) : undefined;
      if (claimer) {
        claimer.handCards.push(card);
        console.log(`${claimer.character.name} 发动【奸雄】，获得了【${card.suit}${card.number} ${card.name}】`);
      } else {
        this.state.discardPile.push(card);
      }
      // 记录弃牌堆变化（变化的牌是使用的牌）
      this.saveDiscardPileState(`${player.character.name}使用${effectiveCard.name}`, [card]);
    }

    console.log(`${player.character.name} 成功使用了 ${effectiveCard.name}`);

    // 记录回放事件
    this.replay.log('play_card', {
      playerId: player.id,
      card: serializeCard(card),
      asCardName: asCardName || undefined,
      targetIds,
    });

    // 更新目标的怀疑度（如果目标存在且是AI）
    if (targetIds && targetIds.length > 0) {
      targetIds.forEach(targetId => {
        const target = this.state.players.find(p => p.id === targetId);
        if (target && target.isAI) {
          // 根据卡牌类型增加怀疑度
          let suspicionAmount = 10; // 默认怀疑度
          if (card.name === BasicCardName.ATTACK ||
            card.name === BasicCardName.THUNDER_ATTACK ||
            card.name === BasicCardName.FIRE_ATTACK_CARD) {
            suspicionAmount = 30; // 杀的怀疑度更高
          } else if (card.type === CardType.SPELL) {
            suspicionAmount = 20; // 锦囊牌的怀疑度
          }
          this.aiPlayer.updateSuspicion(target.id, player.id, suspicionAmount, this.state.round);
        }
      });
    }

    // 注意：监听器由 executeAction 统一调用，避免重复通知
    // 这里只返回成功状态

    return true;
  }

  // 技能转换出牌校验（武圣：红色牌当杀；龙胆：闪当杀；国色：红桃牌当乐不思蜀）
  private canTransformCard(player: Player, card: Card, asCardName: string): boolean {
    return this.getTransformSkillId(player, card, asCardName) !== undefined;
  }

  // 本回合是否还能使用【杀】（诸葛连弩/咆哮不限次数）
  canUseAttackThisTurn(playerId: string): boolean {
    const player = this.state.players.find(p => p.id === playerId);
    if (!player) return false;
    if (player.equipment.weapon?.name === '诸葛连弩') return true;
    if (hasSkill(player, SkillId.PAOXIAO)) return true;
    return this.attacksThisTurn < GAME_CONFIG.ATTACK.MAX_PER_TURN;
  }

  // 发动技能（苦肉：出牌阶段失去1点体力摸两张牌；濒死后由濒死流程补摸）
  useSkill(playerId: string, skillId: string): boolean {
    if (this.state.phase !== GamePhase.PLAY) {
      console.log(`发动技能失败: 当前不是出牌阶段`);
      return false;
    }

    const player = this.state.players.find(p => p.id === playerId);
    if (!player || player.isDead) return false;

    // 只有当前回合玩家可在出牌阶段发动主动技
    const currentPlayer = this.getCurrentPlayer();
    if (currentPlayer.id !== playerId) return false;

    if (skillId === SkillId.KUROU) {
      if (!hasSkill(player, SkillId.KUROU)) return false;

      const logMessage = `${player.character.name} 发动【苦肉】，失去1点体力，摸两张牌`;
      console.log(logMessage);
      this.actionListeners.forEach(listener => listener({
        action: GameAction.USE_SKILL,
        playerId: player.id,
        skillId: SkillId.KUROU,
        logMessage,
      }));
      this.replay.log('skill', { playerId: player.id, skillId: SkillId.KUROU, effect: 'hp-1 draw-2' });

      // 失去1点体力（进入濒死则由濒死流程处理，pendingDraw=2 保证救回后补摸）
      this.loseHp(player.id, 1, 2);
      return true;
    }

    console.log(`发动技能失败: 未知或不可主动发动的技能 ${skillId}`);
    return false;
  }

  // 离间（貂蝉）：出牌阶段限一次，弃置一张牌，令两名男性角色决斗
  useLijian(playerId: string, cardId: string, targetIds: string[]): boolean {
    if (this.state.phase !== GamePhase.PLAY) {
      console.log('发动【离间】失败: 当前不是出牌阶段');
      return false;
    }

    const player = this.getCurrentPlayer();
    if (player.id !== playerId || player.isDead) return false;
    if (!hasSkill(player, SkillId.LIJIAN)) return false;
    if (this.lijianUsedThisTurn) {
      console.log('发动【离间】失败: 本回合已发动过');
      return false;
    }

    const card = player.handCards.find(c => c.id === cardId);
    if (!card) return false;

    if (!Array.isArray(targetIds) || targetIds.length !== 2) return false;
    const [first, second] = targetIds.map(id => this.state.players.find(p => p.id === id));
    if (!first || !second || first.id === second.id) return false;
    const isMale = (p: Player) => p.character.gender === Gender.MALE;
    if (!isMale(first) || !isMale(second) || first.isDead || second.isDead) return false;

    // 弃置一张牌
    const cardIndex = player.handCards.findIndex(c => c.id === cardId);
    player.handCards.splice(cardIndex, 1);
    this.state.discardPile.push(card);
    this.saveDiscardPileState(`发动离间弃置${card.name}`, [card]);
    this.lijianUsedThisTurn = true;

    const logMessage = `${player.character.name} 发动【离间】，弃置【${card.name}】，令 ${first.character.name} 对 ${second.character.name} 使用【决斗】`;
    console.log(logMessage);
    this.actionListeners.forEach(listener => listener({
      action: GameAction.USE_SKILL,
      playerId: player.id,
      skillId: SkillId.LIJIAN,
      cardId: card.id,
      cardName: card.name,
      targetIds: [first.id, second.id],
      logMessage,
    }));
    this.replay.log('skill', {
      playerId: player.id,
      skillId: SkillId.LIJIAN,
      effect: `duel ${first.id}->${second.id}`,
      discardedCard: card.name,
    });

    // 前端显示一张【决斗】并连线到两个目标
    this.actionListeners.forEach(listener => listener({
      action: GameAction.PLAY_CARD,
      playerId: player.id,
      cardId: card.id,
      cardName: '决斗',
      targetIds: [first.id, second.id],
      isEffectResult: true,
    }));

    // 视为 first 对 second 使用【决斗】
    this.startDuel(first, second);
    return true;
  }

  // 返回可执行该转换的技能ID（不可转换则返回 undefined）
  private getTransformSkillId(player: Player, card: Card, asCardName: string): string | undefined {
    if (card.type === CardType.EQUIPMENT) return undefined;
    if (asCardName === BasicCardName.ATTACK) {
      // 不需要转换：本身已是杀
      if (isAttackCardName(card.name)) return undefined;
      if (hasSkill(player, SkillId.WUSHENG) && card.color === CardColor.RED) return SkillId.WUSHENG;
      if (hasSkill(player, SkillId.LONGDAN) && card.name === BasicCardName.DODGE) return SkillId.LONGDAN;
      return undefined;
    }
    if (asCardName === SpellCardName.INDULGENCE) {
      if (card.name === SpellCardName.INDULGENCE) return undefined;
      if (hasSkill(player, SkillId.GUOSE) && card.suit === CardSuit.HEART) return SkillId.GUOSE;
      return undefined;
    }
    return undefined;
  }

  // 执行卡牌效果
  private executeCardEffect(player: Player, card: Card, targetIds?: string[]): boolean {
    const targets = targetIds?.map(id => this.state.players.find(p => p.id === id)).filter(Boolean) as Player[] || [];

    switch (card.type) {
      case CardType.BASIC:
        return this.executeBasicCard(player, card, targets);
      case CardType.SPELL:
        return this.executeSpellCard(player, card, targets);
      case CardType.EQUIPMENT:
        return this.executeEquipmentCard(player, card);
      default:
        return false;
    }
  }

  // 执行基本牌效果
  private executeBasicCard(player: Player, card: Card, targets: Player[]): boolean {
    switch (card.name) {
      case BasicCardName.ATTACK:
      case BasicCardName.THUNDER_ATTACK:
      case BasicCardName.FIRE_ATTACK_CARD:
        // 杀/雷杀/火杀：对目标造成1点伤害
        if (targets.length === 0) return false;
        const target = targets[0];
        if (target.isDead) return false;

        // 空城（诸葛亮）：没有手牌时不能成为杀的目标
        if (hasSkill(target, SkillId.KONGCHENG) && target.handCards.length === 0) {
          console.log(`${target.character.name} 发动【空城】，没有手牌时不能成为【杀】的目标`);
          return false;
        }

        // 检查攻击距离
        const canAttack = DistanceCalculator.canAttack(player, target, this.state.players);
        if (!canAttack) {
          console.log(`${player.character.name} 无法攻击 ${target.character.name}，距离太远`);
          return false;
        }

        // 确定伤害类型
        const damageType = card.name === BasicCardName.FIRE_ATTACK_CARD ? 'fire' :
          card.name === BasicCardName.THUNDER_ATTACK ? 'thunder' : 'normal';

        console.log(`${player.character.name} 对 ${target.character.name} 使用${card.name}，等待对方响应...`);

        // 创建响应请求
        this.state.pendingResponse = {
          request: {
            targetPlayerId: target.id,
            sourcePlayerId: player.id,
            cardName: card.name,
            responseCardName: BasicCardName.DODGE,
            damage: 1,
            responseType: ResponseType.DODGE,
            damageType: damageType,
            // 无双（吕布）：目标需连续打出两张闪
            remainingResponses: hasSkill(player, SkillId.WUSHUANG) ? 2 : 1,
          },
          resolved: false,
          result: false,
          // 记录源牌（奸雄：受伤后获得此牌）
          sourceCard: card,
        };

        // 进入响应阶段
        this.state.phase = GamePhase.RESPONSE;

        // 如果是AI被攻击，自动响应
        if (target.isAI) {
          this.processAIResponse(target);
        } else {
          // 人类玩家：检查是否装备八卦阵，如果是则触发判定
          if (EquipmentManager.canTriggerBaGua(target)) {
            console.log(`${target.character.name} 装备【八卦阵】，触发判定`);
            // 延迟一点触发，让玩家看到判定过程
            setTimeout(() => {
              this.triggerBaGuaJudgment(target);
            }, 500);
          }
        }

        return true;

      case BasicCardName.DODGE:
        // 闪：只能在响应时使用，不能直接打出
        return false;

      case BasicCardName.PEACH:
        // 桃：回复1点体力
        if (player.character.hp >= player.character.maxHp) return false;
        this.heal(player.id, 1);
        return true;

      default:
        return false;
    }
  }

  // 执行锦囊牌效果
  private executeSpellCard(player: Player, card: Card, targets: Player[]): boolean {
    // 无懈可击：在响应阶段使用，不能直接打出
    if (card.name === SpellCardName.NULLIFICATION) {
      return false;
    }

    // 南蛮入侵和万箭齐发特殊处理：需要多目标依次响应
    if (card.name === SpellCardName.SAVAGE || card.name === SpellCardName.ARCHERY) {
      return this.executeMultiTargetSpell(player, card);
    }

    // 铁索连环：按座位顺序逐个目标结算，每个目标各有无懈可击响应时机
    if (card.name === SpellCardName.IRON_CHAIN) {
      return this.executeIronChainSpell(player, card, targets);
    }

    // 延时锦囊牌（兵粮寸断、乐不思蜀、闪电）在使用时直接生效，放置到判定区
    // 无懈可击的时机是在判定阶段开始前，而不是使用时
    if (card.name === SpellCardName.SUPPLY_SHORTAGE ||
      card.name === SpellCardName.INDULGENCE ||
      card.name === SpellCardName.LIGHTNING) {
      console.log(`${player.character.name} 使用【${card.name}】（延时锦囊牌，直接放置到判定区）`);
      return this.executeSpellEffect(player, card, targets);
    }

    // 锦囊牌的实际目标（用于出牌展示与无懈可击的目标）
    const spellTargetIds = targets.filter(t => t && !t.isDead).map(t => t.id);

    // 出牌瞬间先通知 UI：先展示打出的锦囊牌与"使用者 → 目标"，再进入无懈可击响应阶段
    this.actionListeners.forEach(listener => listener({
      action: GameAction.PLAY_CARD,
      playerId: player.id,
      cardId: card.id,
      cardName: card.name,
      targetIds: spellTargetIds,
    }));

    // 创建锦囊牌效果函数（用于无懈可击抵消后执行）
    const spellEffect = () => {
      this.executeSpellEffect(player, card, targets);
    };

    // 进入响应阶段，等待无懈可击响应
    console.log(`${player.character.name} 使用【${card.name}】，等待是否有无懈可击响应...`);

    // 创建响应请求
    this.state.pendingResponse = {
      request: {
        targetPlayerId: player.id, // 锦囊牌使用者作为目标（用于无懈可击响应）
        sourcePlayerId: player.id,
        cardName: card.name,
        responseCardName: SpellCardName.NULLIFICATION,
        damage: 0,
        responseType: ResponseType.NULLIFY,
        nullifyTargetId: spellTargetIds[0], // 无懈可击展示用的实际目标
        nullifyCount: 0, // 无懈可击连锁层数
        nullifyRound: 0, // 无懈可击响应轮次
        spellCardEffect: spellEffect,
      },
      resolved: false,
      result: false,
    };

    // 进入响应阶段
    this.state.phase = GamePhase.RESPONSE;

    // 检查是否有AI可以打出无懈可击（其他玩家可以阻止这个锦囊牌）
    this.processAINullificationResponse(player, card);

    return true;
  }

  // 执行多目标锦囊牌（南蛮入侵、万箭齐发）：按座位顺序逐个目标结算，
  // 每个目标各自拥有一次无懈可击响应时机，未被抵消再进入杀/闪响应
  private executeMultiTargetSpell(player: Player, card: Card): boolean {
    const seatOrder = new Map(this.state.players.map((p, index) => [p.id, index]));
    const targetPlayers = this.state.players
      .filter(p => p.id !== player.id && !p.isDead)
      .sort((a, b) => (seatOrder.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
        (seatOrder.get(b.id) ?? Number.MAX_SAFE_INTEGER));

    if (targetPlayers.length === 0) {
      console.log(`【${card.name}】没有目标需要响应`);
      this.state.phase = GamePhase.PLAY;

      this.actionListeners.forEach(listener => listener({
        action: GameAction.PLAY_CARD,
        playerId: player.id,
        cardId: '',
        cardName: card.name,
        targetIds: [],
        isResponse: false,
        logMessage: `【${card.name}】没有目标需要响应`,
      }));

      return true;
    }

    // 出牌瞬间通知 UI：目标按座位顺序展示
    this.actionListeners.forEach(listener => listener({
      action: GameAction.PLAY_CARD,
      playerId: player.id,
      cardId: card.id,
      cardName: card.name,
      targetIds: targetPlayers.map(p => p.id),
    }));

    this.state.pendingResponse = {
      request: {
        targetPlayerId: player.id,
        sourcePlayerId: player.id,
        cardName: card.name,
        responseCardName: SpellCardName.NULLIFICATION,
        damage: 0,
        responseType: ResponseType.NULLIFY,
        nullifyTargetId: targetPlayers[0].id,
        nullifyCount: 0,
        nullifyRound: 0,
      },
      resolved: false,
      result: false,
      multiTargetSpellState: {
        sourcePlayerId: player.id,
        card,
        targetIds: targetPlayers.map(p => p.id),
        currentIndex: 0,
        respondedNames: [],
        damagedNames: [],
        nullifiedNames: [],
      },
    };

    this.state.phase = GamePhase.RESPONSE;
    console.log(`${player.character.name} 使用【${card.name}】，等待 ${targetPlayers[0].character.name} 的无懈可击响应...`);
    this.processAINullificationResponse(player, card);

    return true;
  }

  // 南蛮入侵/万箭齐发：当前目标无懈可击未被抵消，进入该目标的杀/闪响应
  private startMultiTargetResponseForTarget(
    pendingResponse: PendingResponse,
    target: Player,
    card: Card
  ): void {
    const requiredResponse = card.name === SpellCardName.SAVAGE ? BasicCardName.ATTACK : BasicCardName.DODGE;
    const responseType = card.name === SpellCardName.SAVAGE ? ResponseType.ATTACK : ResponseType.DODGE;

    pendingResponse.request.targetPlayerId = target.id;
    pendingResponse.request.responseType = responseType;
    pendingResponse.request.responseCardName = requiredResponse;
    pendingResponse.request.damage = 1;
    pendingResponse.request.nullifyTargetId = undefined;
    pendingResponse.request.nullifyPendingIds = undefined;
    pendingResponse.request.nullifyLastPlayerId = undefined;
    pendingResponse.multiTargetQueue = [{ targetPlayerId: target.id, responded: false, result: false }];
    pendingResponse.currentTargetIndex = 0;
    pendingResponse.resolved = false;
    pendingResponse.result = false;
    pendingResponse.responseCardId = undefined;
    this.state.phase = GamePhase.RESPONSE;

    console.log(`【${card.name}】${target.character.name} 需要打出【${requiredResponse}】响应`);

    // 通知 UI 进入该目标的响应阶段
    this.actionListeners.forEach(listener => listener({
      action: GameAction.RESPONSE,
      playerId: target.id,
    }));

    if (target.isAI) {
      this.processAIResponse(target);
    } else if (responseType === ResponseType.DODGE && EquipmentManager.canTriggerBaGua(target)) {
      console.log(`${target.character.name} 装备【八卦阵】，触发判定`);
      setTimeout(() => {
        this.triggerBaGuaJudgment(target);
      }, 500);
    }
  }

  // 当前目标无懈可击结算完成后，进入下一个目标或结束整个多目标锦囊
  private advanceMultiTargetSpell(pendingResponse: PendingResponse): void {
    const spellState = pendingResponse.multiTargetSpellState;
    if (!spellState) return;

    // 找到下一个存活目标
    let nextIndex = spellState.currentIndex + 1;
    while (nextIndex < spellState.targetIds.length) {
      const candidate = this.state.players.find(p => p.id === spellState.targetIds[nextIndex]);
      if (candidate && !candidate.isDead) break;
      nextIndex += 1;
    }

    if (nextIndex >= spellState.targetIds.length) {
      this.finishMultiTargetSpell(pendingResponse);
      return;
    }

    spellState.currentIndex = nextIndex;
    const nextTarget = this.state.players.find(p => p.id === spellState.targetIds[nextIndex]);
    if (!nextTarget) {
      this.finishMultiTargetSpell(pendingResponse);
      return;
    }

    // 重置为下一个目标的无懈可击请求
    pendingResponse.request.responseType = ResponseType.NULLIFY;
    pendingResponse.request.responseCardName = SpellCardName.NULLIFICATION;
    pendingResponse.request.targetPlayerId = '';
    pendingResponse.request.nullifyTargetId = nextTarget.id;
    pendingResponse.request.nullifyCount = 0;
    pendingResponse.request.nullifyRound = 0;
    pendingResponse.request.nullifyPendingIds = undefined;
    pendingResponse.request.nullifyLastPlayerId = undefined;
    pendingResponse.request.damage = 0;
    pendingResponse.multiTargetQueue = undefined;
    pendingResponse.currentTargetIndex = undefined;
    pendingResponse.resolved = false;
    pendingResponse.result = false;
    pendingResponse.responseCardId = undefined;
    this.state.phase = GamePhase.RESPONSE;

    console.log(`【${spellState.card.name}】下一个目标: ${nextTarget.character.name}，等待无懈可击响应...`);

    const source = this.state.players.find(p => p.id === spellState.sourcePlayerId);
    setTimeout(() => {
      if (this.state.pendingResponse !== pendingResponse || pendingResponse.resolved) return;
      this.processAINullificationResponse(source ?? nextTarget, spellState.card);
    }, GAME_CONFIG.AI.ACTION_DELAY);
  }

  // 当前目标的无懈可击链结算：被抵消则跳过该目标，否则进入其杀/闪响应
  private finishMultiTargetNullifyTarget(pendingResponse: PendingResponse, nullifyCount: number): void {
    const spellState = pendingResponse.multiTargetSpellState;
    if (!spellState) return;

    const target = this.state.players.find(p => p.id === spellState.targetIds[spellState.currentIndex]);

    if (target) {
      if (nullifyCount % 2 === 1) {
        // 该目标被无懈可击抵消，不需要再打出杀/闪
        spellState.nullifiedNames.push(target.character.name);
        const logMessage = `${target.character.name} 的【${spellState.card.name}】被无懈可击抵消`;
        console.log(logMessage);
        this.actionListeners.forEach(listener => listener({
          action: GameAction.PLAY_CARD,
          playerId: spellState.sourcePlayerId,
          cardId: '',
          cardName: SpellCardName.NULLIFICATION,
          targetIds: [target.id],
          isResponse: true,
          logMessage,
        }));

        this.advanceMultiTargetSpell(pendingResponse);
        return;
      }

      this.startMultiTargetResponseForTarget(pendingResponse, target, spellState.card);
      return;
    }

    this.advanceMultiTargetSpell(pendingResponse);
  }

  // 多目标锦囊全部结算完成
  private finishMultiTargetSpell(pendingResponse: PendingResponse): void {
    const spellState = pendingResponse.multiTargetSpellState;
    if (!spellState) return;

    const cardName = spellState.card.name;
    console.log(`【${cardName}】所有目标结算完毕`);

    this.state.pendingResponse = undefined;
    this.state.phase = GamePhase.PLAY;

    this.actionListeners.forEach(listener => listener({
      action: GameAction.PLAY_CARD,
      playerId: spellState.sourcePlayerId,
      cardId: '',
      cardName,
      targetIds: [],
      isResponse: false,
      logMessage: `【${cardName}】结算完成`,
    }));

    const sourcePlayer = this.state.players.find(p => p.id === spellState.sourcePlayerId);
    if (sourcePlayer && !sourcePlayer.isAI) {
      console.log(`【${cardName}】由人类玩家使用，继续游戏流程`);
      this.processTurn();
    }
  }

  // 铁索连环：目标按座位顺序排列，逐个目标结算并分别给一次无懈可击响应时机
  private executeIronChainSpell(player: Player, card: Card, targets: Player[]): boolean {
    const seatOrder = new Map(this.state.players.map((p, index) => [p.id, index]));
    const chainTargets = targets
      .filter(t => t && !t.isDead)
      .sort((a, b) => (seatOrder.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
        (seatOrder.get(b.id) ?? Number.MAX_SAFE_INTEGER));

    if (chainTargets.length === 0 || chainTargets.length > 2) {
      console.log('【铁索连环】目标数量无效');
      return false;
    }

    // 出牌瞬间先通知 UI：展示打出的铁索连环与"使用者 → 目标（按座位顺序）"
    this.actionListeners.forEach(listener => listener({
      action: GameAction.PLAY_CARD,
      playerId: player.id,
      cardId: card.id,
      cardName: card.name,
      targetIds: chainTargets.map(t => t.id),
    }));

    this.state.pendingResponse = {
      request: {
        targetPlayerId: player.id,
        sourcePlayerId: player.id,
        cardName: card.name,
        responseCardName: SpellCardName.NULLIFICATION,
        damage: 0,
        responseType: ResponseType.NULLIFY,
        nullifyTargetId: chainTargets[0].id,
        nullifyCount: 0,
        nullifyRound: 0,
      },
      resolved: false,
      result: false,
      ironChainState: {
        sourcePlayerId: player.id,
        card,
        targetIds: chainTargets.map(t => t.id),
        currentIndex: 0,
        chainedNames: [],
        unchainedNames: [],
        nullifiedNames: [],
      },
    };

    this.state.phase = GamePhase.RESPONSE;
    console.log(`${player.character.name} 使用【铁索连环】，等待 ${chainTargets[0].character.name} 的无懈可击响应...`);
    this.processAINullificationResponse(player, card);

    return true;
  }

  // 结算铁索连环当前目标：被抵消则跳过，未被抵消则切换连环状态；随后进入下一个目标
  private finishIronChainTarget(pendingResponse: PendingResponse, nullifyCount: number): void {
    const chainState = pendingResponse.ironChainState;
    if (!chainState) return;

    const source = this.state.players.find(p => p.id === chainState.sourcePlayerId);
    const target = this.state.players.find(p => p.id === chainState.targetIds[chainState.currentIndex]);

    if (target) {
      if (nullifyCount % 2 === 1) {
        // 该目标被无懈可击抵消，不改变其连环状态
        chainState.nullifiedNames.push(target.character.name);
        const logMessage = `${target.character.name} 的【铁索连环】被无懈可击抵消，不改变连环状态`;
        console.log(logMessage);
        this.actionListeners.forEach(listener => listener({
          action: GameAction.PLAY_CARD,
          playerId: chainState.sourcePlayerId,
          cardId: '',
          cardName: SpellCardName.NULLIFICATION,
          targetIds: [target.id],
          isResponse: true,
          logMessage,
        }));
      } else {
        const wasChained = !!target.isChained;
        target.isChained = !wasChained;
        const resultText = wasChained ? '解除连环状态' : '进入连环状态';
        (wasChained ? chainState.unchainedNames : chainState.chainedNames).push(target.character.name);
        console.log(`【铁索连环】${target.character.name} ${resultText}`);
        this.actionListeners.forEach(listener => listener({
          action: GameAction.PLAY_CARD,
          playerId: chainState.sourcePlayerId,
          cardId: '',
          cardName: SpellCardName.IRON_CHAIN,
          targetIds: [target.id],
          isEffectResult: true,
          logMessage: `${target.character.name} ${resultText}`,
        }));
      }
    }

    chainState.currentIndex += 1;

    if (chainState.currentIndex < chainState.targetIds.length) {
      // 间隔后再进入下一个目标的无懈可击响应阶段
      const nextTargetId = chainState.targetIds[chainState.currentIndex];
      setTimeout(() => {
        if (this.state.pendingResponse !== pendingResponse || pendingResponse.resolved) return;
        const nextTarget = this.state.players.find(p => p.id === nextTargetId);
        if (!nextTarget) return;

        // 重置无懈可击连锁状态，针对下一个目标重新询问
        pendingResponse.request.nullifyTargetId = nextTargetId;
        pendingResponse.request.nullifyCount = 0;
        pendingResponse.request.nullifyRound = 0;
        pendingResponse.request.nullifyPendingIds = undefined;
        pendingResponse.request.nullifyLastPlayerId = undefined;
        pendingResponse.resolved = false;
        pendingResponse.result = false;
        this.state.phase = GamePhase.RESPONSE;

        console.log(`${source?.character.name ?? ''} 使用【铁索连环】，等待 ${nextTarget.character.name} 的无懈可击响应...`);
        this.processAINullificationResponse(source ?? nextTarget, chainState.card);
      }, GAME_CONFIG.AI.ACTION_DELAY);
      return;
    }

    // 所有目标结算完成：汇总日志并回到出牌阶段
    const effectParts: string[] = [];
    if (chainState.chainedNames.length > 0) {
      effectParts.push(`${chainState.chainedNames.join('、')} 进入连环状态`);
    }
    if (chainState.unchainedNames.length > 0) {
      effectParts.push(`${chainState.unchainedNames.join('、')} 解除连环状态`);
    }
    if (chainState.nullifiedNames.length > 0) {
      effectParts.push(`${chainState.nullifiedNames.join('、')} 被无懈可击抵消`);
    }

    const sourceName = source?.character.name ?? '';
    const summary = effectParts.length > 0
      ? `${sourceName} 使用【铁索连环】，${effectParts.join('，')}`
      : `${sourceName} 使用【铁索连环】，全部目标被无懈可击抵消`;
    console.log(summary);

    this.state.pendingResponse = undefined;
    this.state.phase = GamePhase.PLAY;

    this.actionListeners.forEach(listener => listener({
      action: GameAction.PLAY_CARD,
      playerId: chainState.sourcePlayerId,
      cardId: '',
      cardName: SpellCardName.IRON_CHAIN,
      targetIds: [],
      isEffectResult: true,
      logMessage: summary,
    }));

    // 与普通锦囊结算完成后一致：人类玩家继续当前回合
    if (source && !source.isAI && this.getCurrentPlayer().id === source.id) {
      this.processTurn();
    }
  }

  // 实际执行锦囊牌效果（在无懈可击响应后调用）
  private executeSpellEffect(player: Player, card: Card, targets: Player[]): boolean {
    switch (card.name) {
      case SpellCardName.DUEL:
        // 决斗：与目标拼杀，由目标先出杀
        if (targets.length === 0) return false;
        const duelTarget = targets[0];
        if (duelTarget.isDead) return false;

        // 通知前端显示决斗牌，并触发使用者→目标的连线动画
        this.actionListeners.forEach(listener => listener({
          action: GameAction.PLAY_CARD,
          playerId: player.id,
          cardId: card.id,
          cardName: card.name,
          targetIds: [duelTarget.id],
          logMessage: `${player.character.name} 对 ${duelTarget.character.name} 使用了【决斗】`,
          isEffectResult: true,
        }));

        // 启动决斗流程，目标先出杀
        this.startDuel(player, duelTarget);
        return true;

      case SpellCardName.FIRE_ATTACK:
        // 火攻：目标展示一张手牌，使用者可弃置一张同花色手牌对其造成1点火焰伤害
        if (targets.length === 0) return false;
        const fireTarget = targets[0];
        if (fireTarget.isDead) return false;

        // 检查目标是否有手牌
        if (fireTarget.handCards.length === 0) {
          console.log(`${fireTarget.character.name} 没有手牌，火攻无效`);
          return false;
        }

        // 处理自己火攻自己的特殊情况
        const isSelfFireAttack = player.id === fireTarget.id;

        // 进入火攻第一阶段：等待目标选择展示牌
        this.state.phase = GamePhase.RESPONSE;
        this.state.pendingResponse = {
          request: {
            targetPlayerId: fireTarget.id,  // 目标需要响应（选择展示牌）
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
            waitingForTarget: true,  // 标记正在等待目标选择
            isSelfFireAttack,  // 标记是否是自己火攻自己
          },
        };

        // 通知前端进入火攻选择阶段
        const logMessage = isSelfFireAttack
          ? `${player.character.name} 对自己使用了【火攻】，请选择一张手牌展示`
          : `${player.character.name} 对 ${fireTarget.character.name} 使用了【火攻】，等待 ${fireTarget.character.name} 选择一张手牌展示`;

        this.actionListeners.forEach(listener => listener({
          action: GameAction.PLAY_CARD,
          playerId: player.id,
          cardId: card.id,
          cardName: card.name,
          targetIds: [fireTarget.id],
          logMessage,
          isEffectResult: true,
        } as ActionRequest));

        // 如果是AI目标，自动选择一张手牌展示
        // 自己火攻自己时，如果是AI则自动选择，如果是人类玩家则等待手动选择
        if (fireTarget.isAI) {
          this.processAIFireAttackTargetSelect(fireTarget);
        }

        return true;

      case SpellCardName.STEAL:
        // 顺手牵羊：获得目标一张牌（距离限制为1）
        if (targets.length === 0) return false;
        const stealTarget = targets[0];
        if (stealTarget.isDead) return false;

        // 谦逊（陆逊）：不能成为顺手牵羊的目标
        if (hasSkill(stealTarget, SkillId.QIANXUN)) {
          console.log(`${stealTarget.character.name} 发动【谦逊】，不能成为【顺手牵羊】的目标`);
          return false;
        }

        // 检查距离限制（顺手牵羊距离为1）
        const stealDistance = DistanceCalculator.calculateDistance(player, stealTarget, this.state.players);
        if (stealDistance > 1) {
          console.log(`${player.character.name} 无法对 ${stealTarget.character.name} 使用顺手牵羊，距离太远（距离: ${stealDistance}）`);
          return false;
        }

        // 获取目标所有可偷的牌（手牌 + 装备区）
        const availableCards: { type: 'hand' | 'equipment', key?: string, card: Card }[] = [];

        // 添加手牌
        stealTarget.handCards.forEach(card => {
          availableCards.push({ type: 'hand', card });
        });

        // 添加装备区的牌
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

        // 随机选择一张牌
        const randomIndex = Math.floor(Math.random() * availableCards.length);
        const stolenItem = availableCards[randomIndex];

        if (stolenItem.type === 'hand') {
          // 从手牌中移除
          const cardIndex = stealTarget.handCards.findIndex(c => c.id === stolenItem.card.id);
          if (cardIndex !== -1) {
            stealTarget.handCards.splice(cardIndex, 1);
          }
        } else if (stolenItem.type === 'equipment' && stolenItem.key) {
          // 从装备区移除
          stealTarget.equipment[stolenItem.key as keyof Player['equipment']] = undefined;
        }

        // 给偷来的卡牌生成新的唯一ID，避免重复key问题
        const stolenCard = {
          ...stolenItem.card,
          id: GameEngine.generateUniqueCardId(),
        };

        // 加入自己的手牌
        player.handCards.push(stolenCard);
        const cardSource = stolenItem.type === 'hand' ? '手牌' : '装备区';
        console.log(`${player.character.name} 从 ${stealTarget.character.name} 的${cardSource}获得了【${stolenCard.suit}${stolenCard.number} ${stolenCard.name}】`);

        // 通知前端显示详细日志（标记为效果结果，避免重复记录）
        this.actionListeners.forEach(listener => listener({
          action: GameAction.PLAY_CARD,
          playerId: player.id,
          cardId: card.id,
          cardName: card.name,
          targetIds: [stealTarget.id],
          logMessage: `${player.character.name} 对 ${stealTarget.character.name} 使用了【顺手牵羊】，从${cardSource}获得了【${stolenCard.suit}${stolenCard.number} ${stolenCard.name}】`,
          isEffectResult: true,
        }));

        // 顺手牵羊只是转移牌，不影响牌堆和弃牌堆数量，不记录
        return true;

      case SpellCardName.DISMANTLE:
        // 过河拆桥：弃置目标一张牌
        if (targets.length === 0) return false;
        const dismantleTarget = targets[0];
        if (dismantleTarget.isDead) return false;

        // 获取目标所有可弃置的牌（手牌 + 装备区）
        const dismantleCards: { type: 'hand' | 'equipment', key?: string, card: Card }[] = [];

        // 添加手牌
        dismantleTarget.handCards.forEach(card => {
          dismantleCards.push({ type: 'hand', card });
        });

        // 添加装备区的牌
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

        // 随机选择一张牌弃置
        const dismantleIndex = Math.floor(Math.random() * dismantleCards.length);
        const dismantleItem = dismantleCards[dismantleIndex];

        if (dismantleItem.type === 'hand') {
          // 从手牌中移除
          const cardIndex = dismantleTarget.handCards.findIndex(c => c.id === dismantleItem.card.id);
          if (cardIndex !== -1) {
            dismantleTarget.handCards.splice(cardIndex, 1);
          }
        } else if (dismantleItem.type === 'equipment' && dismantleItem.key) {
          // 从装备区移除
          dismantleTarget.equipment[dismantleItem.key as keyof Player['equipment']] = undefined;
          // 枭姬（孙尚香）：失去装备区里的一张牌后摸两张牌
          this.triggerXiaoJi(dismantleTarget, '装备被过河拆桥');
        }

        // 放入弃牌堆
        this.state.discardPile.push(dismantleItem.card);
        const dismantleCardSource = dismantleItem.type === 'hand' ? '手牌' : '装备区';
        console.log(`${player.character.name} 弃置了 ${dismantleTarget.character.name} ${dismantleCardSource}中的【${dismantleItem.card.suit}${dismantleItem.card.number} ${dismantleItem.card.name}】`);

        // 记录弃牌堆变化
        this.saveDiscardPileState(`${player.character.name}过河拆桥`, [dismantleItem.card]);

        // 通知前端显示详细日志（标记为效果结果，避免重复记录）
        this.actionListeners.forEach(listener => listener({
          action: GameAction.PLAY_CARD,
          playerId: player.id,
          cardId: card.id,
          cardName: card.name,
          targetIds: [dismantleTarget.id],
          logMessage: `${player.character.name} 对 ${dismantleTarget.character.name} 使用了【过河拆桥】，弃置了${dismantleCardSource}中的【${dismantleItem.card.suit}${dismantleItem.card.number} ${dismantleItem.card.name}】`,
          isEffectResult: true,
        }));

        return true;

      case SpellCardName.PEACH_GARDEN:
        // 桃园结义：所有角色回复1点体力
        const healedPlayers = this.state.players.filter(p => !p.isDead && p.character.hp < p.character.maxHp);
        const healedNames = healedPlayers.map(p => p.character.name).join('、');

        this.state.players.forEach(p => {
          if (!p.isDead && p.character.hp < p.character.maxHp) {
            this.heal(p.id, 1);
          }
        });

        // 通知前端显示详细日志（标记为效果结果，避免重复记录）
        const peachGardenLog = healedNames
          ? `${player.character.name} 使用了【桃园结义】，${healedNames} 回复了1点体力`
          : `${player.character.name} 使用了【桃园结义】，但所有角色体力已满`;

        this.actionListeners.forEach(listener => listener({
          action: GameAction.PLAY_CARD,
          playerId: player.id,
          cardId: card.id,
          cardName: card.name,
          logMessage: peachGardenLog,
          isEffectResult: true,
        }));

        return true;

      case SpellCardName.ARCHERY:
        // 万箭齐发：已在startMultiTargetResponse中处理
        return true;

      case SpellCardName.SAVAGE:
        // 南蛮入侵：已在startMultiTargetResponse中处理
        return true;

      case SpellCardName.DRAW_TWO:
        // 无中生有：摸两张牌
        const { cards } = this.cardManager.draw(this.state.deck, 2);
        player.handCards.push(...cards);
        this.state.deck = this.state.deck.slice(2);

        // 构建摸到牌的描述
        const drawnCardsDesc = cards.map(c => `【${c.suit}${c.number} ${c.name}】`).join('、');
        console.log(`${player.character.name} 摸了 ${cards.length} 张牌：${drawnCardsDesc}`);

        // 通知前端显示详细日志（标记为效果结果，避免重复记录）
        this.actionListeners.forEach(listener => listener({
          action: GameAction.PLAY_CARD,
          playerId: player.id,
          cardId: card.id,
          cardName: card.name,
          logMessage: `${player.character.name} 使用了【无中生有】，摸到了${drawnCardsDesc}`,
          isEffectResult: true,
        }));

        // 记录牌堆变化
        this.saveDeckState(`${player.character.name}无中生有`, cards);
        return true;

      case SpellCardName.INDULGENCE:
        // 乐不思蜀：置于目标判定区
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

        this.actionListeners.forEach(listener => listener({
          action: GameAction.PLAY_CARD,
          playerId: player.id,
          cardId: card.id,
          cardName: card.name,
          targetIds: [indulgenceTarget.id],
          logMessage: `${player.character.name} 对 ${indulgenceTarget.character.name} 使用了【乐不思蜀】`,
          isEffectResult: true,
        }));
        return true;

      case SpellCardName.SUPPLY_SHORTAGE:
        // 兵粮寸断：置于目标判定区
        // 延时锦囊牌在使用时直接放置到判定区，不需要无懈可击响应
        // 无懈可击的时机是在判定阶段开始前
        if (targets.length === 0) return false;
        const shortageTarget = targets[0];
        if (shortageTarget.isDead) return false;
        if (shortageTarget.delayedSpells.supplyShortage) {
          console.log(`${shortageTarget.character.name} 已经有【兵粮寸断】了`);
          return false;
        }

        shortageTarget.delayedSpells.supplyShortage = card;
        console.log(`${player.character.name} 对 ${shortageTarget.character.name} 使用了【兵粮寸断】`);

        this.actionListeners.forEach(listener => listener({
          action: GameAction.PLAY_CARD,
          playerId: player.id,
          cardId: card.id,
          cardName: card.name,
          targetIds: [shortageTarget.id],
          logMessage: `${player.character.name} 对 ${shortageTarget.character.name} 使用了【兵粮寸断】`,
          isEffectResult: true,
        }));
        return true;

      case SpellCardName.LIGHTNING:
        // 闪电：置于自己判定区
        if (player.delayedSpells.lightning) {
          console.log(`${player.character.name} 已经有【闪电】了`);
          return false;
        }

        player.delayedSpells.lightning = card;
        console.log(`${player.character.name} 使用了【闪电】`);

        this.actionListeners.forEach(listener => listener({
          action: GameAction.PLAY_CARD,
          playerId: player.id,
          cardId: card.id,
          cardName: card.name,
          logMessage: `${player.character.name} 使用了【闪电】`,
          isEffectResult: true,
        }));
        return true;

      case SpellCardName.GRAIN:
        // 五谷丰登：从牌堆顶亮出等同于角色数量的牌，每名角色获得其中一张
        const alivePlayers = this.state.players.filter(p => !p.isDead);
        const cardCount = Math.min(alivePlayers.length, this.state.deck.length);

        if (cardCount === 0) {
          console.log('牌堆为空，无法使用五谷丰登');
          return false;
        }

        // 从牌堆顶亮出牌
        const shownCards = this.state.deck.slice(0, cardCount);
        console.log(`五谷丰登亮出 ${shownCards.length} 张牌: ${shownCards.map(c => c.name).join(', ')}`);

        // 按顺序让每名角色选择一张牌
        const playerOrder = this.getPlayerOrderFromCurrent();
        const selectedCards: { playerName: string; card: Card }[] = [];

        for (const p of playerOrder) {
          if (p.isDead) continue;
          if (shownCards.length === 0) break;

          // AI随机选择，人类玩家默认选择第一张（简化处理）
          const selectedIndex = p.isAI ? Math.floor(Math.random() * shownCards.length) : 0;
          const selectedCard = shownCards.splice(selectedIndex, 1)[0];

          // 加入玩家手牌
          p.handCards.push(selectedCard);
          selectedCards.push({ playerName: p.character.name, card: selectedCard });
          console.log(`${p.character.name} 选择了【${selectedCard.suit}${selectedCard.number} ${selectedCard.name}】`);
        }

        // 从牌堆中移除已分配的牌
        this.state.deck = this.state.deck.slice(cardCount);

        // 构建日志消息
        const selectedCardsDesc = selectedCards.map(s => `${s.playerName}获得【${s.card.name}】`).join('、');

        this.actionListeners.forEach(listener => listener({
          action: GameAction.PLAY_CARD,
          playerId: player.id,
          cardId: card.id,
          cardName: card.name,
          logMessage: `${player.character.name} 使用了【五谷丰登】，${selectedCardsDesc}`,
          isEffectResult: true,
        }));

        // 记录牌堆变化
        this.saveDeckState(`${player.character.name}五谷丰登`, this.state.deck);
        return true;

      case SpellCardName.IRON_CHAIN: {
        // 铁索连环：令1-2名角色横置（进入连环状态）或重置（解除连环状态）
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
        this.actionListeners.forEach(listener => listener({
          action: GameAction.PLAY_CARD,
          playerId: player.id,
          cardId: card.id,
          cardName: card.name,
          targetIds: chainTargets.map(t => t.id),
          logMessage: `${player.character.name} 使用【铁索连环】，${effectParts.join('，')}`,
          isEffectResult: true,
        }));
        return true;
      }

      default:
        return false;
    }
  }

  // 执行装备牌效果
  private executeEquipmentCard(player: Player, card: Card): boolean {
    // 将装备放入装备区
    if (!card.equipmentType) return false;

    // 将 EquipmentType 映射到 equipment 对象的属性名
    const equipmentKeyMap: Record<string, keyof Player['equipment']> = {
      'weapon': 'weapon',
      'armor': 'armor',
      'horsePlus': 'horsePlus',
      'horseMinus': 'horseMinus',
    };

    const equipmentKey = equipmentKeyMap[card.equipmentType];
    if (!equipmentKey) return false;

    // 检查是否已经装备了同一张牌（防止重复装备）
    const currentEquipment = player.equipment[equipmentKey];
    if (currentEquipment && currentEquipment.id === card.id) {
      console.log(`${player.character.name} 已经装备了 ${card.name}，无需重复装备`);
      return false;
    }

    // 如果有旧装备，先弃置
    let logMessage: string;
    if (currentEquipment) {
      this.state.discardPile.push(currentEquipment);
      console.log(`${player.character.name} 替换装备：弃置了【${currentEquipment.suit}${currentEquipment.number} ${currentEquipment.name}】，装备了【${card.suit}${card.number} ${card.name}】`);

      // 记录弃牌堆变化
      this.saveDiscardPileState(`${player.character.name}替换装备`, [currentEquipment]);
      logMessage = `${player.character.name} 替换装备：弃置了【${currentEquipment.suit}${currentEquipment.number} ${currentEquipment.name}】，装备了【${card.suit}${card.number} ${card.name}】`;

      // 枭姬（孙尚香）：失去装备区里的一张牌后摸两张牌
      this.triggerXiaoJi(player, '替换装备');
    } else {
      console.log(`${player.character.name} 装备了【${card.suit}${card.number} ${card.name}】`);
      logMessage = `${player.character.name} 装备了【${card.suit}${card.number} ${card.name}】`;
    }

    // 装备新牌
    player.equipment[equipmentKey] = card;

    // 不直接调用监听器，让 executeAction 统一处理
    // 通过设置 logMessage 到 card 对象，让 executeAction 可以获取到
    (card as any).logMessage = logMessage;

    return true;
  }

  // 枭姬（孙尚香）：失去装备区里的一张牌后摸两张牌
  private triggerXiaoJi(player: Player, reason: string): void {
    if (!hasSkill(player, SkillId.XIAOJI)) return;

    const logMessage = `${player.character.name} 发动【枭姬】，摸两张牌`;
    console.log(`${player.character.name} 因${reason}失去装备，${logMessage}`);

    if (this.state.deck.length < 2) {
      this.reshuffleDiscardPile();
    }
    const drawResult = this.cardManager.draw(this.state.deck, Math.min(2, this.state.deck.length));
    player.handCards.push(...drawResult.cards);
    this.state.deck = drawResult.remaining;
    this.saveDeckState(`${player.character.name}枭姬摸牌`, [...drawResult.cards]);
    this.replay.log('skill', {
      playerId: player.id,
      skillId: SkillId.XIAOJI,
      effect: `draw+${drawResult.cards.length}`,
    });

    this.actionListeners.forEach(listener => listener({
      action: GameAction.USE_SKILL,
      playerId: player.id,
      skillId: SkillId.XIAOJI,
      logMessage,
    }));
  }

  // 弃牌阶段
  private handleDiscard(): void {
    const player = this.getCurrentPlayer();
    const maxCards = player.character.hp;

    console.log(`弃牌阶段: ${player.character.name}, 手牌${player.handCards.length}, 上限${maxCards}`);

    // 克己（吕蒙）：本回合未使用或打出过杀，跳过弃牌阶段
    if (hasSkill(player, SkillId.KEJI) && this.attacksThisTurn === 0 && player.handCards.length > maxCards) {
      const logMessage = `${player.character.name} 发动【克己】，本回合未使用过【杀】，跳过弃牌阶段`;
      console.log(logMessage);
      this.actionListeners.forEach(listener => listener({
        action: GameAction.USE_SKILL,
        playerId: player.id,
        skillId: SkillId.KEJI,
        logMessage,
      }));
      this.replay.log('skill', { playerId: player.id, skillId: SkillId.KEJI, effect: 'skip_discard' });
      this.state.phase = GamePhase.TURN_END;
      this.processTurn();
      return;
    }

    if (player.handCards.length > maxCards) {
      const cardsToDiscard = player.handCards.length - maxCards;

      if (player.isAI) {
        console.log(`AI ${player.character.name} 自动弃牌 ${cardsToDiscard} 张`);
        // AI自动弃牌 - 优先弃基本牌
        const sortedCards = [...player.handCards].sort((a, b) => {
          const priority = { [CardType.BASIC]: 0, [CardType.SPELL]: 1, [CardType.EQUIPMENT]: 2 };
          return priority[a.type] - priority[b.type];
        });

        const cardsToRemove = sortedCards.slice(0, cardsToDiscard);
        const discardedCardNames: string[] = [];
        const discardedCards: Card[] = [];
        cardsToRemove.forEach(card => {
          const index = player.handCards.findIndex(c => c.id === card.id);
          if (index !== -1) {
            const removedCard = player.handCards.splice(index, 1)[0];
            this.state.discardPile.push(removedCard);
            discardedCards.push(removedCard);
            discardedCardNames.push(removedCard.name);
            console.log(`${player.character.name} 弃置了 ${removedCard.name}`);
          }
        });

        // 记录弃牌堆变化
        this.saveDiscardPileState(`${player.character.name}弃牌`, discardedCards);

        // 记录回放事件
        this.replay.log('discard', {
          playerId: player.id,
          reason: 'discard_phase',
          cards: discardedCards.map(serializeCard),
        });

        // AI弃牌完成后通知监听器，记录所有弃置的牌
        this.actionListeners.forEach(listener => listener({
          action: GameAction.DISCARD_CARD,
          playerId: player.id,
          cardName: discardedCardNames.join('、'),
        }));

        this.state.phase = GamePhase.TURN_END;
        this.processTurn();
      } else {
        // 人类玩家需要手动弃牌 - 等待玩家操作
        console.log(`${player.character.name} 需要弃置 ${cardsToDiscard} 张牌`);
        // 不自动进入下一阶段，等待玩家点击卡牌弃牌
      }
    } else {
      console.log(`${player.character.name} 不需要弃牌`);
      this.state.phase = GamePhase.TURN_END;
      this.processTurn();
    }
  }

  // 弃牌 - 一次弃一张，检查是否还需要继续弃牌（用于人类玩家）
  discardCards(playerId: string, cardIds: string[]): boolean {
    const player = this.state.players.find(p => p.id === playerId);
    if (!player) return false;

    // @ts-ignore - 保留以备后续使用
    let hasDiscarded = false;

    cardIds.forEach(cardId => {
      const index = player.handCards.findIndex(c => c.id === cardId);
      if (index !== -1) {
        const card = player.handCards.splice(index, 1)[0];
        this.state.discardPile.push(card);
        console.log(`${player.character.name} 弃置了 ${card.name}`);
        hasDiscarded = true;
      }
    });

    // 检查是否还需要弃牌
    const maxCards = player.character.hp;
    if (player.handCards.length <= maxCards) {
      // 弃牌完成，进入回合结束
      this.state.phase = GamePhase.TURN_END;
      this.processTurn();
    }

    return true;
  }

  // 回合结束阶段
  private handleTurnEnd(): void {
    const player = this.getCurrentPlayer();
    console.log(`回合结束: ${player.character.name}`);

    // 检查游戏是否已经结束
    if (this.state.phase === GamePhase.GAME_OVER) {
      console.log('游戏已结束，不再进入下一回合');
      return;
    }

    // 闭月（貂蝉）：结束阶段摸一张牌
    if (hasSkill(player, SkillId.BIYUE) && !player.isDead) {
      if (this.state.deck.length < 1) {
        this.reshuffleDiscardPile();
      }
      const drawResult = this.cardManager.draw(this.state.deck, Math.min(1, this.state.deck.length));
      player.handCards.push(...drawResult.cards);
      this.state.deck = drawResult.remaining;
      this.saveDeckState(`${player.character.name}闭月摸牌`, [...drawResult.cards]);

      const logMessage = `${player.character.name} 发动【闭月】，摸一张牌`;
      console.log(logMessage);
      this.actionListeners.forEach(listener => listener({
        action: GameAction.USE_SKILL,
        playerId: player.id,
        skillId: SkillId.BIYUE,
        logMessage,
      }));
      this.replay.log('skill', {
        playerId: player.id,
        skillId: SkillId.BIYUE,
        effect: 'draw+1',
      });
    }

    // 崩坏（董卓）：回合结束时若体力不是全场最低则失去1点体力
    if (hasSkill(player, SkillId.BENGHUAI) && !player.isDead && player.character.hp > 0) {
      const alivePlayers = this.state.players.filter(p => !p.isDead);
      const minHp = Math.min(...alivePlayers.map(p => p.character.hp));
      if (player.character.hp > minHp) {
        player.character.hp -= 1; // 失去体力（非伤害，不触发伤害技能）
        const logMessage = `${player.character.name} 的【崩坏】触发：体力不是全场最低，失去1点体力，剩余体力: ${player.character.hp}`;
        console.log(logMessage);
        this.actionListeners.forEach(listener => listener({
          action: GameAction.USE_SKILL,
          playerId: player.id,
          skillId: SkillId.BENGHUAI,
          logMessage,
        }));
        this.replay.log('skill', {
          playerId: player.id,
          skillId: SkillId.BENGHUAI,
          effect: 'lose_hp',
          hpAfter: player.character.hp,
        });
        if (player.character.hp <= 0) {
          this.replay.log('dying', { playerId: player.id, reason: 'benghuai' });
          // 标记回合末濒死，濒死结算完成后由 exitDyingPhase 恢复回合流程
          this.pendingTurnEndResume = true;
          this.enterDyingPhase(player.id);
          // AI 的濒死会在 enterDyingPhase 内同步结算（resume 标记已被消费并推进回合）
          if (this.pendingTurnEndResume) {
            // 人类玩家濒死等待自救中，暂停回合结束流程
            return;
          }
          // AI 濒死已同步结算完成（含死亡与获救两种情况）
          if (this.state.phase !== GamePhase.GAME_OVER) {
            this.nextTurn();
          }
          return;
        }
      }
    }

    this.nextTurn();
  }

  // 下一回合
  private nextTurn(): void {
    // 检查游戏是否已经结束
    if (this.state.phase === GamePhase.GAME_OVER) {
      console.log('游戏已结束，不再切换回合');
      return;
    }

    const currentPlayer = this.getCurrentPlayer();
    console.log(`${currentPlayer.character.name} 的回合结束，进入下一回合`);

    do {
      this.state.currentPlayerIndex = (this.state.currentPlayerIndex + 1) % this.state.players.length;
      if (this.state.currentPlayerIndex === 0) {
        this.state.round++;
      }
    } while (this.getCurrentPlayer().isDead);

    const nextPlayer = this.getCurrentPlayer();
    console.log(`下一回合: ${nextPlayer.character.name}`);

    this.state.phase = GamePhase.TURN_START;
    this.processTurn();
  }

  // 结束出牌阶段
  endPlayPhase(playerId: string): boolean {
    const player = this.getCurrentPlayer();
    if (player.id !== playerId) return false;

    this.state.phase = GamePhase.DISCARD;
    this.processTurn();
    return true;
  }

  // 进入濒死阶段
  enterDyingPhase(playerId: string, pendingDraw?: number): void {
    const player = this.state.players.find(p => p.id === playerId);
    if (!player || player.isDead) return;

    console.log(`${player.character.name} 进入濒死阶段，需要使用【桃】或【酒】自救`);

    // 设置濒死状态
    this.state.dyingState = {
      playerId: playerId,
      neededPeaches: 1,      // 需要1个桃
      currentPeaches: 0,     // 已使用0个
      canUseWine: true,      // 可以使用酒自救
      pendingDraw: pendingDraw, // 濒死判定通过后需要摸的牌数（苦肉技能用）
    };

    // 切换到濒死阶段
    this.state.phase = GamePhase.DYING;

    // 通知UI更新
    this.actionListeners.forEach(listener => listener({
      action: GameAction.PLAY_CARD,
      playerId: player.id,
      cardId: '',
      cardName: '濒死',
      targetIds: [player.id],
      isResponse: false,
      logMessage: `${player.character.name} 进入濒死阶段，需要使用【桃】或【酒】自救`,
    }));

    // 如果是AI玩家，自动使用桃或酒
    if (player.isAI) {
      this.handleAIDyingResponse(player);
    }
  }

  // 查找指定类型的卡牌索引（辅助函数）
  private findCardIndexByType(cards: Card[], cardType: 'peach' | 'wine'): number {
    return cards.findIndex(c =>
      c.name === (cardType === 'peach' ? BasicCardName.PEACH : BasicCardName.WINE)
    );
  }

  // 检查是否包含指定类型的卡牌（辅助函数）
  private hasCardOfType(cards: Card[], cardType: 'peach' | 'wine'): boolean {
    return cards.some(c =>
      c.name === (cardType === 'peach' ? BasicCardName.PEACH : BasicCardName.WINE)
    );
  }

  // 处理濒死阶段的响应（使用桃或酒）
  handleDyingResponse(playerId: string, cardType: 'peach' | 'wine'): boolean {
    const player = this.state.players.find(p => p.id === playerId);
    if (!player || !this.state.dyingState) return false;

    // 检查是否是濒死玩家本人
    if (this.state.dyingState.playerId !== playerId) {
      console.log('只有濒死玩家本人可以使用桃或酒自救');
      return false;
    }

    // 检查手牌中是否有对应的牌
    if (!this.hasCardOfType(player.handCards, cardType)) {
      console.log(`${player.character.name} 手牌中没有【${cardType === 'peach' ? '桃' : '酒'}】`);
      return false;
    }

    // 使用牌
    const cardIndex = this.findCardIndexByType(player.handCards, cardType);

    if (cardIndex !== -1) {
      const usedCard = player.handCards.splice(cardIndex, 1)[0];
      this.state.discardPile.push(usedCard);

      // 回复1点体力
      player.character.hp += 1;
      this.state.dyingState.currentPeaches += 1;

      console.log(`${player.character.name} 使用【${usedCard.name}】回复1点体力，当前体力: ${player.character.hp}`);

      // 检查是否脱离濒死状态
      if (player.character.hp > 0) {
        console.log(`${player.character.name} 脱离濒死状态`);
        this.exitDyingPhase();
      }

      return true;
    }

    return false;
  }

  // 检查濒死玩家是否有桃或酒
  checkDyingPlayerHasSaveCard(playerId: string): { hasPeach: boolean; hasWine: boolean } {
    const player = this.state.players.find(p => p.id === playerId);
    if (!player) return { hasPeach: false, hasWine: false };

    const hasPeach = player.handCards.some(card => card.name === BasicCardName.PEACH);
    const hasWine = player.handCards.some(card => card.name === BasicCardName.WINE);

    return { hasPeach, hasWine };
  }

  // 玩家放弃自救（死亡）
  giveUpDying(playerId: string): boolean {
    if (!this.state.dyingState || this.state.dyingState.playerId !== playerId) {
      console.log('当前不在濒死状态或不是该玩家的濒死阶段');
      return false;
    }

    const player = this.state.players.find(p => p.id === playerId);
    if (!player) return false;

    console.log(`${player.character.name} 放弃自救，角色死亡`);

    // 退出濒死阶段，标记为死亡
    this.exitDyingPhase(true);

    return true;
  }

  // 处理AI濒死响应
  private handleAIDyingResponse(player: Player): void {
    if (!this.state.dyingState) return;

    const { hasPeach, hasWine } = this.checkDyingPlayerHasSaveCard(player.id);

    // 优先使用桃，其次使用酒
    if (hasPeach) {
      this.handleDyingResponse(player.id, 'peach');
    } else if (hasWine && this.state.dyingState.canUseWine) {
      this.handleDyingResponse(player.id, 'wine');
    } else {
      // 没有桃或酒，死亡
      console.log(`${player.character.name} 没有【桃】或【酒】，无法自救`);
      this.exitDyingPhase(true); // true 表示死亡
    }
  }

  // 退出濒死阶段
  private exitDyingPhase(playerDied: boolean = false): void {
    const dyingState = this.state.dyingState;
    const dyingPlayerId = dyingState?.playerId;
    const pendingDraw = dyingState?.pendingDraw;
    this.state.dyingState = undefined;

    if (playerDied && dyingPlayerId) {
      const player = this.state.players.find(p => p.id === dyingPlayerId);
      if (player) {
        this.handleDeath(player);
      }
    } else {
      // 脱离濒死，回到出牌阶段
      console.log('濒死阶段结束，回到出牌阶段继续游戏');

      // 切换回出牌阶段
      this.state.phase = GamePhase.PLAY;

      // 如果有延迟摸牌（苦肉技能），执行摸牌
      if (pendingDraw && pendingDraw > 0 && dyingPlayerId) {
        const player = this.state.players.find(p => p.id === dyingPlayerId);
        if (player) {
          console.log(`${player.character.name} 濒死判定通过，执行苦肉的摸${pendingDraw}张牌效果`);
          const drawResult = this.cardManager.draw(this.state.deck, pendingDraw);
          player.handCards.push(...drawResult.cards);

          const drawnCardNames = drawResult.cards.map(c => `【${c.name}】[${c.suit}${c.number}]`).join('、');
          console.log(`${player.character.name} 【苦肉】摸${pendingDraw}张牌: ${drawnCardNames}`);
          console.log(`${player.character.name} 当前手牌数: ${player.handCards.length}`);

          // 通知UI更新
          this.actionListeners.forEach(listener => listener({
            action: GameAction.PLAY_CARD,
            playerId: player.id,
            cardId: '',
            cardName: '苦肉摸牌',
            targetIds: [player.id],
            isResponse: false,
            logMessage: `${player.character.name} 脱离濒死状态，【苦肉】摸${pendingDraw}张牌: ${drawnCardNames}`,
          }));
          // 崩坏回合末濒死结算后恢复回合流程
          this.resumeTurnEndIfNeeded();
          return; // 已经发送了通知，直接返回
        }
      }

      // 通知UI更新
      const player = dyingPlayerId ? this.state.players.find(p => p.id === dyingPlayerId) : undefined;
      if (player) {
        this.actionListeners.forEach(listener => listener({
          action: GameAction.PLAY_CARD,
          playerId: player.id,
          cardId: '',
          cardName: '脱离濒死',
          targetIds: [player.id],
          isResponse: false,
          logMessage: `${player.character.name} 脱离濒死状态，继续出牌阶段`,
        }));
      }
    }

    // 崩坏回合末濒死：结算完成后恢复回合流程（进入下一回合）
    this.resumeTurnEndIfNeeded();
  }

  // 崩坏回合末濒死结算完成后的回合流程恢复
  private resumeTurnEndIfNeeded(): void {
    if (!this.pendingTurnEndResume) return;
    this.pendingTurnEndResume = false;
    if (this.state.phase !== GamePhase.GAME_OVER) {
      this.nextTurn();
    }
  }

  // 失去体力（不是伤害：无来源、不触发受伤技能；苦肉用）
  // pendingDraw：体力降为0进入濒死后，被救回时需要补摸的牌数
  loseHp(playerId: string, amount: number, pendingDraw?: number): void {
    const player = this.state.players.find(p => p.id === playerId);
    if (!player || player.isDead) return;

    player.character.hp -= amount;
    console.log(`${player.character.name} 失去 ${amount} 点体力，剩余体力: ${player.character.hp}`);
    this.replay.log('lose_hp', { playerId, amount, hpAfter: player.character.hp });

    if (player.character.hp <= 0) {
      this.replay.log('dying', { playerId, reason: 'lose_hp' });
      this.enterDyingPhase(player.id, pendingDraw);
      return;
    }

    // 未濒死：直接执行苦肉等技能的补摸效果
    if (pendingDraw && pendingDraw > 0) {
      if (this.state.deck.length < pendingDraw) {
        this.reshuffleDiscardPile();
      }
      const drawResult = this.cardManager.draw(this.state.deck, Math.min(pendingDraw, this.state.deck.length));
      player.handCards.push(...drawResult.cards);
      this.state.deck = drawResult.remaining;
      this.saveDeckState(`${player.character.name}苦肉摸牌`, [...drawResult.cards]);
      this.replay.log('draw', {
        playerId,
        cards: drawResult.cards.map(serializeCard),
        count: drawResult.cards.length,
      });
    }
  }

  dealDamage(fromId: string, toId: string, amount: number, damageType?: 'normal' | 'fire' | 'thunder', sourceCard?: Card): void {
    const fromPlayer = this.state.players.find(p => p.id === fromId);
    const target = this.state.players.find(p => p.id === toId);
    if (!target || target.isDead) return;

    target.character.hp -= amount;

    // 根据伤害类型显示不同日志
    const damageTypeText = damageType === 'fire' ? '火焰' : damageType === 'thunder' ? '雷电' : '';
    console.log(`${target.character.name} 受到 ${amount} 点${damageTypeText}伤害，剩余体力: ${target.character.hp}`);

    // 记录回放事件
    this.replay.log('damage', {
      from: fromId,
      to: toId,
      amount,
      damageType: damageType || 'normal',
      sourceCardId: sourceCard?.id,
      hpAfter: target.character.hp,
    });

    // 如果体力降至0或以下，进入濒死阶段
    if (target.character.hp <= 0) {
      console.log(`${target.character.name} 体力降至0或以下，进入濒死阶段`);
      this.replay.log('dying', { playerId: toId, reason: 'damage' });
      this.enterDyingPhase(target.id);
      return;
    }

    // 受伤后技能（奸雄/反馈/刚烈）：目标存活时触发，防止技能连锁伤害无限递归
    if (this.damageDepth < 3) {
      this.damageDepth++;
      try {
        this.triggerAfterDamageSkills(target, fromPlayer, sourceCard);
      } finally {
        this.damageDepth--;
      }
    }
  }

  // 受伤后触发的技能（奸雄/反馈/刚烈）
  private triggerAfterDamageSkills(target: Player, fromPlayer: Player | undefined, sourceCard: Card | undefined): void {
    // 奸雄（曹操）：受到伤害后获得造成伤害的牌
    if (hasSkill(target, SkillId.JIANXIONG) && sourceCard && !(sourceCard as any).__claimedByJianXiong) {
      (sourceCard as any).__claimedByJianXiong = target.id;
      // 若牌已进入弃牌堆，直接移除并交给曹操；若牌尚在结算中（如AI自动响应），
      // 由 playCard 结束时检查 __claimedByJianXiong 标记交给曹操
      const discardIndex = this.state.discardPile.findIndex(c => c.id === sourceCard.id);
      if (discardIndex !== -1) {
        this.state.discardPile.splice(discardIndex, 1);
        target.handCards.push(sourceCard);
        const logMessage = `${target.character.name} 发动【奸雄】，获得了【${sourceCard.suit}${sourceCard.number} ${sourceCard.name}】`;
        console.log(logMessage);
        this.actionListeners.forEach(listener => listener({
          action: GameAction.USE_SKILL,
          playerId: target.id,
          skillId: SkillId.JIANXIONG,
          logMessage,
        }));
      }
      this.replay.log('skill', {
        playerId: target.id,
        skillId: SkillId.JIANXIONG,
        effect: 'claim_card',
        card: serializeCard(sourceCard),
      });
    }

    // 反馈（司马懿）：受到伤害后获得伤害来源的一张牌（优先随机手牌，其次武器）
    if (hasSkill(target, SkillId.FANKUI) && fromPlayer && !fromPlayer.isDead && fromPlayer.id !== target.id) {
      let stolenCard: Card | undefined;
      let stolenFrom = '手牌';
      if (fromPlayer.handCards.length > 0) {
        const index = Math.floor(Math.random() * fromPlayer.handCards.length);
        stolenCard = fromPlayer.handCards.splice(index, 1)[0];
      } else if (fromPlayer.equipment.weapon) {
        stolenCard = fromPlayer.equipment.weapon;
        fromPlayer.equipment.weapon = undefined;
        stolenFrom = '装备区';
        // 枭姬不触发（反馈是获得而非失去自己的装备）
      }

      if (stolenCard) {
        const newCard = { ...stolenCard, id: GameEngine.generateUniqueCardId() };
        target.handCards.push(newCard);
        const logMessage = `${target.character.name} 发动【反馈】，获得了 ${fromPlayer.character.name} ${stolenFrom}的一张牌`;
        console.log(logMessage);
        this.actionListeners.forEach(listener => listener({
          action: GameAction.USE_SKILL,
          playerId: target.id,
          skillId: SkillId.FANKUI,
          logMessage,
        }));
        // 通知UI播放技能偷牌动画
        this.actionListeners.forEach(listener => listener({
          action: GameAction.SKILL_STEAL_CARD,
          playerId: target.id,
          stolenCard: newCard,
          stolenFromPlayerId: fromPlayer.id,
        }));
        this.replay.log('skill', {
          playerId: target.id,
          skillId: SkillId.FANKUI,
          fromPlayerId: fromPlayer.id,
          card: serializeCard(stolenCard),
        });
      }
    }

    // 刚烈（夏侯惇）：受到伤害后判定，若非红桃则伤害来源弃置两张手牌或受到1点伤害
    if (hasSkill(target, SkillId.GANGLIE) && fromPlayer && !fromPlayer.isDead && fromPlayer.id !== target.id) {
      if (this.state.deck.length === 0) {
        this.reshuffleDiscardPile();
      }
      if (this.state.deck.length === 0) return;

      const judgeCard = this.state.deck.shift()!;
      this.state.discardPile.push(judgeCard);
      const effective = judgeCard.suit !== CardSuit.HEART;
      console.log(`${target.character.name} 发动【刚烈】，判定牌为【${judgeCard.suit}${judgeCard.number}】，${effective ? '判定生效' : '判定失效'}`);

      // 通知UI播放判定动画
      this.actionListeners.forEach(listener => listener({
        action: GameAction.JUDGE,
        playerId: target.id,
        judgeType: 'ganglie',
        judgeCard,
        isEffective: effective,
      }));
      this.replay.log('judge', {
        playerId: target.id,
        judgeType: 'ganglie',
        card: serializeCard(judgeCard),
        effective,
      });

      if (!effective) return;

      if (fromPlayer.handCards.length >= 2) {
        // 伤害来源弃置两张手牌（随机，与弃牌阶段超时自动弃牌策略一致）
        const discardedCards: Card[] = [];
        for (let i = 0; i < 2; i++) {
          const index = Math.floor(Math.random() * fromPlayer.handCards.length);
          const card = fromPlayer.handCards.splice(index, 1)[0];
          this.state.discardPile.push(card);
          discardedCards.push(card);
        }
        this.saveDiscardPileState(`${fromPlayer.character.name}刚烈弃牌`, discardedCards);
        const cardNames = discardedCards.map(c => `【${c.suit}${c.number} ${c.name}】`).join('、');
        const logMessage = `${fromPlayer.character.name} 受【刚烈】影响，弃置了${cardNames}`;
        console.log(logMessage);
        this.actionListeners.forEach(listener => listener({
          action: GameAction.PLAY_CARD,
          playerId: fromPlayer.id,
          cardName: '刚烈弃牌',
          targetIds: [target.id],
          isEffectResult: true,
          logMessage,
        }));
        this.replay.log('discard', {
          playerId: fromPlayer.id,
          reason: 'ganglie',
          cards: discardedCards.map(serializeCard),
        });
      } else {
        // 手牌不足两张，受到夏侯惇造成的1点伤害（可能连锁触发其他技能）
        const logMessage = `${fromPlayer.character.name} 受【刚烈】影响，手牌不足两张，受到1点伤害`;
        console.log(logMessage);
        this.actionListeners.forEach(listener => listener({
          action: GameAction.USE_SKILL,
          playerId: target.id,
          skillId: SkillId.GANGLIE,
          logMessage,
        }));
        this.dealDamage(target.id, fromPlayer.id, 1, 'normal');
      }
    }
  }

  // 造成伤害并检查游戏结束（用于需要立即停止游戏流程的场景）
  dealDamageAndCheckGameOver(fromId: string, toId: string, amount: number): boolean {
    this.dealDamage(fromId, toId, amount);
    // 返回游戏是否结束
    return this.state.phase === GamePhase.GAME_OVER;
  }

  // 回复体力
  heal(playerId: string, amount: number): void {
    const player = this.state.players.find(p => p.id === playerId);
    if (!player || player.isDead) return;

    const oldHp = player.character.hp;
    player.character.hp = Math.min(player.character.hp + amount, player.character.maxHp);
  }

  // 处理死亡
  private handleDeath(player: Player, fromId?: string): void {
    player.isDead = true;
    console.log(`${player.character.name} 阵亡！`);

    // 收集所有弃置的牌
    const discardedCards: Card[] = [...player.handCards];

    // 弃置装备区的装备
    if (player.equipment.weapon) {
      discardedCards.push(player.equipment.weapon);
    }
    if (player.equipment.armor) {
      discardedCards.push(player.equipment.armor);
    }
    if (player.equipment.horsePlus) {
      discardedCards.push(player.equipment.horsePlus);
    }
    if (player.equipment.horseMinus) {
      discardedCards.push(player.equipment.horseMinus);
    }

    // 弃置所有牌
    this.state.discardPile.push(...player.handCards);
    player.handCards = [];

    // 弃置装备区的装备
    if (player.equipment.weapon) {
      this.state.discardPile.push(player.equipment.weapon);
      player.equipment.weapon = undefined;
    }
    if (player.equipment.armor) {
      this.state.discardPile.push(player.equipment.armor);
      player.equipment.armor = undefined;
    }
    if (player.equipment.horsePlus) {
      this.state.discardPile.push(player.equipment.horsePlus);
      player.equipment.horsePlus = undefined;
    }
    if (player.equipment.horseMinus) {
      this.state.discardPile.push(player.equipment.horseMinus);
      player.equipment.horseMinus = undefined;
    }

    // 记录弃牌堆变化
    this.saveDiscardPileState(`${player.character.name}阵亡弃牌`, discardedCards);

    // 检查是否是主公杀死了忠臣
    if (fromId) {
      const fromPlayer = this.state.players.find(p => p.id === fromId);
      if (fromPlayer && fromPlayer.identity === Identity.LORD && player.identity === Identity.LOYALIST) {
        console.log(`${fromPlayer.character.name}(主公) 杀死了 ${player.character.name}(忠臣)，需要弃置所有手牌和装备！`);
        this.discardAllCardsAndEquipment(fromPlayer);
      }
    }

    // 检查游戏结束
    this.checkGameOver();
    // 死亡导致的牌转移记录（弃牌堆收到的牌）
    this.replay.log('discard', {
      playerId: player.id,
      reason: 'death',
      cards: discardedCards.map(serializeCard),
    });
  }

  // 弃置所有手牌和装备（主公杀死忠臣时）
  private discardAllCardsAndEquipment(player: Player): void {
    const discardedCards: Card[] = [];

    // 弃置所有手牌
    if (player.handCards.length > 0) {
      discardedCards.push(...player.handCards);
      this.state.discardPile.push(...player.handCards);
      console.log(`${player.character.name} 弃置了 ${player.handCards.length} 张手牌`);
      player.handCards = [];
    }

    // 弃置所有装备
    if (player.equipment.weapon) {
      discardedCards.push(player.equipment.weapon);
      this.state.discardPile.push(player.equipment.weapon);
      console.log(`${player.character.name} 弃置了武器 ${player.equipment.weapon.name}`);
      player.equipment.weapon = undefined;
    }
    if (player.equipment.armor) {
      discardedCards.push(player.equipment.armor);
      this.state.discardPile.push(player.equipment.armor);
      console.log(`${player.character.name} 弃置了防具 ${player.equipment.armor.name}`);
      player.equipment.armor = undefined;
    }
    if (player.equipment.horsePlus) {
      discardedCards.push(player.equipment.horsePlus);
      this.state.discardPile.push(player.equipment.horsePlus);
      console.log(`${player.character.name} 弃置了+1马 ${player.equipment.horsePlus.name}`);
      player.equipment.horsePlus = undefined;
    }
    if (player.equipment.horseMinus) {
      discardedCards.push(player.equipment.horseMinus);
      this.state.discardPile.push(player.equipment.horseMinus);
      console.log(`${player.character.name} 弃置了-1马 ${player.equipment.horseMinus.name}`);
      player.equipment.horseMinus = undefined;
    }

    // 记录弃牌堆变化
    if (discardedCards.length > 0) {
      this.saveDiscardPileState(`${player.character.name}(主公杀忠臣)弃置所有牌`, discardedCards);

      // 通知前端
      this.actionListeners.forEach(listener => listener({
        action: GameAction.DISCARD_CARD,
        playerId: player.id,
        cardId: '',
        cardName: '主公杀忠臣惩罚',
        targetIds: [],
        logMessage: `${player.character.name}(主公) 杀死忠臣，弃置所有手牌和装备`,
      }));
    }
  }

  // 检查游戏结束
  private checkGameOver(): void {
    const alivePlayers = this.state.players.filter(p => !p.isDead);
    const aliveIdentities = alivePlayers.map(p => p.identity);

    console.log(`检查游戏结束: 存活玩家=${alivePlayers.length}, 存活身份=${aliveIdentities}`);

    // 主公死亡
    const lordPlayer = this.state.players.find(p => p.identity === Identity.LORD);
    const lordDead = lordPlayer?.isDead;

    console.log(`主公=${lordPlayer?.character.name}, isDead=${lordDead}`);

    if (lordDead) {
      console.log('主公死亡，检查胜利者...');
      // 如果内奸是唯一存活的，内奸胜利
      const onlyTraitorAlive = alivePlayers.length === 1 && alivePlayers[0].identity === Identity.TRAITOR;
      if (onlyTraitorAlive) {
        this.state.winner = Identity.TRAITOR;
        console.log('内奸胜利！');
      } else {
        this.state.winner = Identity.REBEL;
        console.log('反贼胜利！');
      }
      this.state.phase = GamePhase.GAME_OVER;
      console.log('游戏结束！');

      // 触发监听器通知 UI 更新
      this.actionListeners.forEach(listener => listener({
        action: GameAction.END_TURN,
        playerId: '',
        logMessage: '游戏结束！',
      }));
    } else if (!aliveIdentities.includes(Identity.REBEL) && !aliveIdentities.includes(Identity.TRAITOR)) {
      // 没有反贼和内奸，只剩主公和忠臣，主公和忠臣胜利
      this.state.winner = Identity.LORD;
      this.state.phase = GamePhase.GAME_OVER;
      console.log('主公和忠臣胜利！');

      // 触发监听器通知 UI 更新
      this.actionListeners.forEach(listener => listener({
        action: GameAction.END_TURN,
        playerId: '',
        logMessage: '主公和忠臣胜利！',
      }));
    } else if (aliveIdentities.length === 2 &&
      aliveIdentities.includes(Identity.LORD) &&
      aliveIdentities.includes(Identity.LOYALIST)) {
      // 只剩主公和忠臣，游戏结束（主公和忠臣胜利）
      this.state.winner = Identity.LORD;
      this.state.phase = GamePhase.GAME_OVER;
      console.log('场上只剩主公和忠臣，游戏结束，主公和忠臣胜利！');

      // 触发监听器通知 UI 更新
      this.actionListeners.forEach(listener => listener({
        action: GameAction.END_TURN,
        playerId: '',
        logMessage: '场上只剩主公和忠臣，主公和忠臣胜利！',
      }));
    }
  }

  // 添加动作监听器
  onAction(listener: (action: ActionRequest) => void): () => void {
    this.actionListeners.push(listener);
    // 返回移除监听器的函数
    return () => {
      const index = this.actionListeners.indexOf(listener);
      if (index !== -1) {
        this.actionListeners.splice(index, 1);
      }
    };
  }

  // 执行动作
  executeAction(action: ActionRequest): boolean {
    // 在执行动作前获取卡牌名称和日志消息（因为执行后卡牌可能从手牌移除）
    let cardName: string | undefined = action.cardName;
    let equipmentLogMessage: string | undefined;
    let isSpellCard = false;
    if (action.action === GameAction.PLAY_CARD && action.cardId && !cardName) {
      const player = this.state.players.find(p => p.id === action.playerId);
      const card = player?.handCards.find(c => c.id === action.cardId);
      cardName = card?.name;
      // 获取装备牌的日志消息（如果有）
      equipmentLogMessage = (card as any)?.logMessage;
      // 检查是否是锦囊牌（需要无懈可击响应的牌）
      isSpellCard = card?.type === CardType.SPELL &&
        card.name !== SpellCardName.NULLIFICATION;
    }

    let success = false;

    switch (action.action) {
      case GameAction.PLAY_CARD:
        if (action.cardId) {
          success = this.playCard(action.playerId, action.cardId, action.targetIds, action.asCardName);
        }
        break;
      case GameAction.USE_SKILL:
        // 主动技能（苦肉等）
        if (action.skillId) {
          success = this.useSkill(action.playerId, action.skillId);
        }
        break;
      case GameAction.END_TURN:
        success = this.endPlayPhase(action.playerId);
        break;
      case GameAction.DISCARD_CARD:
        if (action.cardId) {
          success = this.discardCards(action.playerId, [action.cardId]);
        }
        break;
    }

    if (success) {
      // 对于锦囊牌（需要无懈可击响应的），不在这里发送通知
      // 因为详细日志会在 executeSpellEffect 中发送
      if (!isSpellCard) {
        // 补充 cardName 和日志消息到 action 中
        const actionWithCardName: ActionRequest = {
          ...action,
          cardName: cardName,
          logMessage: action.logMessage || equipmentLogMessage,
        };
        this.actionListeners.forEach(listener => listener(actionWithCardName));
      }
      // 锦囊牌的通知由 executeSpellEffect 统一发送，避免重复
    }

    return success;
  }

  // 处理玩家响应（打出闪等）
  respondToAttack(playerId: string, cardId?: string): boolean {
    const pendingResponse = this.state.pendingResponse;
    if (!pendingResponse) {
      console.log(`respondToAttack 失败: 没有待处理的响应`);
      return false;
    }
    if (pendingResponse.resolved) {
      console.log(`respondToAttack 失败: 响应已解决`);
      return false;
    }
    if (pendingResponse.request.targetPlayerId !== playerId) {
      console.log(`respondToAttack 失败: 玩家ID不匹配 ${playerId} vs ${pendingResponse.request.targetPlayerId}`);
      return false;
    }

    const targetPlayer = this.state.players.find(p => p.id === playerId);
    const sourcePlayer = this.state.players.find(p => p.id === pendingResponse.request.sourcePlayerId);
    if (!targetPlayer || !sourcePlayer) {
      console.log(`respondToAttack 失败: 找不到玩家`);
      return false;
    }

    console.log(`respondToAttack: ${targetPlayer.character.name} ${cardId ? '打出响应牌' : '不响应'}`);

    // 检查是否是多目标响应（南蛮入侵、万箭齐发）
    const isMultiTarget = pendingResponse.multiTargetQueue && pendingResponse.currentTargetIndex !== undefined;

    if (cardId) {
      // 处理八卦阵判定成功的情况
      if (cardId === 'bagua') {
        const logMessage = `${targetPlayer.character.name} 的【八卦阵】判定成功，视为打出【闪】，抵消了【${pendingResponse.request.cardName}】`;
        console.log(logMessage);

        if (isMultiTarget) {
          return this.handleMultiTargetResponse(pendingResponse, targetPlayer.id, cardId, true, logMessage);
        } else {
          pendingResponse.resolved = true;
          pendingResponse.result = true;
          pendingResponse.responseCardId = cardId;

          this.state.pendingResponse = undefined;
          this.state.phase = GamePhase.PLAY;

          this.actionListeners.forEach(listener => listener({
            action: GameAction.PLAY_CARD,
            playerId: targetPlayer.id,
            cardId: cardId,
            cardName: '八卦阵',
            targetIds: [sourcePlayer.id],
            isResponse: true,
            logMessage: logMessage,
          }));

          return true;
        }
      }

      // 玩家打出了响应牌
      const responseCard = targetPlayer.handCards.find(c => c.id === cardId);
      if (!responseCard) {
        return false;
      }

      // 验证响应牌是否正确
      let isValidResponse = false;
      let transformedByLongdan = false; // 龙胆：杀↔闪转换响应
      const isAttackName = responseCard.name === BasicCardName.ATTACK ||
        responseCard.name === BasicCardName.THUNDER_ATTACK ||
        responseCard.name === BasicCardName.FIRE_ATTACK_CARD;
      const hasLongdan = hasSkill(targetPlayer, SkillId.LONGDAN);

      if (pendingResponse.request.responseType === ResponseType.ATTACK) {
        // 南蛮入侵：普通杀、雷杀、火杀都可以响应
        isValidResponse = isAttackName ||
          // 龙胆：闪可当杀响应（南蛮入侵/决斗）
          (hasLongdan && responseCard.name === BasicCardName.DODGE);
        transformedByLongdan = isValidResponse && !isAttackName;
      } else {
        // 其他情况：直接匹配牌名
        const needDodge = pendingResponse.request.responseCardName === BasicCardName.DODGE;
        const needAttack = pendingResponse.request.responseCardName === BasicCardName.ATTACK;
        isValidResponse = responseCard.name === pendingResponse.request.responseCardName ||
          // 龙胆：需要闪时杀可当闪；需要杀时（决斗）闪可当杀
          (hasLongdan && ((needDodge && isAttackName) || (needAttack && responseCard.name === BasicCardName.DODGE)));
        transformedByLongdan = isValidResponse && responseCard.name !== pendingResponse.request.responseCardName;
      }

      if (!isValidResponse) {
        return false;
      }

      // 移除打出的响应牌
      const cardIndex = targetPlayer.handCards.findIndex(c => c.id === cardId);
      if (cardIndex !== -1) {
        const playedCard = targetPlayer.handCards.splice(cardIndex, 1)[0];
        this.state.discardPile.push(playedCard);

        // 记录弃牌堆变化
        this.saveDiscardPileState(`${targetPlayer.character.name}打出响应`, [playedCard]);
      }

      // 龙胆转换响应：记录技能发动（回放用）
      if (transformedByLongdan) {
        this.replay.log('skill', {
          playerId: targetPlayer.id,
          skillId: SkillId.LONGDAN,
          effect: 'transform_response',
          card: serializeCard(responseCard),
          asCardName: pendingResponse.request.responseCardName,
        });
      }

      // 记录响应事件（回放用）
      this.replay.log('respond', {
        playerId: targetPlayer.id,
        card: serializeCard(responseCard),
        to: pendingResponse.request.cardName,
        success: true,
      });

      const logMessage = transformedByLongdan
        ? `${targetPlayer.character.name} 发动【龙胆】，将【${responseCard.suit}${responseCard.number} ${responseCard.name}】当作【${pendingResponse.request.responseCardName}】打出，抵消了【${pendingResponse.request.cardName}】`
        : `${targetPlayer.character.name} 打出了【${responseCard.name}】，抵消了【${pendingResponse.request.cardName}】`;
      console.log(logMessage);

      if (isMultiTarget) {
        // 多目标响应：更新队列并处理下一个目标
        return this.handleMultiTargetResponse(pendingResponse, targetPlayer.id, cardId, true, logMessage);
      } else {
        // 无双（吕布）：目标需连续打出两张【闪】，第一张打出后继续等待第二张
        if ((pendingResponse.request.remainingResponses || 1) > 1) {
          pendingResponse.request.remainingResponses = (pendingResponse.request.remainingResponses || 1) - 1;
          console.log(`【无双】${targetPlayer.character.name} 还需再打出一张【${pendingResponse.request.responseCardName}】`);
          this.replay.log('respond', {
            playerId: targetPlayer.id,
            card: serializeCard(responseCard),
            to: pendingResponse.request.cardName,
            success: true,
            remainingResponses: pendingResponse.request.remainingResponses,
          });
          // 通知 UI（响应未结束，等待下一张闪）
          this.actionListeners.forEach(listener => listener({
            action: GameAction.PLAY_CARD,
            playerId: targetPlayer.id,
            cardId: cardId,
            cardName: responseCard.name,
            targetIds: [sourcePlayer.id],
            isResponse: true,
            logMessage: `【无双】${logMessage}，还需再打出一张【${pendingResponse.request.responseCardName}】`,
          }));
          // 如果目标是AI，继续自动响应第二张
          if (targetPlayer.isAI) {
            setTimeout(() => this.processAIResponse(targetPlayer), GAME_CONFIG.AI.ACTION_DELAY);
          }
          return true;
        }

        // 单目标响应（普通杀）
        pendingResponse.resolved = true;
        pendingResponse.result = true;
        pendingResponse.responseCardId = cardId;

        // 响应成功，不造成伤害，返回出牌阶段
        this.state.pendingResponse = undefined;
        this.state.phase = GamePhase.PLAY;

        // 触发监听器通知 UI 更新（标记为响应动作）
        this.actionListeners.forEach(listener => listener({
          action: GameAction.PLAY_CARD,
          playerId: targetPlayer.id,
          cardId: cardId,
          cardName: responseCard.name,
          targetIds: [sourcePlayer.id],
          isResponse: true,
          logMessage: logMessage,
        }));

        return true;
      }
    } else {
      // 玩家选择不响应
      const damageType = pendingResponse.request.damageType;
      const damageTypeText = damageType === 'fire' ? '火焰' : damageType === 'thunder' ? '雷电' : '';
      const logMessage = `${targetPlayer.character.name} 没有打出【${pendingResponse.request.responseCardName}】，受到${pendingResponse.request.damage}点${damageTypeText}伤害`;
      console.log(logMessage);

      // 造成伤害（带伤害类型）
      this.dealDamage(pendingResponse.request.sourcePlayerId, playerId, pendingResponse.request.damage, damageType);

      // 检查游戏是否已经结束（造成伤害可能导致玩家死亡，进而结束游戏）
      if (this.state.phase === GamePhase.GAME_OVER) {
        console.log('游戏已结束，不继续响应流程');
        return true;
      }

      if (isMultiTarget) {
        // 多目标响应：更新队列并处理下一个目标
        return this.handleMultiTargetResponse(pendingResponse, targetPlayer.id, undefined, false, logMessage);
      } else {
        // 单目标响应（普通杀）
        pendingResponse.resolved = true;
        pendingResponse.result = false;

        // 清除响应状态，返回出牌阶段
        this.state.pendingResponse = undefined;
        this.state.phase = GamePhase.PLAY;

        // 触发监听器通知 UI 更新（标记为响应动作）
        this.actionListeners.forEach(listener => listener({
          action: GameAction.PLAY_CARD,
          playerId: targetPlayer.id,
          cardName: pendingResponse.request.cardName,
          targetIds: [sourcePlayer.id],
          isResponse: true,
          logMessage: logMessage,
        }));

        return true;
      }
    }
  }

  // 处理多目标响应（南蛮入侵、万箭齐发）
  private handleMultiTargetResponse(
    pendingResponse: NonNullable<typeof this.state.pendingResponse>,
    targetPlayerId: string,
    responseCardId: string | undefined,
    result: boolean,
    logMessage: string
  ): boolean {
    if (!pendingResponse.multiTargetQueue || pendingResponse.currentTargetIndex === undefined) {
      return false;
    }

    const currentIndex = pendingResponse.currentTargetIndex;
    const queue = pendingResponse.multiTargetQueue;

    // 更新当前目标的响应状态
    queue[currentIndex].responded = true;
    queue[currentIndex].result = result;
    queue[currentIndex].responseCardId = responseCardId;

    // 触发监听器通知 UI 更新
    const targetPlayer = this.state.players.find(p => p.id === targetPlayerId);
    const sourcePlayer = this.state.players.find(p => p.id === pendingResponse.request.sourcePlayerId);
    if (targetPlayer && sourcePlayer) {
      this.actionListeners.forEach(listener => listener({
        action: GameAction.PLAY_CARD,
        playerId: targetPlayer.id,
        cardId: responseCardId,
        cardName: result ? pendingResponse.request.responseCardName : pendingResponse.request.cardName,
        targetIds: [sourcePlayer.id],
        isResponse: true,
        logMessage: logMessage,
      }));
    }

    // 逐目标结算流程：记录本目标的响应结果
    if (pendingResponse.multiTargetSpellState && targetPlayer) {
      const spellState = pendingResponse.multiTargetSpellState;
      (result ? spellState.respondedNames : spellState.damagedNames).push(targetPlayer.character.name);
    }

    // 检查是否还有下一个目标需要响应
    const nextIndex = currentIndex + 1;
    if (nextIndex < queue.length) {
      // 还有下一个目标
      const nextTargetId = queue[nextIndex].targetPlayerId;
      const nextTarget = this.state.players.find(p => p.id === nextTargetId);

      console.log(`【${pendingResponse.request.cardName}】下一个目标: ${nextTarget?.character.name}`);

      // 更新pendingResponse为下一个目标
      pendingResponse.request.targetPlayerId = nextTargetId;
      pendingResponse.currentTargetIndex = nextIndex;
      pendingResponse.resolved = false;
      pendingResponse.result = false;
      pendingResponse.responseCardId = undefined;

      // 处理下一个目标的响应
      if (nextTarget) {
        if (nextTarget.isAI) {
          setTimeout(() => {
            this.processAIResponse(nextTarget);
          }, GAME_CONFIG.AI.RESPONSE_DELAY);
        } else if (pendingResponse.request.responseType === ResponseType.DODGE &&
                   EquipmentManager.canTriggerBaGua(nextTarget)) {
          // 人类玩家装备八卦阵，触发判定
          console.log(`${nextTarget.character.name} 装备【八卦阵】，触发判定`);
          setTimeout(() => {
            this.triggerBaGuaJudgment(nextTarget);
          }, 800);
        }
      }

      return true;
    } else {
      // 所有目标都已响应，结束多目标响应流程
      console.log(`【${pendingResponse.request.cardName}】所有目标响应完毕`);

      // 检查游戏是否已经结束（多目标响应过程中可能导致玩家死亡）
      if (this.state.phase === GamePhase.GAME_OVER) {
        console.log('游戏已结束，不继续多目标响应流程');
        return true;
      }

      // 逐目标结算流程：本目标响应完毕，继续下一个目标（无懈可击 → 杀/闪）
      if (pendingResponse.multiTargetSpellState) {
        this.advanceMultiTargetSpell(pendingResponse);
        return true;
      }

      this.state.pendingResponse = undefined;
      this.state.phase = GamePhase.PLAY;

      // 触发监听器通知 UI 更新状态
      this.actionListeners.forEach(listener => listener({
        action: GameAction.PLAY_CARD,
        playerId: pendingResponse.request.sourcePlayerId,
        cardId: '',
        cardName: pendingResponse.request.cardName,
        targetIds: [],
        isResponse: false,
        logMessage: `【${pendingResponse.request.cardName}】结算完成`,
      }));

      // 获取使用锦囊牌的玩家
      const sourcePlayer = this.state.players.find(p => p.id === pendingResponse.request.sourcePlayerId);

      // 只有当使用锦囊牌的玩家是人类玩家时，才需要调用processTurn继续游戏流程
      // 如果是AI玩家，AI的出牌循环(playCards)会继续处理，不需要额外调用processTurn
      if (sourcePlayer && !sourcePlayer.isAI) {
        console.log(`【${pendingResponse.request.cardName}】由人类玩家使用，继续游戏流程`);
        this.processTurn();
      } else {
        console.log(`【${pendingResponse.request.cardName}】由AI玩家使用，等待AI出牌循环继续`);
      }

      return true;
    }
  }

  // AI自动响应
  private processAIResponse(targetPlayer: Player): void {
    const pendingResponse = this.state.pendingResponse;
    if (!pendingResponse) return;

    console.log(`AI ${targetPlayer.character.name} 正在考虑是否响应...`);

    // 检查是否需要闪响应，且装备八卦阵
    if (pendingResponse.request.responseCardName === BasicCardName.DODGE &&
        EquipmentManager.canTriggerBaGua(targetPlayer)) {
      console.log(`AI ${targetPlayer.character.name} 装备【八卦阵】，触发判定`);
      setTimeout(() => {
        this.triggerBaGuaJudgment(targetPlayer);
      }, GAME_CONFIG.AI.RESPONSE_DELAY);
      return;
    }

    // AI检查手牌中是否有可以响应的牌
    let responseCard: Card | undefined;
    const aiHasLongdan = hasSkill(targetPlayer, SkillId.LONGDAN);

    if (pendingResponse.request.responseType === ResponseType.ATTACK) {
      // 南蛮入侵：需要打出杀（普通杀、雷杀、火杀都可以）
      responseCard = targetPlayer.handCards.find(c =>
        c.name === BasicCardName.ATTACK ||
        c.name === BasicCardName.THUNDER_ATTACK ||
        c.name === BasicCardName.FIRE_ATTACK_CARD
      ) ||
        // 龙胆：闪可当杀响应（南蛮入侵/决斗）
        (aiHasLongdan
          ? targetPlayer.handCards.find(c => c.name === BasicCardName.DODGE)
          : undefined);
    } else {
      // 其他情况（闪、无懈可击）
      responseCard = targetPlayer.handCards.find(c => c.name === pendingResponse.request.responseCardName) ||
        // 龙胆：需要闪时杀可当闪、需要杀时（决斗）闪可当杀
        (aiHasLongdan && (pendingResponse.request.responseCardName === BasicCardName.DODGE ||
          pendingResponse.request.responseCardName === BasicCardName.ATTACK)
          ? targetPlayer.handCards.find(c =>
            pendingResponse.request.responseCardName === BasicCardName.DODGE
              ? (c.name === BasicCardName.ATTACK || c.name === BasicCardName.THUNDER_ATTACK || c.name === BasicCardName.FIRE_ATTACK_CARD)
              : c.name === BasicCardName.DODGE)
          : undefined);
    }

    if (responseCard) {
      console.log(`AI ${targetPlayer.character.name} 有【${responseCard.name}】，考虑是否打出`);
      // AI有响应牌，80%概率打出
      if (Math.random() < 0.8) {
        setTimeout(() => {
          console.log(`AI ${targetPlayer.character.name} 选择打出【${responseCard?.name}】`);
          // 注意：监听器由 store.respondToAttack 统一处理，避免重复通知
          this.respondToAttack(targetPlayer.id, responseCard?.id);
        }, GAME_CONFIG.AI.ACTION_DELAY);
        return;
      } else {
        console.log(`AI ${targetPlayer.character.name} 选择不打出【${responseCard.name}】`);
        // AI选择不打出响应牌，需要调用respondToAttack来表示不响应
        setTimeout(() => {
          console.log(`AI ${targetPlayer.character.name} 不响应，准备受到伤害`);
          this.respondToAttack(targetPlayer.id);
        }, GAME_CONFIG.AI.ACTION_DELAY);
        return;
      }
    } else {
      console.log(`AI ${targetPlayer.character.name} 没有【${pendingResponse.request.responseCardName}】`);
    }

    // AI不响应或没有响应牌
    setTimeout(() => {
      console.log(`AI ${targetPlayer.character.name} 不响应，准备受到伤害`);
      // 注意：监听器由 store.respondToAttack 统一处理，避免重复通知
      this.respondToAttack(targetPlayer.id);
    }, GAME_CONFIG.AI.ACTION_DELAY);
  }

  /**
   * 触发八卦阵判定
   */
  private triggerBaGuaJudgment(player: Player): void {
    // 使用通用的 performJudgment 方法执行八卦阵判定
    const result = this.performJudgment(player, JudgmentType.BA_GUA);
    
    if (!result) {
      console.log('牌堆已空，无法判定');
      this.respondToAttack(player.id);
      return;
    }

    if (result.success) {
      // 判定成功，视为打出闪
      this.respondToAttack(player.id, 'bagua'); // 使用特殊ID表示八卦阵效果
    } else {
      // 判定失败，继续检查是否有闪
      const dodgeCard = player.handCards.find(c => c.name === BasicCardName.DODGE);
      if (dodgeCard && Math.random() < 0.8) {
        setTimeout(() => {
          console.log(`${player.character.name} 八卦阵判定失败，选择打出【闪】`);
          this.respondToAttack(player.id, dodgeCard.id);
        }, 500);
      } else {
        setTimeout(() => {
          console.log(`${player.character.name} 八卦阵判定失败且无【闪】，受到伤害`);
          this.respondToAttack(player.id);
        }, 500);
      }
    }
  }

  // 获取待处理的响应
  getPendingResponse() {
    return this.state.pendingResponse;
  }

  // 启动决斗流程
  private startDuel(challenger: Player, target: Player): void {
    console.log(`【决斗】${challenger.character.name} 向 ${target.character.name} 发起决斗！`);

    // 创建决斗状态，由目标先出杀
    const duelState: DuelState = {
      challengerId: challenger.id,
      targetId: target.id,
      currentTurnId: target.id, // 目标先出杀
      round: 1,
    };

    // 创建响应请求
    this.state.pendingResponse = {
      request: {
        targetPlayerId: target.id,
        sourcePlayerId: challenger.id,
        cardName: '决斗',
        responseCardName: BasicCardName.ATTACK,
        damage: 1,
        responseType: ResponseType.DUEL,
      },
      resolved: false,
      result: false,
      duelState: duelState,
    };

    // 进入响应阶段
    this.state.phase = GamePhase.RESPONSE;

    // 如果是AI目标，自动响应
    if (target.isAI) {
      this.processDuelResponse(target);
    }
  }

  // 处理决斗响应（打出杀或不响应）
  respondToDuel(playerId: string, cardId?: string): boolean {
    const pendingResponse = this.state.pendingResponse;
    if (!pendingResponse || !pendingResponse.duelState) {
      console.log(`respondToDuel 失败: 没有待处理的决斗响应`);
      return false;
    }
    if (pendingResponse.resolved) {
      console.log(`respondToDuel 失败: 响应已解决`);
      return false;
    }
    if (pendingResponse.request.responseType !== ResponseType.DUEL) {
      console.log(`respondToDuel 失败: 不是决斗响应类型`);
      return false;
    }

    const player = this.state.players.find(p => p.id === playerId);
    const challenger = this.state.players.find(p => p.id === pendingResponse.duelState?.challengerId);
    const target = this.state.players.find(p => p.id === pendingResponse.duelState?.targetId);

    if (!player || !challenger || !target) {
      console.log(`respondToDuel 失败: 找不到玩家`);
      return false;
    }

    const duelState = pendingResponse.duelState;

    // 检查是否是当前该出牌的玩家
    if (duelState.currentTurnId !== playerId) {
      console.log(`respondToDuel 失败: 不是 ${player.character.name} 的回合`);
      return false;
    }

    if (cardId) {
      // 玩家打出了杀
      const attackCard = player.handCards.find(c => c.id === cardId);
      if (!attackCard) {
        console.log(`respondToDuel 失败: 找不到卡牌`);
        return false;
      }

      // 验证是否是杀（普通杀、雷杀、火杀都可以；龙胆可用闪当杀）
      const isValidAttack = attackCard.name === BasicCardName.ATTACK ||
        attackCard.name === BasicCardName.THUNDER_ATTACK ||
        attackCard.name === BasicCardName.FIRE_ATTACK_CARD;
      // 龙胆（赵云）：闪可当杀打出（决斗）
      const transformedByLongdan = !isValidAttack &&
        hasSkill(player, SkillId.LONGDAN) &&
        attackCard.name === BasicCardName.DODGE;

      if (!isValidAttack && !transformedByLongdan) {
        console.log(`respondToDuel 失败: 不是杀牌`);
        return false;
      }

      // 移除打出的杀
      const cardIndex = player.handCards.findIndex(c => c.id === cardId);
      if (cardIndex !== -1) {
        const playedCard = player.handCards.splice(cardIndex, 1)[0];
        this.state.discardPile.push(playedCard);
        this.saveDiscardPileState(`${player.character.name}决斗出杀`, [playedCard]);
      }

      // 龙胆转换响应：记录技能发动（回放用）
      if (transformedByLongdan) {
        this.replay.log('skill', {
          playerId: player.id,
          skillId: SkillId.LONGDAN,
          effect: 'transform_response',
          card: serializeCard(attackCard),
          asCardName: BasicCardName.ATTACK,
        });
      }
      this.replay.log('respond', {
        playerId: player.id,
        card: serializeCard(attackCard),
        to: '决斗',
        success: true,
      });

      const otherPlayer = playerId === challenger.id ? target : challenger;
      const logMessage = transformedByLongdan
        ? `${player.character.name} 发动【龙胆】，将【${attackCard.suit}${attackCard.number} ${attackCard.name}】当作【杀】打出，${otherPlayer.character.name} 需要继续出杀`
        : `${player.character.name} 打出【${attackCard.name}】，${otherPlayer.character.name} 需要继续出杀`;
      console.log(logMessage);

      // 触发监听器通知 UI 更新
      this.actionListeners.forEach(listener => listener({
        action: GameAction.PLAY_CARD,
        playerId: player.id,
        cardId: cardId,
        cardName: attackCard.name,
        targetIds: [otherPlayer.id],
        isResponse: true,
        logMessage: logMessage,
      }));

      // 切换回合到另一方
      duelState.currentTurnId = otherPlayer.id;
      duelState.round++;
      pendingResponse.request.targetPlayerId = otherPlayer.id;

      // 如果另一方是AI，自动响应
      if (otherPlayer.isAI) {
        setTimeout(() => {
          this.processDuelResponse(otherPlayer);
        }, GAME_CONFIG.AI.RESPONSE_DELAY);
      }

      return true;
    } else {
      // 玩家选择不出杀，受到伤害
      const otherPlayer = playerId === challenger.id ? target : challenger;
      const logMessage = `${player.character.name} 没有打出【杀】，受到【决斗】的 1 点伤害`;
      console.log(logMessage);

      // 造成伤害（由对方造成）
      this.dealDamage(otherPlayer.id, playerId, 1);

      // 检查游戏是否已经结束
      if (this.state.phase === GamePhase.GAME_OVER) {
        console.log('游戏已结束，决斗终止');
        return true;
      }

      // 结束决斗
      pendingResponse.resolved = true;
      pendingResponse.result = false;
      this.state.pendingResponse = undefined;
      this.state.phase = GamePhase.PLAY;

      // 触发监听器通知 UI 更新
      this.actionListeners.forEach(listener => listener({
        action: GameAction.PLAY_CARD,
        playerId: player.id,
        cardName: '决斗',
        targetIds: [otherPlayer.id],
        isResponse: true,
        logMessage: logMessage,
      }));

      return true;
    }
  }

  // AI决斗响应处理
  private processDuelResponse(player: Player): void {
    const pendingResponse = this.state.pendingResponse;
    if (!pendingResponse || !pendingResponse.duelState) return;

    console.log(`AI ${player.character.name} 正在考虑是否出杀响应决斗...`);

    // 检查手牌中是否有杀（龙胆：闪可当杀响应决斗）
    const attackCard = player.handCards.find(c =>
      c.name === BasicCardName.ATTACK ||
      c.name === BasicCardName.THUNDER_ATTACK ||
      c.name === BasicCardName.FIRE_ATTACK_CARD
    ) ||
      (hasSkill(player, SkillId.LONGDAN)
        ? player.handCards.find(c => c.name === BasicCardName.DODGE)
        : undefined);

    if (attackCard) {
      // AI有杀，90%概率打出（决斗中通常愿意出杀）
      if (Math.random() < 0.9) {
        setTimeout(() => {
          console.log(`AI ${player.character.name} 选择打出【${attackCard.name}】响应决斗`);
          this.respondToDuel(player.id, attackCard.id);
        }, GAME_CONFIG.AI.ACTION_DELAY);
        return;
      } else {
        console.log(`AI ${player.character.name} 选择不出杀`);
      }
    } else {
      console.log(`AI ${player.character.name} 没有杀`);
    }

    // AI不出杀或没有杀
    setTimeout(() => {
      this.respondToDuel(player.id);
    }, GAME_CONFIG.AI.ACTION_DELAY);
  }

  // AI目标选择展示牌
  private processAIFireAttackTargetSelect(targetPlayer: Player): void {
    const pendingResponse = this.state.pendingResponse;
    if (!pendingResponse || !pendingResponse.fireAttackState) return;

    console.log(`AI ${targetPlayer.character.name} 正在选择展示牌...`);

    // AI策略：优先选择花色较少的牌，降低对方有同花色的概率
    // 统计各花色的牌数
    const suitCounts: Record<string, number> = {};
    targetPlayer.handCards.forEach(card => {
      suitCounts[card.suit] = (suitCounts[card.suit] || 0) + 1;
    });

    // 找到数量最少的花色
    let minCount = Infinity;
    let selectedCard = targetPlayer.handCards[0];

    targetPlayer.handCards.forEach(card => {
      if (suitCounts[card.suit] < minCount) {
        minCount = suitCounts[card.suit];
        selectedCard = card;
      }
    });

    setTimeout(() => {
      console.log(`AI ${targetPlayer.character.name} 选择展示【${selectedCard.name}】`);
      this.handleFireAttackTargetSelect(targetPlayer.id, selectedCard.id);
    }, GAME_CONFIG.AI.ACTION_DELAY);
  }

  // 处理目标选择展示牌
  public handleFireAttackTargetSelect(targetPlayerId: string, cardId: string): boolean {
    const pendingResponse = this.state.pendingResponse;
    if (!pendingResponse || !pendingResponse.fireAttackState) {
      console.log('没有待处理的火攻选择');
      return false;
    }

    const { sourceId, targetId, waitingForTarget } = pendingResponse.fireAttackState;

    // 检查是否是目标玩家
    if (targetPlayerId !== targetId) {
      console.log('不是火攻目标，无法选择');
      return false;
    }

    // 检查是否正在等待目标选择
    if (!waitingForTarget) {
      console.log('火攻不处于等待目标选择阶段');
      return false;
    }

    const targetPlayer = this.state.players.find(p => p.id === targetId);
    const sourcePlayer = this.state.players.find(p => p.id === sourceId);

    if (!targetPlayer || !sourcePlayer) {
      console.log('找不到玩家');
      return false;
    }

    // 找到选择的牌
    const selectedCard = targetPlayer.handCards.find(c => c.id === cardId);
    if (!selectedCard) {
      console.log('找不到选择的牌');
      return false;
    }

    console.log(`${targetPlayer.character.name} 展示了手牌 [${selectedCard.suit}${selectedCard.number} ${selectedCard.name}]`);

    // 检查火攻使用者是否有同花色的手牌
    const sameSuitCards = sourcePlayer.handCards.filter(c => c.suit === selectedCard.suit);

    if (sameSuitCards.length === 0) {
      // 没有同花色手牌，火攻结束
      console.log(`${sourcePlayer.character.name} 没有 ${selectedCard.suit} 花色的手牌，无法造成伤害`);

      // 通知前端
      this.actionListeners.forEach(listener => listener({
        action: GameAction.PLAY_CARD,
        playerId: sourcePlayer.id,
        cardName: '火攻',
        targetIds: [targetId],
        logMessage: `${targetPlayer.character.name} 展示了 [${selectedCard.suit}${selectedCard.number} ${selectedCard.name}]，但 ${sourcePlayer.character.name} 没有同花色手牌`,
        isEffectResult: true,
        fireAttackShownCard: selectedCard,
      }));

      // 清除火攻状态，返回出牌阶段
      this.state.pendingResponse = undefined;
      this.state.phase = GamePhase.PLAY;

      return true;
    }

    // 进入火攻第二阶段：等待火攻使用者弃牌
    pendingResponse.request.targetPlayerId = sourceId;  // 现在轮到火攻使用者响应
    pendingResponse.request.responseCardName = `弃置一张${selectedCard.suit}花色的手牌造成火焰伤害`;
    pendingResponse.request.damage = 1;
    pendingResponse.fireAttackState = {
      sourceId,
      targetId,
      shownCard: selectedCard,
      waitingForTarget: false,  // 不再等待目标
      isSelfFireAttack: pendingResponse.fireAttackState.isSelfFireAttack,  // 保留自己火攻自己的标记
    };

    // 通知前端
    this.actionListeners.forEach(listener => listener({
      action: GameAction.PLAY_CARD,
      playerId: sourcePlayer.id,
      cardName: '火攻',
      targetIds: [targetId],
      logMessage: `${targetPlayer.character.name} 展示了 [${selectedCard.suit}${selectedCard.number} ${selectedCard.name}]，${sourcePlayer.character.name} 可选择弃置同花色手牌造成火焰伤害`,
      isEffectResult: true,
      fireAttackShownCard: selectedCard,
    }));

    // 如果是AI使用，自动选择
    if (sourcePlayer.isAI) {
      this.processAIFireAttackResponse(sourcePlayer, selectedCard.suit);
    } else {
      // 如果是人类使用，通知前端启动计时器
      this.actionListeners.forEach(listener => listener({
        action: GameAction.PLAY_CARD,
        playerId: sourcePlayer.id,
        cardName: '火攻',
        targetIds: [targetId],
        logMessage: `${targetPlayer.character.name} 展示了 [${selectedCard.suit}${selectedCard.number} ${selectedCard.name}]，${sourcePlayer.character.name} 可选择弃置同花色手牌造成火焰伤害`,
        isEffectResult: true,
        fireAttackShownCard: selectedCard,
      } as ActionRequest));
    }

    return true;
  }

  // AI火攻响应（弃置同花色牌）
  private processAIFireAttackResponse(player: Player, requiredSuit: string): void {
    const pendingResponse = this.state.pendingResponse;
    if (!pendingResponse || !pendingResponse.fireAttackState) return;

    console.log(`AI ${player.character.name} 正在考虑是否弃置${requiredSuit}花色的手牌...`);

    // 查找同花色的手牌
    const sameSuitCards = player.handCards.filter(c => c.suit === requiredSuit);

    if (sameSuitCards.length > 0) {
      // AI有同花色牌，80%概率弃置造成伤害
      if (Math.random() < 0.8) {
        const cardToDiscard = sameSuitCards[0];
        setTimeout(() => {
          console.log(`AI ${player.character.name} 弃置了【${cardToDiscard.name}】造成火焰伤害`);
          this.respondToFireAttack(player.id, cardToDiscard.id);
        }, GAME_CONFIG.AI.ACTION_DELAY);
        return;
      } else {
        console.log(`AI ${player.character.name} 选择不弃牌`);
      }
    } else {
      console.log(`AI ${player.character.name} 没有${requiredSuit}花色的手牌`);
    }

    // AI不弃牌
    setTimeout(() => {
      this.respondToFireAttack(player.id);
    }, GAME_CONFIG.AI.ACTION_DELAY);
  }

  // 响应火攻（弃置同花色牌造成火焰伤害）
  public respondToFireAttack(playerId: string, cardId?: string): boolean {
    const pendingResponse = this.state.pendingResponse;
    if (!pendingResponse || !pendingResponse.fireAttackState) {
      console.log('没有待处理的火攻响应');
      return false;
    }

    const { sourceId, targetId, shownCard } = pendingResponse.fireAttackState;
    const player = this.state.players.find(p => p.id === playerId);

    if (!player || player.id !== sourceId) {
      console.log('不是火攻使用者，无法响应');
      return false;
    }

    if (!shownCard) {
      console.log('火攻状态中没有展示牌');
      return false;
    }

    if (cardId) {
      // 弃置指定牌造成火焰伤害
      const cardIndex = player.handCards.findIndex(c => c.id === cardId);
      if (cardIndex === -1) {
        console.log('找不到指定的手牌');
        return false;
      }

      const discardedCard = player.handCards[cardIndex];

      // 检查花色是否匹配
      if (discardedCard.suit !== shownCard.suit) {
        console.log(`弃置的牌花色不匹配，需要${shownCard.suit}，实际${discardedCard.suit}`);
        return false;
      }

      // 弃置牌
      player.handCards.splice(cardIndex, 1);
      this.state.discardPile.push(discardedCard);
      this.saveDiscardPileState(`${player.character.name} 弃置手牌`, [discardedCard]);

      console.log(`${player.character.name} 弃置了【${discardedCard.name}】对 ${this.state.players.find(p => p.id === targetId)?.character.name} 造成1点火焰伤害`);

      // 造成火焰伤害
      this.dealDamage(sourceId, targetId, 1, 'fire');

      // 通知前端
      this.actionListeners.forEach(listener => listener({
        action: GameAction.DISCARD_CARD,
        playerId: player.id,
        cardId: discardedCard.id,
        cardName: discardedCard.name,
        logMessage: `${player.character.name} 弃置了【${discardedCard.suit}${discardedCard.number} ${discardedCard.name}】，对 ${this.state.players.find(p => p.id === targetId)?.character.name} 造成1点火焰伤害`,
      }));
    } else {
      // 不弃牌，不造成伤害
      console.log(`${player.character.name} 选择不弃牌，火攻结束`);
    }

    // 清除火攻状态
    this.state.pendingResponse = undefined;
    this.state.phase = GamePhase.PLAY;

    return true;
  }

  // 火攻无伤害结束（没有同花色手牌时）
  private resolveFireAttackNoDamage(): void {
    const pendingResponse = this.state.pendingResponse;
    if (!pendingResponse || !pendingResponse.fireAttackState) {
      console.log('没有待处理的火攻响应');
      return;
    }

    const { sourceId, targetId, shownCard } = pendingResponse.fireAttackState;
    const player = this.state.players.find(p => p.id === sourceId);
    const target = this.state.players.find(p => p.id === targetId);

    if (player && target && shownCard) {
      console.log(`${player.character.name} 没有 ${shownCard.suit} 花色的手牌，火攻结束，未造成伤害`);

      // 通知前端
      this.actionListeners.forEach(listener => listener({
        action: GameAction.PLAY_CARD,
        playerId: player.id,
        cardName: '火攻',
        logMessage: `${player.character.name} 没有 ${shownCard.suit} 花色的手牌，火攻结束`,
        isEffectResult: true,
      }));
    }

    // 清除火攻状态
    this.state.pendingResponse = undefined;
    this.state.phase = GamePhase.PLAY;
  }

  // AI无懈可击响应处理
  // 进入无懈可击响应阶段：所有持有无懈可击的玩家（含锦囊使用者）同时获得响应机会
  private processAINullificationResponse(sourcePlayer: Player, spellCard: Card): void {
    const pendingResponse = this.state.pendingResponse;
    if (!pendingResponse) return;

    console.log(`${sourcePlayer.character.name} 使用【${spellCard.name}】，进入无懈可击响应阶段`);
    pendingResponse.request.nullifyCount = pendingResponse.request.nullifyCount ?? 0;
    pendingResponse.request.nullifyRound = 0;
    this.state.phase = GamePhase.RESPONSE;
    this.startNullificationRound();
  }

  // 查找场上的锦囊牌对象（用于AI决策）
  private findSpellCardByName(name: string): Card | undefined {
    return this.state.discardPile.find(c => c.name === name) ||
      this.state.players.flatMap(p => p.handCards).find(c => c.name === name);
  }

  // 开启一轮无懈可击响应：所有持有无懈可击的玩家同时获得响应机会
  private startNullificationRound(excludePlayerId?: string): void {
    const pendingResponse = this.state.pendingResponse;
    if (!pendingResponse || pendingResponse.resolved) return;
    const request = pendingResponse.request;
    if (request.responseType !== ResponseType.NULLIFY) return;

    // 轮次递增，用于让上一轮 AI 的延迟决策失效
    const round = (request.nullifyRound ?? 0) + 1;
    request.nullifyRound = round;

    // 本轮可响应的玩家：存活且持有无懈可击（刚打出无懈的玩家不参与本轮反制）
    const pendingIds = this.state.players
      .filter(p => !p.isDead && p.id !== excludePlayerId)
      .filter(p => p.handCards.some(c => c.name === SpellCardName.NULLIFICATION))
      .map(p => p.id);

    request.nullifyPendingIds = pendingIds;
    request.targetPlayerId = ''; // 同时响应，不指向单一玩家
    this.state.phase = GamePhase.RESPONSE;

    // 通知 UI：所有玩家同时进入响应阶段
    this.actionListeners.forEach(listener => listener({
      action: GameAction.RESPONSE,
      playerId: request.sourcePlayerId,
    }));

    if (pendingIds.length === 0) {
      this.finishNullificationChain();
      return;
    }

    // AI 各自延迟后独立决策，本轮中首个打出无懈可击的玩家生效
    pendingIds.forEach(id => {
      const aiPlayer = this.state.players.find(p => p.id === id);
      if (!aiPlayer || !aiPlayer.isAI) return;

      setTimeout(() => {
        const currentPending = this.state.pendingResponse;
        if (!currentPending || currentPending !== pendingResponse || currentPending.resolved) return;
        const currentRequest = currentPending.request;
        // 轮次已变化或该玩家已不在本轮名单，说明本轮已结束
        if (currentRequest.nullifyRound !== round) return;
        if (!currentRequest.nullifyPendingIds?.includes(id)) return;

        const nullificationCard = aiPlayer.handCards.find(c => c.name === SpellCardName.NULLIFICATION);
        if (!nullificationCard) {
          this.declineNullification(id);
          return;
        }

        const sourcePlayer = this.state.players.find(p => p.id === currentRequest.sourcePlayerId);
        const spellCard = this.findSpellCardByName(currentRequest.cardName) ||
          ({ name: currentRequest.cardName, type: CardType.SPELL, suit: '' as CardSuit, number: 0, id: '', description: '', color: CardColor.BLACK } as Card);

        // 偶数层：决策是否抵消锦囊；奇数层：决策是否反无懈
        const nullifyCount = currentRequest.nullifyCount ?? 0;
        const shouldUse = nullifyCount % 2 === 0
          ? this.shouldUseNullification(aiPlayer, sourcePlayer || aiPlayer, spellCard)
          : this.shouldCounterNullification(aiPlayer);

        if (shouldUse) {
          console.log(`AI ${aiPlayer.character.name} 打出【无懈可击】${nullifyCount % 2 === 0 ? `抵消【${currentRequest.cardName}】` : '抵消上一张无懈可击'}`);
          this.respondToNullification(id, nullificationCard.id);
        } else {
          this.declineNullification(id);
        }
      }, GAME_CONFIG.AI.ACTION_DELAY);
    });
    // 人类玩家：等待 UI 响应，8 秒计时超时视为放弃
  }

  // 玩家放弃本轮无懈可击响应
  declineNullification(playerId: string): void {
    const pendingResponse = this.state.pendingResponse;
    if (!pendingResponse || pendingResponse.resolved) return;
    const request = pendingResponse.request;
    if (request.responseType !== ResponseType.NULLIFY) return;

    const pendingIds = request.nullifyPendingIds;
    if (!pendingIds) return;
    const index = pendingIds.indexOf(playerId);
    if (index !== -1) {
      pendingIds.splice(index, 1);
    }

    // 本轮所有玩家都已表态，按连锁层数结算
    if (pendingIds.length === 0) {
      this.finishNullificationChain();
    }
  }

  // 反无懈决策：上一张无懈可击保护了敌人时，尝试让其失效
  private shouldCounterNullification(player: Player): boolean {
    const request = this.state.pendingResponse?.request;
    const target = this.state.players.find(p => p.id === request?.nullifyTargetId);
    if (!request || !target) return false;

    const isAllyOf = (a: Identity, b: Identity): boolean => {
      if ((a === Identity.LORD || a === Identity.LOYALIST) && (b === Identity.LORD || b === Identity.LOYALIST)) return true;
      return a === Identity.REBEL && b === Identity.REBEL;
    };

    if (isAllyOf(player.identity, target.identity)) {
      // 无懈可击保护的是盟友，不去反无懈
      return false;
    }

    console.log(`  ${player.character.name} 考虑反无懈，让【${request.cardName}】对敌人 ${target.character.name} 生效`);
    return Math.random() < 0.5;
  }

  // 无人继续响应，按连锁层数决定锦囊是否生效
  private finishNullificationChain(): void {
    const pendingResponse = this.state.pendingResponse;
    if (!pendingResponse) return;
    const request = pendingResponse.request;
    const nullifyCount = request.nullifyCount ?? 0;

    // 铁索连环：逐目标结算，当前目标的响应结束后继续下一个目标
    if (pendingResponse.ironChainState) {
      this.finishIronChainTarget(pendingResponse, nullifyCount);
      return;
    }

    // 南蛮入侵/万箭齐发：逐目标结算，当前目标被抵消则跳过，否则进入杀/闪响应
    if (pendingResponse.multiTargetSpellState) {
      this.finishMultiTargetNullifyTarget(pendingResponse, nullifyCount);
      return;
    }

    if (nullifyCount % 2 === 1) {
      // 奇数层无懈可击：锦囊牌被抵消
      console.log(`没有玩家继续响应，【${request.cardName}】被无懈可击抵消`);
      let resultMessage = `【${request.cardName}】被无懈可击抵消`;
      // 铁索连环被抵消时，明确目标是否进入连环状态，便于玩家理解结算结果
      if (request.cardName === SpellCardName.IRON_CHAIN && request.nullifyTargetId) {
        const chainTarget = this.state.players.find(p => p.id === request.nullifyTargetId);
        if (chainTarget) {
          resultMessage += chainTarget.isChained
            ? `，${chainTarget.character.name} 保持连环状态`
            : `，${chainTarget.character.name} 不进入连环状态`;
        }
      }
      this.state.pendingResponse = undefined;
      this.state.phase = GamePhase.PLAY;
      this.actionListeners.forEach(listener => listener({
        action: GameAction.PLAY_CARD,
        playerId: request.sourcePlayerId,
        cardId: '',
        cardName: request.cardName,
        targetIds: [],
        isResponse: false,
        logMessage: resultMessage,
      }));

      setTimeout(() => {
        if (this.state.pendingResponse || this.state.phase === GamePhase.GAME_OVER) return;
        const currentPlayer = this.getCurrentPlayer();
        if (!currentPlayer.isAI) {
          this.processTurn();
        }
      }, GAME_CONFIG.AI.ACTION_DELAY);
    } else {
      // 偶数层无懈可击：锦囊牌生效
      console.log(`没有玩家使用无懈可击，【${request.cardName}】生效`);
      this.resolveSpellCardEffect();
    }
  }

  // 判断是否应使用无懈可击
  private shouldUseNullification(player: Player, sourcePlayer: Player, spellCard: Card, targetPlayer?: Player): boolean {
    // 判断是否为盟友（主公和忠臣是盟友，反贼是盟友，内奸独立）
    const isAlly = (identity1: Identity, identity2: Identity): boolean => {
      // 主公和忠臣是盟友
      if ((identity1 === Identity.LORD || identity1 === Identity.LOYALIST) &&
        (identity2 === Identity.LORD || identity2 === Identity.LOYALIST)) {
        return true;
      }
      // 反贼之间是盟友
      if (identity1 === Identity.REBEL && identity2 === Identity.REBEL) {
        return true;
      }
      return false;
    };

    const sourceIsAlly = isAlly(player.identity, sourcePlayer.identity);

    // 锦囊牌的真实目标：优先使用响应请求里记录的实际目标，避免误用使用者
    const pendingRequest = this.state.pendingResponse?.request;
    const actualTarget = this.state.players.find(p => p.id === pendingRequest?.nullifyTargetId) ||
      targetPlayer ||
      this.state.players.find(p => p.id === pendingRequest?.targetPlayerId);

    // 根据锦囊牌类型和盟友关系决定是否使用无懈可击
    switch (spellCard.name) {
      case SpellCardName.DUEL:
        // 决斗：如果是盟友被决斗，使用无懈可击保护
        const duelTarget = actualTarget;
        if (duelTarget) {
          const targetIsAlly = isAlly(player.identity, duelTarget.identity);
          // 保护盟友，阻止对盟友的决斗
          if (targetIsAlly && !sourceIsAlly) {
            console.log(`  ${player.character.name} 考虑保护盟友 ${duelTarget.character.name} 免受决斗`);
            return Math.random() < 0.8; // 80%概率保护盟友
          }
          // 如果是敌人之间的决斗，不干预
          if (!targetIsAlly && !sourceIsAlly) {
            console.log(`  ${player.character.name} 看到敌人内斗，不干预`);
            return false;
          }
        }
        return false;

      case SpellCardName.STEAL:
      case SpellCardName.DISMANTLE:
        // 顺手牵羊、过河拆桥：如果是盟友被针对，使用无懈可击保护
        const stealTarget = actualTarget;
        if (stealTarget) {
          const targetIsAlly = isAlly(player.identity, stealTarget.identity);
          // 保护盟友
          if (targetIsAlly && !sourceIsAlly) {
            console.log(`  ${player.character.name} 考虑保护盟友 ${stealTarget.character.name} 免受${spellCard.name}`);
            return Math.random() < 0.7; // 70%概率保护盟友
          }
          // 如果是敌人被针对，不干预（甚至乐见其成）
          if (!targetIsAlly && !sourceIsAlly) {
            console.log(`  ${player.character.name} 看到敌人互斗，不干预`);
            return false;
          }
        }
        return false;

      case SpellCardName.SAVAGE:
      case SpellCardName.ARCHERY:
        // 南蛮入侵、万箭齐发：AOE伤害
        // 计算会对多少盟友造成伤害
        let allyCount = 0;
        let enemyCount = 0;
        for (const p of this.state.players) {
          if (p.isDead || p.id === sourcePlayer.id) continue;
          if (isAlly(player.identity, p.identity)) {
            allyCount++;
          } else {
            enemyCount++;
          }
        }
        console.log(`  ${player.character.name} 分析AOE：盟友${allyCount}人，敌人${enemyCount}人会受伤`);
        // 如果对盟友伤害大于对敌人伤害，使用无懈可击
        if (allyCount > enemyCount) {
          return Math.random() < 0.6;
        }
        // 如果对自己也有伤害，考虑使用
        if (allyCount > 0 && player.character.hp <= 2) {
          return Math.random() < 0.4; // 体力低时更可能使用
        }
        return false;

      case SpellCardName.DRAW_TWO:
        // 无中生有：敌人获得牌，对自己不利
        if (!sourceIsAlly) {
          console.log(`  ${player.character.name} 考虑阻止敌人使用无中生有`);
          return Math.random() < 0.5; // 50%概率阻止敌人
        }
        return false;

      case SpellCardName.PEACH_GARDEN:
        // 桃园结义：回复体力
        // 计算会对多少敌人回复体力
        let enemyBenefit = 0;
        let allyBenefit = 0;
        for (const p of this.state.players) {
          if (p.isDead) continue;
          if (p.character.hp < p.character.maxHp) {
            if (isAlly(player.identity, p.identity)) {
              allyBenefit++;
            } else {
              enemyBenefit++;
            }
          }
        }
        console.log(`  ${player.character.name} 分析桃园结义：盟友回复${allyBenefit}人，敌人回复${enemyBenefit}人`);
        // 如果敌人受益明显多于盟友，使用无懈可击
        if (enemyBenefit > allyBenefit) {
          return Math.random() < 0.6;
        }
        return false;

      case SpellCardName.IRON_CHAIN:
        // 铁索连环：被连入方会传导属性伤害，风险较大
        if (!actualTarget) {
          return false;
        }
        if (actualTarget.id === player.id) {
          // 自己被连入，大概率抵消
          console.log(`  ${player.character.name} 考虑阻止自己被铁索连环`);
          return Math.random() < 0.85;
        }
        const chainTargetIsAlly = isAlly(player.identity, actualTarget.identity);
        if (chainTargetIsAlly && !sourceIsAlly) {
          // 盟友被连入，较大概率保护
          console.log(`  ${player.character.name} 考虑保护盟友 ${actualTarget.character.name} 免受铁索连环`);
          return Math.random() < 0.7;
        }
        // 敌人被连入则乐见其成
        console.log(`  ${player.character.name} 看到敌人被铁索连环，不干预`);
        return false;

      default:
        // 其他锦囊牌，根据盟友关系简单判断
        if (!sourceIsAlly) {
          console.log(`  ${player.character.name} 考虑阻止敌人的${spellCard.name}`);
          return Math.random() < 0.3; // 30%概率阻止敌人
        }
        return false;
    }
  }

  // 处理无懈可击响应
  respondToNullification(playerId: string, cardId?: string): boolean {
    const pendingResponse = this.state.pendingResponse;
    if (!pendingResponse) {
      console.log(`respondToNullification 失败: 没有待处理的响应`);
      return false;
    }
    if (pendingResponse.resolved) {
      console.log(`respondToNullification 失败: 响应已解决`);
      return false;
    }
    if (pendingResponse.request.responseType !== ResponseType.NULLIFY) {
      console.log(`respondToNullification 失败: 不是无懈可击响应类型`);
      return false;
    }

    const player = this.state.players.find(p => p.id === playerId);
    if (!player) {
      console.log(`respondToNullification 失败: 找不到玩家`);
      return false;
    }

    // 同时响应模型：只有在本轮响应名单中的玩家才能响应
    const pendingIds = pendingResponse.request.nullifyPendingIds;
    if (pendingIds && !pendingIds.includes(player.id)) {
      console.log(`respondToNullification 失败: ${player.character.name} 不在本轮响应名单中`);
      return false;
    }

    if (cardId) {
      // 玩家打出了无懈可击
      const nullificationCard = player.handCards.find(c => c.id === cardId);
      if (!nullificationCard || nullificationCard.name !== SpellCardName.NULLIFICATION) {
        console.log(`respondToNullification 失败: 不是无懈可击牌`);
        return false;
      }

      // 移除打出的无懈可击
      const cardIndex = player.handCards.findIndex(c => c.id === cardId);
      if (cardIndex !== -1) {
        const playedCard = player.handCards.splice(cardIndex, 1)[0];
        this.state.discardPile.push(playedCard);

        // 记录弃牌堆变化
        this.saveDiscardPileState(`${player.character.name}打出无懈可击`, [playedCard]);
      }

      // 连锁响应：记录层数并进入下一轮询问（所有玩家仍可继续反无懈）
      if (pendingResponse.request.nullifyCount !== undefined) {
        pendingResponse.request.nullifyCount += 1;
        pendingResponse.request.nullifyLastPlayerId = player.id;
        const count = pendingResponse.request.nullifyCount;
        const isCounterNullify = count % 2 === 0;

        const chainLog = isCounterNullify
          ? `${player.character.name} 打出【无懈可击】，抵消了上一张【无懈可击】`
          : `${player.character.name} 打出【无懈可击】，抵消了【${pendingResponse.request.cardName}】`;
        console.log(chainLog);

        pendingResponse.result = count % 2 === 1;
        pendingResponse.responseCardId = cardId;

        // 通知 UI 展示打出的无懈可击
        this.actionListeners.forEach(listener => listener({
          action: GameAction.PLAY_CARD,
          playerId: player.id,
          cardId,
          cardName: SpellCardName.NULLIFICATION,
          targetIds: [pendingResponse.request.nullifyTargetId ?? pendingResponse.request.sourcePlayerId],
          isResponse: true,
          logMessage: chainLog,
        }));

        // 结束本轮响应，稍后开启新一轮（刚打出无懈可击的玩家不参与反制）
        pendingResponse.request.nullifyPendingIds = [];
        pendingResponse.request.targetPlayerId = ''; // 暂无人被询问，避免 UI 重复弹出

        setTimeout(() => {
          if (this.state.pendingResponse !== pendingResponse || pendingResponse.resolved) return;
          if (pendingResponse.request.nullifyCount !== count) return;
          this.startNullificationRound(player.id);
        }, GAME_CONFIG.AI.ACTION_DELAY);

        return true;
      }

      const logMessage = `${player.character.name} 打出【无懈可击】，抵消了【${pendingResponse.request.cardName}】`;
      console.log(logMessage);

      pendingResponse.resolved = true;
      pendingResponse.result = true;
      pendingResponse.responseCardId = cardId;

      // 检查是否是延时锦囊牌（兵粮寸断、乐不思蜀、闪电）
      const isDelayedSpell = pendingResponse.request.cardName === '兵粮寸断' ||
        pendingResponse.request.cardName === '乐不思蜀' ||
        pendingResponse.request.cardName === '闪电';

      if (isDelayedSpell) {
        // 延时锦囊牌被无懈可击抵消后，将牌放入弃牌堆并继续处理下一个延时锦囊牌
        const targetPlayer = this.state.players.find(p => p.id === pendingResponse.request.targetPlayerId);
        if (targetPlayer) {
          // 移除延时锦囊牌
          if (pendingResponse.request.cardName === '兵粮寸断' && targetPlayer.delayedSpells.supplyShortage) {
            const card = targetPlayer.delayedSpells.supplyShortage;
            delete targetPlayer.delayedSpells.supplyShortage;
            this.state.discardPile.push(card);
            this.saveDiscardPileState(`${targetPlayer.character.name}的兵粮寸断被无懈可击`, [card]);
          } else if (pendingResponse.request.cardName === '乐不思蜀' && targetPlayer.delayedSpells.indulgence) {
            const card = targetPlayer.delayedSpells.indulgence;
            delete targetPlayer.delayedSpells.indulgence;
            this.state.discardPile.push(card);
            this.saveDiscardPileState(`${targetPlayer.character.name}的乐不思蜀被无懈可击`, [card]);
          } else if (pendingResponse.request.cardName === '闪电' && targetPlayer.delayedSpells.lightning) {
            const card = targetPlayer.delayedSpells.lightning;
            delete targetPlayer.delayedSpells.lightning;
            this.state.discardPile.push(card);
            this.saveDiscardPileState(`${targetPlayer.character.name}的闪电被无懈可击`, [card]);
          }
        }

        // 清除响应状态
        this.state.pendingResponse = undefined;

        // 触发监听器通知 UI 更新
        this.actionListeners.forEach(listener => listener({
          action: GameAction.PLAY_CARD,
          playerId: player.id,
          cardId: cardId,
          cardName: SpellCardName.NULLIFICATION,
          targetIds: [pendingResponse.request.nullifyTargetId ?? pendingResponse.request.targetPlayerId], // 被抵消的锦囊牌的实际目标
          isResponse: true,
          logMessage: logMessage,
        }));

        // 无懈可击展示后延迟 0.8 秒再继续处理下一个延时锦囊牌
        setTimeout(() => {
          // 期间已产生新的响应/结算则不再重复推进
          if (this.state.pendingResponse || this.state.phase === GamePhase.GAME_OVER) return;
          const currentPlayer = this.getCurrentPlayer();
          if (!currentPlayer.isAI) {
            this.processDelayedSpells(currentPlayer);
          }
        }, GAME_CONFIG.AI.ACTION_DELAY);
      } else {
        // 普通锦囊牌，清除响应状态，返回出牌阶段
        this.state.pendingResponse = undefined;
        this.state.phase = GamePhase.PLAY;

        // 触发监听器通知 UI 更新
        this.actionListeners.forEach(listener => listener({
          action: GameAction.PLAY_CARD,
          playerId: player.id,
          cardId: cardId,
          cardName: SpellCardName.NULLIFICATION,
          targetIds: [pendingResponse.request.nullifyTargetId ?? pendingResponse.request.targetPlayerId], // 被抵消的锦囊牌的实际目标
          isResponse: true,
          logMessage: logMessage,
        }));

        // 无懈可击展示后延迟 0.8 秒再继续游戏流程
        setTimeout(() => {
          // 期间已产生新的响应/结算则不再重复推进
          if (this.state.pendingResponse || this.state.phase === GamePhase.GAME_OVER) return;
          const currentPlayer = this.getCurrentPlayer();
          if (!currentPlayer.isAI) {
            this.processTurn();
          }
        }, GAME_CONFIG.AI.ACTION_DELAY);
      }

      return true;
    } else {
      // 连锁响应：当前玩家放弃，从本轮名单移除
      if (pendingResponse.request.nullifyCount !== undefined) {
        console.log(`${player.character.name} 放弃打出无懈可击`);
        this.declineNullification(player.id);
        return true;
      }

      // 延时锦囊等旧流程：玩家选择不响应，检查是否还有其他AI玩家可以打出无懈可击
      if (!pendingResponse) return false;

      const sourcePlayerId = pendingResponse.request.sourcePlayerId;
      const sourcePlayer = this.state.players.find(p => p.id === sourcePlayerId);
      const spellCardName = pendingResponse.request.cardName;

      // 查找锦囊牌对象
      const spellCard = this.state.discardPile.find(c => c.name === spellCardName) ||
        sourcePlayer?.handCards.find(c => c.name === spellCardName);

      if (!sourcePlayer) {
        console.log(`无法找到锦囊牌使用者，直接执行效果`);
        return this.resolveSpellCardEffect();
      }

      // 检查是否还有其他AI玩家有无懈可击
      const otherPlayers = this.state.players.filter(p =>
        p.id !== sourcePlayer.id && !p.isDead && p.isAI && p.id !== playerId
      );
      const playersWithNullification = otherPlayers.filter(player =>
        player.handCards.some(c => c.name === SpellCardName.NULLIFICATION)
      );

      if (playersWithNullification.length > 0) {
        console.log(`人类玩家选择不响应，等待AI玩家决定是否使用无懈可击...`);
        // 延迟后让AI决定是否使用无懈可击
        setTimeout(() => {
          const currentPending = this.state.pendingResponse;
          if (!currentPending || currentPending.resolved) return;
          if (currentPending.request.responseType !== ResponseType.NULLIFY) return;

          for (const aiPlayer of playersWithNullification) {
            const nullificationCard = aiPlayer.handCards.find(
              c => c.name === SpellCardName.NULLIFICATION
            );
            if (!nullificationCard) continue;

            const shouldUse = this.shouldUseNullification(aiPlayer, sourcePlayer,
              spellCard || { name: spellCardName, type: CardType.SPELL, suit: '' as CardSuit, number: 0, id: '', description: '', color: CardColor.BLACK } as Card);

            if (shouldUse) {
              console.log(`AI ${aiPlayer.character.name} 打出【无懈可击】抵消【${spellCardName}】`);
              this.respondToNullification(aiPlayer.id, nullificationCard.id);
              return;
            }
          }

          // 没有AI打出无懈可击，执行锦囊牌效果
          console.log(`没有AI使用无懈可击，【${spellCardName}】生效`);

          // 检查是否是延时锦囊牌
          const isDelayedSpell = spellCardName === '兵粮寸断' ||
            spellCardName === '乐不思蜀' ||
            spellCardName === '闪电';

          if (isDelayedSpell) {
            // 延时锦囊牌，执行判定效果
            const spellEffect = currentPending.request.spellCardEffect;
            if (spellEffect) {
              spellEffect();
            }
            return;
          }

          this.resolveSpellCardEffect();
        }, GAME_CONFIG.AI.ACTION_DELAY);
        return true;
      }

      // 没有其他AI玩家有无懈可击，直接执行锦囊牌效果
      console.log(`没有其他玩家有无懈可击，【${spellCardName}】生效`);

      // 检查是否是延时锦囊牌
      const isDelayedSpell = spellCardName === '兵粮寸断' ||
        spellCardName === '乐不思蜀' ||
        spellCardName === '闪电';

      if (isDelayedSpell) {
        // 延时锦囊牌，执行判定效果
        const spellEffect = pendingResponse.request.spellCardEffect;
        if (spellEffect) {
          spellEffect();
        }
        return true;
      }

      return this.resolveSpellCardEffect();
    }
  }

  // 执行锦囊牌效果（在无懈可击响应后）
  private resolveSpellCardEffect(): boolean {
    const pendingResponse = this.state.pendingResponse;
    if (!pendingResponse || !pendingResponse.request.spellCardEffect) {
      console.log(`resolveSpellCardEffect 失败: 没有待处理的响应或效果函数`);
      return false;
    }

    const cardName = pendingResponse.request.cardName;
    const sourcePlayerId = pendingResponse.request.sourcePlayerId;

    console.log(`【${cardName}】生效`);

    // 执行锦囊牌效果
    pendingResponse.request.spellCardEffect();

    // 检查游戏是否已经结束（锦囊牌效果可能导致玩家死亡，进而结束游戏）
    if (this.state.phase === GamePhase.GAME_OVER) {
      console.log(`【${cardName}】效果执行完成，游戏已结束`);
      return true;
    }

    // 检查是否创建了新的pendingResponse（多目标锦囊牌、决斗或火攻的情况）
    // 如果是多目标锦囊牌，startMultiTargetResponse会创建新的pendingResponse
    // 如果是决斗，startDuel会创建新的pendingResponse（包含duelState）
    // 如果是火攻，executeSpellEffect会创建新的pendingResponse（包含fireAttackState）
    if (this.state.pendingResponse && (this.state.pendingResponse.multiTargetQueue || this.state.pendingResponse.duelState || this.state.pendingResponse.fireAttackState)) {
      console.log(`【${cardName}】需要继续响应流程`);
      // 不清除pendingResponse，不设置phase为PLAY，不触发监听器
      // 响应流程会自行处理
      return true;
    }

    pendingResponse.resolved = true;
    pendingResponse.result = false;

    // 清除响应状态，返回出牌阶段
    this.state.pendingResponse = undefined;
    this.state.phase = GamePhase.PLAY;

    // 触发监听器通知 UI 更新状态
    this.actionListeners.forEach(listener => listener({
      action: GameAction.PLAY_CARD,
      playerId: sourcePlayerId,
      cardId: '',
      cardName: cardName,
      targetIds: [],
      isResponse: false,
      logMessage: `【${cardName}】生效`,
    }));

    // 检查使用锦囊牌的玩家是否仍然是当前回合玩家
    // 如果回合已经进行到下一个玩家，不应该再调用 processTurn()
    const currentPlayer = this.getCurrentPlayer();
    if (currentPlayer.id !== sourcePlayerId) {
      console.log(`【${cardName}】效果执行完成，但回合已进行到 ${currentPlayer.character.name}，不继续流程`);
      return true;
    }

    // 只有当当前玩家不是AI时才继续游戏流程
    // （AI使用锦囊牌时，AI的出牌循环会继续处理）
    if (!currentPlayer.isAI) {
      this.processTurn();
    }

    return true;
  }
}
