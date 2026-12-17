// 卡牌类型
export enum CardType {
  BASIC = 'basic',       // 基本牌
  EQUIPMENT = 'equipment', // 装备牌
  SPELL = 'spell',       // 锦囊牌
}

// 卡牌花色
export enum CardSuit {
  SPADE = '♠',    // 黑桃
  HEART = '♥',    // 红桃
  CLUB = '♣',     // 梅花
  DIAMOND = '♦',  // 方块
}

// 卡牌颜色
export enum CardColor {
  RED = 'red',
  BLACK = 'black',
}

// 基本牌名称
export enum BasicCardName {
  ATTACK = '杀',
  THUNDER_ATTACK = '雷杀',
  FIRE_ATTACK_CARD = '火杀',
  DODGE = '闪',
  PEACH = '桃',
  WINE = '酒',
}

// 锦囊牌名称
export enum SpellCardName {
  DUEL = '决斗',
  FIRE_ATTACK = '火攻',
  STEAL = '顺手牵羊',
  DISMANTLE = '过河拆桥',
  PEACH_GARDEN = '桃园结义',
  ARCHERY = '万箭齐发',
  SAVAGE = '南蛮入侵',
  DRAW_TWO = '无中生有',
  NULLIFICATION = '无懈可击',
  GRAIN = '五谷丰登',
  IRON_CHAIN = '铁索连环',
  // 延时锦囊牌
  INDULGENCE = '乐不思蜀',
  SUPPLY_SHORTAGE = '兵粮寸断',
  LIGHTNING = '闪电',
}

// 装备类型
export enum EquipmentType {
  WEAPON = 'weapon',
  ARMOR = 'armor',
  HORSE_PLUS = 'horsePlus',
  HORSE_MINUS = 'horseMinus',
}

// 卡牌接口
export interface Card {
  id: string;
  name: string;
  type: CardType;
  suit: CardSuit;
  number: number;
  color: CardColor;
  description: string;
  equipmentType?: EquipmentType;
  range?: number;
}

// 身份
export enum Identity {
  LORD = 'lord',       // 主公
  LOYALIST = 'loyalist', // 忠臣
  REBEL = 'rebel',     // 反贼
  TRAITOR = 'traitor', // 内奸
}

// 性别
export enum Gender {
  MALE = 'male',
  FEMALE = 'female',
}

// 势力
export enum Kingdom {
  WEI = '魏',
  SHU = '蜀',
  WU = '吴',
  QUN = '群',
}

// 技能接口（轻量数据定义，效果由 GameEngine 钩子实现）
export interface Skill {
  id: string;
  name: string;
  description: string;
}

// 角色接口
export interface Character {
  id: string;
  name: string;
  kingdom: Kingdom;
  gender: Gender;
  maxHp: number;
  hp: number;
  avatar: string;
  skills: Skill[];
}

// 延时锦囊牌区域
export interface DelayedSpellZone {
  indulgence?: Card;  // 乐不思蜀
  supplyShortage?: Card;  // 兵粮寸断
  lightning?: Card;  // 闪电
}

// 玩家接口
export interface Player {
  id: string;
  character: Character;
  identity: Identity;
  handCards: Card[];
  equipment: {
    weapon?: Card;
    armor?: Card;
    horsePlus?: Card;
    horseMinus?: Card;
  };
  delayedSpells: DelayedSpellZone;  // 延时锦囊牌区域
  isDead: boolean;
  isAI: boolean;
  isChained?: boolean;              // 是否处于连环状态（铁索连环）
}

// 游戏阶段
export enum GamePhase {
  GAME_START = 'game_start',
  TURN_START = 'turn_start',
  JUDGMENT = 'judgment',
  DRAW = 'draw',
  PLAY = 'play',
  RESPONSE = 'response',  // 响应阶段（如打出闪响应杀）
  DISCARD = 'discard',
  TURN_END = 'turn_end',
  DYING = 'dying',        // 濒死阶段（体力降至0时进入）
  GAME_OVER = 'game_over',
}

