import { Player, Skill } from '../types/game';

// 技能ID常量（引擎钩子按ID查询，效果在 GameEngine 中实现）
export const SkillId = {
  // 魏国
  JIANXIONG: 'jianxiong',   // 奸雄：受到伤害后获得造成伤害的牌
  FANKUI: 'fankui',         // 反馈：受到伤害后获得伤害来源的一张牌
  WANSHA: 'wansha',         // 完杀（预留）
  GANGLIE: 'ganglie',       // 刚烈：受到伤害后判定，非红桃则伤害来源弃两牌或受1点伤害
  TUXI: 'tuxi',             // 突袭：摸牌阶段改为获得两名其他玩家各一张手牌
  // 蜀国
  WUSHENG: 'wusheng',       // 武圣：红色牌可当【杀】使用
  LONGDAN: 'longdan',       // 龙胆：【杀】可当【闪】使用，【闪】可当【杀】使用
  PAOXIAO: 'paoxiao',       // 咆哮：出牌阶段可以使用任意张【杀】
  KONGCHENG: 'kongcheng',   // 空城：没有手牌时不能成为【杀】和【决斗】的目标
  MASHU: 'mashu',           // 马术：锁定技，你计算与其他角色的距离-1
  // 吴国
  ZHIHENG: 'zhiheng',       // 制衡（预留）
  YINGZI: 'yingzi',         // 英姿：摸牌阶段多摸一张牌
  KEJI: 'keji',             // 克己：若本回合未使用【杀】，可跳过弃牌阶段
  KUROU: 'kurou',           // 苦肉：出牌阶段可失去1点体力摸两张牌
  GUOSE: 'guose',           // 国色：红桃牌可当【乐不思蜀】使用
  XIAOJI: 'xiaoji',         // 枭姬：失去装备区里的一张牌时摸两张牌
  QIANXUN: 'qianxun',       // 谦逊：不能成为【顺手牵羊】和【乐不思蜀】的目标
  // 群雄
  WUSHUANG: 'wushuang',     // 无双：你使用【杀】时目标需连续打出两张【闪】
  BENGHUAI: 'benghuai',    // 崩坏：回合结束时若体力不是全场最低则失去1点体力
  LIJIAN: 'lijian',         // 离间：出牌阶段限一次，弃一张牌令两名男性角色决斗
  BIYUE: 'biyue',           // 闭月：结束阶段摸一张牌
} as const;

// 技能数据定义
export const SKILLS: Record<string, Skill> = {
  [SkillId.JIANXIONG]: {
    id: SkillId.JIANXIONG,
    name: '奸雄',
    description: '受到伤害后，你可以获得造成此伤害的牌',
  },
  [SkillId.FANKUI]: {
    id: SkillId.FANKUI,
    name: '反馈',
    description: '受到伤害后，你可以获得伤害来源的一张牌',
  },
  [SkillId.GANGLIE]: {
    id: SkillId.GANGLIE,
    name: '刚烈',
    description: '受到伤害后可判定，若非红桃则伤害来源需弃置两张手牌或受到你造成的1点伤害',
  },
  [SkillId.TUXI]: {
    id: SkillId.TUXI,
    name: '突袭',
    description: '摸牌阶段，你可以改为获得两名其他玩家各一张手牌',
  },
  [SkillId.WUSHENG]: {
    id: SkillId.WUSHENG,
    name: '武圣',
    description: '你可以将一张红色牌当【杀】使用',
  },
  [SkillId.LONGDAN]: {
    id: SkillId.LONGDAN,
    name: '龙胆',
    description: '你可以将【杀】当【闪】、【闪】当【杀】使用或打出',
  },
  [SkillId.PAOXIAO]: {
    id: SkillId.PAOXIAO,
    name: '咆哮',
    description: '锁定技，出牌阶段你可以使用任意张【杀】',
  },
  [SkillId.KONGCHENG]: {
    id: SkillId.KONGCHENG,
    name: '空城',
    description: '锁定技，没有手牌时你不能成为【杀】和【决斗】的目标',
  },
  [SkillId.MASHU]: {
    id: SkillId.MASHU,
    name: '马术',
    description: '锁定技，你计算与其他角色的距离-1',
  },
  [SkillId.YINGZI]: {
    id: SkillId.YINGZI,
    name: '英姿',
    description: '锁定技，摸牌阶段你多摸一张牌',
  },
  [SkillId.KEJI]: {
    id: SkillId.KEJI,
    name: '克己',
    description: '若你在本回合未使用或打出过【杀】，可跳过弃牌阶段',
  },
  [SkillId.KUROU]: {
    id: SkillId.KUROU,
    name: '苦肉',
    description: '出牌阶段，你可以失去1点体力，摸两张牌',
  },
  [SkillId.GUOSE]: {
    id: SkillId.GUOSE,
    name: '国色',
    description: '你可以将一张红桃牌当【乐不思蜀】使用',
  },
  [SkillId.XIAOJI]: {
    id: SkillId.XIAOJI,
    name: '枭姬',
    description: '当你失去装备区里的一张牌后，你可以摸两张牌',
  },
  [SkillId.QIANXUN]: {
    id: SkillId.QIANXUN,
    name: '谦逊',
    description: '锁定技，你不能成为【顺手牵羊】和【乐不思蜀】的目标',
  },
  [SkillId.WUSHUANG]: {
    id: SkillId.WUSHUANG,
    name: '无双',
    description: '锁定技，你使用【杀】时，目标需连续打出两张【闪】',
  },
  [SkillId.BENGHUAI]: {
    id: SkillId.BENGHUAI,
    name: '崩坏',
    description: '锁定技，回合结束阶段结束时，若你的体力不是全场最低，你失去1点体力',
  },
  [SkillId.LIJIAN]: {
    id: SkillId.LIJIAN,
    name: '离间',
    description: '出牌阶段限一次，你可以弃置一张牌并选择两名男性角色，视为其中一名男性角色对另一名男性角色使用一张【决斗】',
  },
  [SkillId.BIYUE]: {
    id: SkillId.BIYUE,
    name: '闭月',
    description: '结束阶段开始时，你可以摸一张牌',
  },
};

// 判断玩家是否拥有指定技能
export function hasSkill(player: Player | undefined, skillId: string): boolean {
  if (!player) return false;
  return player.character.skills.some(s => s.id === skillId);
}