// 响应类型
export enum ResponseType {
  DODGE = 'dodge',           // 需要出闪响应（如杀）
  ATTACK = 'attack',         // 需要出杀响应（如南蛮入侵）
  NULLIFY = 'nullify',       // 可以被无懈可击响应（锦囊牌）
  DUEL = 'duel',             // 决斗响应（双方轮流出杀）
  FIRE_ATTACK = 'fire_attack', // 火攻响应（弃置同花色牌）
}

// 响应请求（用于杀、决斗等需要响应的牌）
export interface ResponseRequest {
  targetPlayerId: string;      // 需要响应的玩家
  sourcePlayerId: string;      // 发起请求的玩家
  cardName: string;            // 需要响应的牌名（如"杀"）
  responseCardName: string;    // 可以打出的响应牌名（如"闪"）
  damage: number;              // 不响应时受到的伤害
  timeout?: number;            // 响应超时时间（毫秒）
  responseType?: ResponseType; // 响应类型
  nullifyTargetId?: string;    // 无懈可击所抵消锦囊牌的实际目标（仅用于UI展示"使用者 → 目标"）
  nullifyCount?: number;       // 无懈可击连锁层数（偶数表示锦囊将生效，奇数表示锦囊将被抵消）
  nullifyRound?: number;       // 当前响应轮次（每次有人打出无懈可击后开启新一轮）
  nullifyPendingIds?: string[]; // 本轮仍可获得响应机会（持有无懈可击且尚未表态）的玩家
  nullifyLastPlayerId?: string; // 最近打出无懈可击的玩家
  spellCardEffect?: () => void; // 锦囊牌效果（用于无懈可击抵消后执行）
  damageType?: 'normal' | 'fire' | 'thunder'; // 伤害类型
  remainingResponses?: number; // 还需打出的响应牌数量（无双：吕布要求连续两张闪）
}

// 多目标响应队列项（用于南蛮入侵、万箭齐发等）
export interface MultiTargetResponseQueueItem {
  targetPlayerId: string;
  responded: boolean;
  result: boolean;
  responseCardId?: string;
}

// 决斗响应状态
export interface DuelState {
  challengerId: string;        // 决斗发起者ID
  targetId: string;            // 决斗目标ID
  currentTurnId: string;       // 当前需要出杀的玩家ID
  round: number;               // 决斗轮数
}

// 火攻状态
export interface FireAttackState {
  sourceId: string;            // 火攻使用者ID
  targetId: string;            // 火攻目标ID
  shownCard?: Card;            // 目标展示的手牌（选择后填充）
  noSameSuit?: boolean;        // 是否没有同花色手牌（用于提示）
  waitingForTarget?: boolean;  // 是否正在等待目标选择展示牌
  isSelfFireAttack?: boolean;  // 是否是自己火攻自己
}

// 铁索连环逐目标结算状态（每个目标各有无懈可击响应时机）
export interface IronChainState {
  sourcePlayerId: string;      // 使用者ID
  card: Card;                  // 铁索连环牌（后续目标响应时复用牌名/ID）
  targetIds: string[];         // 目标ID，已按座位顺序排序
  currentIndex: number;        // 当前结算的目标索引
  chainedNames: string[];      // 进入连环状态的角色名
  unchainedNames: string[];    // 解除连环状态的角色名
  nullifiedNames: string[];    // 被无懈可击抵消的目标角色名
}

// 南蛮入侵/万箭齐发逐目标结算状态（每个目标各有无懈可击与杀/闪响应时机）
export interface MultiTargetSpellState {
  sourcePlayerId: string;      // 使用者ID
  card: Card;                  // 南蛮入侵/万箭齐发牌
  targetIds: string[];         // 目标ID，已按座位顺序排序
  currentIndex: number;        // 当前结算的目标索引
  respondedNames: string[];    // 成功打出杀/闪的目标角色名
  damagedNames: string[];      // 未响应受到伤害的目标角色名
  nullifiedNames: string[];    // 被无懈可击抵消的目标角色名
}

// 待处理的响应
export interface PendingResponse {
  request: ResponseRequest;
  resolved: boolean;
  result: boolean;             // 是否成功响应
  responseCardId?: string;     // 打出的响应牌ID
  // 多目标响应相关字段（用于南蛮入侵、万箭齐发）
  multiTargetQueue?: MultiTargetResponseQueueItem[];  // 响应队列
  currentTargetIndex?: number;  // 当前响应目标索引
  sourcePlayerId?: string;      // 锦囊牌来源玩家ID（用于伤害计算）
  // 决斗相关字段
  duelState?: DuelState;        // 决斗状态
  // 火攻相关字段
  fireAttackState?: FireAttackState;  // 火攻状态
  // 铁索连环逐目标结算状态
  ironChainState?: IronChainState;
  // 南蛮入侵/万箭齐发逐目标结算状态
  multiTargetSpellState?: MultiTargetSpellState;
  // 造成此响应所对应伤害的源牌（奸雄：受到伤害后获得此牌）
  sourceCard?: Card;
}

// 濒死状态
export interface DyingState {
  playerId: string;           // 濒死玩家ID
  neededPeaches: number;      // 需要的桃数量（通常为1）
  currentPeaches: number;     // 已使用的桃数量
  canUseWine: boolean;        // 是否可以使用酒（黄盖苦肉时可以使用酒自救）
  pendingDraw?: number;       // 濒死判定通过后需要摸的牌数（苦肉技能用）
}

// 游戏状态
export interface GameState {
  players: Player[];
  currentPlayerIndex: number;
  phase: GamePhase;
  deck: Card[];
  discardPile: Card[];
  round: number;
  winner?: Identity;
  pendingResponse?: PendingResponse;  // 待处理的响应
  dyingState?: DyingState;            // 濒死状态
}

// 游戏动作
export enum GameAction {
  PLAY_CARD = 'play_card',
  USE_SKILL = 'use_skill',
  DISCARD_CARD = 'discard_card',
  END_TURN = 'end_turn',
  JUDGE = 'judge',
  SKILL_STEAL_CARD = 'skill_steal_card', // 技能获得手牌（如反馈）
  RESPONSE = 'response', // 响应阶段内部流转（用于刷新UI，不产生日志）
}

// 动作请求
export interface ActionRequest {
  action: GameAction;
  playerId: string;
  cardId?: string;
  cardName?: string; // 用于动画显示
  asCardName?: string; // 技能转换出牌：将手牌当作此牌名使用（武圣/龙胆/国色）
  skillId?: string;
  targetIds?: string[];
  isResponse?: boolean; // 标记是否是响应动作（如打出闪），不触发动画
  logMessage?: string; // 用于游戏记录的日志消息
  isEffectResult?: boolean; // 标记是否是锦囊牌效果执行后的结果通知，避免重复记录日志
  // 结构化结算标记：UI 依据字段（而非日志文案）决定牌桌展示生命周期
  spellTargetResolvedId?: string; // 多目标锦囊中该目标的本轮结算已完成
  spellFinished?: boolean; // 多目标锦囊整体结算完成
  spellNullified?: boolean; // 本次结算结果为被无懈可击抵消
  spellEffective?: boolean; // 本次结算结果为锦囊生效
  // 判定相关字段
  judgeType?: string; // 判定类型：'supply_shortage' | 'indulgence' | 'lightning'
  judgeCard?: Card; // 判定牌
  isEffective?: boolean; // 判定是否生效
  // 火攻相关字段
  fireAttackShownCard?: Card; // 火攻时目标展示的牌
  // 技能偷牌相关字段
  stolenCard?: Card; // 被偷走的牌
  stolenFromPlayerId?: string; // 被偷牌的玩家ID
  // 弃置的牌（用于牌桌展示）
  discardedCards?: Card[];
}
