import React from 'react';
import './SkinShowcase.css';

/** 整卡技能：技能名 + 技能描述 */
interface LegendSkill {
  name: string;
  text: string;
}

/** 整卡叠加布局：按每张生成图的空白区域逐一微调（百分比基于卡面，勾玉尺寸为 px） */
interface LegendSkinCard {
  id: string;
  src: string;
  /** 武将名，写入左侧竖向名牌 */
  name: string;
  /** 皮肤名，写入卡下说明区 */
  skinName: string;
  kingdom: string;
  kingdomClass: 'kingdom-wei' | 'kingdom-shu' | 'kingdom-wu' | 'kingdom-qun';
  label: string;
  desc: string;
  hp: number;
  /** 左上云纹横栏上的势力书法大字中心（%）与字号（px） */
  crest: { left: number; top: number; size: number };
  plaque: { left: number; top: number; width: number; height: number; nameSize: number };
  /** 金色勾玉：centers 为各颗中心的 X 百分比（同体力统一），centerY 为统一中心 Y 百分比 */
  gems: { centers: number[]; centerY: number; size: number };
  panel: { left: number; top: number; width: number; height: number };
  /** 双技能时使用更紧凑的字号 */
  dense?: boolean;
  /** 面板较矮时进一步收紧字号与间距 */
  compact?: boolean;
  skills: LegendSkill[];
}

/**
 * 三国杀手游风格皮肤（整卡）数据。
 * 五张卡共用同一套卡框结构（深色云纹金边卡框、顶部云纹横栏、左侧空白竖排名牌槽、
 * 底部空白羊皮纸技能面板），人物统一为近景半身厚涂；
 * 势力书法字、竖排名牌、金色勾玉与技能面板全部由 CSS 叠加渲染，图片本身不含文字。
 */
const SKIN_CARDS: LegendSkinCard[] = [
  {
    id: 'sgs-caocao',
    src: '/ui/card/skins/sgs_card_caocao.jpg',
    name: '曹操',
    skinName: '魏武霸业',
    kingdom: '魏',
    kingdomClass: 'kingdom-wei',
    label: '魏 · 曹操 · 4 体力',
    desc: '深色云纹金边卡框，玄紫重袍配黑裘金冠，曹操按剑而立，冷蓝魏旗与宫阙暗影衬出森严霸气。',
    hp: 4,
    crest: { left: 10.0, top: 6.7, size: 48 },
    plaque: { left: 8.0, top: 11.5, width: 13.2, height: 59.5, nameSize: 23 },
    gems: { centers: [42, 53, 64, 75], centerY: 6.2, size: 27 },
    panel: { left: 8.6, top: 71.6, width: 82.9, height: 23.8 },
    skills: [{ name: '奸雄', text: '受到伤害后，你可以获得造成此伤害的牌。' }],
  },
  {
    id: 'caocao-emperor',
    src: '/ui/card/skins/sgs_card_caocao_emperor.jpg',
    name: '曹操',
    skinName: '帝王风',
    kingdom: '魏',
    kingdomClass: 'kingdom-wei',
    label: '魏 · 曹操 · 4 体力',
    desc: '深色云纹金边卡框，紫金王袍配黑裘帝冠，曹操伸手示意，魏蓝云纹旗与宫阙夕云尽显帝王威仪。',
    hp: 4,
    crest: { left: 9.0, top: 6.0, size: 44 },
    plaque: { left: 2.9, top: 11.5, width: 13.8, height: 61.9, nameSize: 23 },
    gems: { centers: [42, 53, 64, 75], centerY: 6.2, size: 27 },
    panel: { left: 7.7, top: 74.0, width: 85.5, height: 22.0 },
    dense: true,
    skills: [
      { name: '奸雄', text: '受到伤害后，你可以获得造成此伤害的牌。' },
      { name: '护驾', text: '主公技，其他魏势力角色可以在你需要时打出一张【闪】。' },
    ],
  },
  {
    id: 'sgs-liubei',
    src: '/ui/card/skins/sgs_card_liubei.jpg',
    name: '刘备',
    skinName: '仁德昭烈',
    kingdom: '蜀',
    kingdomClass: 'kingdom-shu',
    label: '蜀 · 刘备 · 4 体力',
    desc: '深色云纹金边卡框，赤红金龙袍配金冠长髯，刘备按剑而立，夕照蜀旗与远山城阙衬出仁德昭烈。',
    hp: 4,
    crest: { left: 9.5, top: 6.0, size: 48 },
    plaque: { left: 6.2, top: 11.5, width: 13.6, height: 65.5, nameSize: 23 },
    gems: { centers: [42, 53, 64, 75], centerY: 6.2, size: 27 },
    panel: { left: 9.4, top: 78.0, width: 81.8, height: 18.8 },
    dense: true,
    compact: true,
    skills: [
      {
        name: '仁德',
        text: '出牌阶段，你可以将手牌交给其他角色，给出两张牌后回复1点体力。',
      },
      { name: '激将', text: '主公技，其他蜀势力角色可替你打出【杀】。' },
    ],
  },
  {
    id: 'sgs-sunquan',
    src: '/ui/card/skins/sgs_card_sunquan.jpg',
    name: '孙权',
    skinName: '碧海龙吟',
    kingdom: '吴',
    kingdomClass: 'kingdom-wu',
    label: '吴 · 孙权 · 4 体力',
    desc: '深色云纹金边卡框，青碧金云纹锦袍配墨金高冠，孙权持玉柄剑立于江上楼船碧涛之间。',
    hp: 4,
    crest: { left: 9.1, top: 6.2, size: 40 },
    plaque: { left: 7.1, top: 11.5, width: 13.0, height: 63.9, nameSize: 23 },
    gems: { centers: [42, 53, 64, 75], centerY: 6.2, size: 27 },
    panel: { left: 8.2, top: 76.0, width: 83.6, height: 19.0 },
    dense: true,
    compact: true,
    skills: [
      { name: '制衡', text: '出牌阶段限一次，你可以弃置任意张牌并摸等量的牌。' },
      {
        name: '救援',
        text: '主公技，其他吴势力角色对你使用【桃】时，你额外回复1点体力。',
      },
    ],
  },
  {
    id: 'sgs-lvbu',
    src: '/ui/card/skins/sgs_card_lvbu.jpg',
    name: '吕布',
    skinName: '紫电无双',
    kingdom: '群',
    kingdomClass: 'kingdom-qun',
    label: '群 · 吕布 · 4 体力',
    desc: '深色云纹金边卡框，紫黑重甲配金兽首肩吞，吕布乱发赤缨横持方天画戟，紫电雷云翻涌。',
    hp: 4,
    crest: { left: 9.4, top: 7.7, size: 40 },
    plaque: { left: 8.0, top: 11.5, width: 12.6, height: 63.1, nameSize: 23 },
    gems: { centers: [42, 53, 64, 75], centerY: 6.2, size: 27 },
    panel: { left: 8.2, top: 75.2, width: 84.0, height: 20.0 },
    skills: [{ name: '无双', text: '锁定技，你使用【杀】时，目标需连续打出两张【闪】。' }],
  },
];

/**
 * 参考图风格・传奇整卡。
 * 四张卡共用同一套卡框结构（深色云纹金边卡框、顶部云纹横栏、左侧空白竖排名牌槽、
 * 底部空白羊皮纸技能面板），人物统一为近景半身厚涂；
 * 势力书法字、竖排名牌、金色勾玉与技能面板全部由 CSS 叠加渲染，图片本身不含文字。
 */
const LEGEND_SKINS: LegendSkinCard[] = [
  {
    id: 'simayi',
    src: '/ui/card/skins/legend_simayi.jpg',
    name: '司马懿',
    skinName: '鹰视狼顾',
    kingdom: '魏',
    kingdomClass: 'kingdom-wei',
    label: '魏 · 传奇整卡 · 3 体力',
    desc: '玄蓝羽氅近景而立，阴云夕照下鹰隼展翼。深色云纹金边卡框，鹰视狼顾之相尽显。',
    hp: 3,
    crest: { left: 11.2, top: 6.8, size: 54 },
    plaque: { left: 4.8, top: 11.4, width: 14.2, height: 61.5, nameSize: 23 },
    gems: { centers: [46, 58, 70], centerY: 6.2, size: 27 },
    panel: { left: 6.2, top: 72.9, width: 87.0, height: 23.1 },
    skills: [{ name: '反馈', text: '受到伤害后，你可以获得伤害来源的一张牌。' }],
  },
  {
    id: 'guanyu',
    src: '/ui/card/skins/legend_guanyu.jpg',
    name: '关羽',
    skinName: '威震华夏',
    kingdom: '蜀',
    kingdomClass: 'kingdom-shu',
    label: '蜀 · 传奇整卡 · 4 体力',
    desc: '深色云纹金边卡框衬青绿重甲，长髯临风、青龙偃月刀斜挑，夕照战云间威震华夏。',
    hp: 4,
    crest: { left: 11.4, top: 6.8, size: 54 },
    plaque: { left: 8.6, top: 11.4, width: 15.4, height: 60.7, nameSize: 23 },
    gems: { centers: [42, 53, 64, 75], centerY: 6.2, size: 27 },
    panel: { left: 6.3, top: 72.1, width: 87.1, height: 23.9 },
    skills: [{ name: '武圣', text: '你可以将一张红色牌当【杀】使用。' }],
  },
  {
    id: 'zhouyu',
    src: '/ui/card/skins/legend_zhouyu.jpg',
    name: '周瑜',
    skinName: '雄姿英发',
    kingdom: '吴',
    kingdomClass: 'kingdom-wu',
    label: '吴 · 传奇整卡 · 3 体力',
    desc: '深色云纹金边卡框，白袍银甲按剑立于大江楼船之前，落日熔金，雄姿英发。',
    hp: 3,
    crest: { left: 11.0, top: 6.8, size: 54 },
    plaque: { left: 5.9, top: 11.4, width: 14.0, height: 61.3, nameSize: 23 },
    gems: { centers: [46, 58, 70], centerY: 6.2, size: 27 },
    panel: { left: 6.5, top: 72.7, width: 86.6, height: 24.4 },
    skills: [{ name: '英姿', text: '锁定技，摸牌阶段你多摸一张牌。' }],
  },
  {
    id: 'diaochan',
    src: '/ui/card/skins/legend_diaochan.jpg',
    name: '貂蝉',
    skinName: '闭月羞花',
    kingdom: '群',
    kingdomClass: 'kingdom-qun',
    label: '群 · 传奇整卡 · 3 体力',
    desc: '深色云纹金边卡框配紫衣华服，满月流云为衬，近景半身尽显闭月羞花之姿。',
    hp: 3,
    crest: { left: 11.0, top: 6.8, size: 54 },
    plaque: { left: 6.7, top: 11.4, width: 14.9, height: 59.5, nameSize: 23 },
    gems: { centers: [46, 58, 70], centerY: 6.2, size: 27 },
    panel: { left: 5.4, top: 70.9, width: 88.0, height: 25.4 },
    dense: true,
    skills: [
      {
        name: '离间',
        text: '出牌阶段限一次，你可以弃置一张牌并选择两名男性角色，视为其中一名男性角色对另一名男性角色使用一张【决斗】',
      },
      { name: '闭月', text: '结束阶段开始时，你可以摸一张牌。' },
    ],
  },
];

/** 金色勾玉 SVG 定义：所有整卡共用同一套金属渐变与造型，同页只渲染一次 */
export const LegendMagatamaDefs: React.FC = () => (
  <svg className="legend-gem-defs" width="0" height="0" aria-hidden focusable="false">
    <defs>
      <linearGradient id="legend-magatama-gold" x1="0.1" y1="0" x2="0.9" y2="1">
        <stop offset="0%" stopColor="#fff7d6" />
        <stop offset="30%" stopColor="#f5d77f" />
        <stop offset="58%" stopColor="#c08a34" />
        <stop offset="82%" stopColor="#f0d27e" />
        <stop offset="100%" stopColor="#9a6621" />
      </linearGradient>
      <radialGradient id="legend-magatama-sheen" cx="0.38" cy="0.28" r="0.72">
        <stop offset="0%" stopColor="#ffffff" stopOpacity="0.72" />
        <stop offset="55%" stopColor="#fff2c0" stopOpacity="0.18" />
        <stop offset="100%" stopColor="#fff2c0" stopOpacity="0" />
      </radialGradient>
      <symbol id="legend-magatama-symbol" viewBox="0 0 32 32">
        <path
          d="M20.8 2.6C26.9 2.6 31.2 7.3 31.2 13.2C31.2 20.6 25.4 26.9 16.6 29.5C12.6 30.7 8.2 30.4 5 28.7C8.8 28.1 12.4 26.7 15 24.3C17.4 22.1 18.4 19.6 17.4 17.3C16.5 15.2 14.6 14 14.1 11.6C13.5 8.7 15.4 5.3 18.4 3.5C19.2 3 20 2.6 20.8 2.6Z"
          fill="url(#legend-magatama-gold)"
          stroke="#3d270f"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <path
          d="M20.8 2.6C26.9 2.6 31.2 7.3 31.2 13.2C31.2 20.6 25.4 26.9 16.6 29.5C12.6 30.7 8.2 30.4 5 28.7C8.8 28.1 12.4 26.7 15 24.3C17.4 22.1 18.4 19.6 17.4 17.3C16.5 15.2 14.6 14 14.1 11.6C13.5 8.7 15.4 5.3 18.4 3.5C19.2 3 20 2.6 20.8 2.6Z"
          fill="url(#legend-magatama-sheen)"
        />
        <ellipse
          cx="23.4"
          cy="9.9"
          rx="2.1"
          ry="3.2"
          transform="rotate(24 23.4 9.9)"
          fill="#fffbe8"
          opacity="0.9"
        />
        <circle cx="18.4" cy="8.4" r="1" fill="#fff6cf" opacity="0.85" />
      </symbol>
    </defs>
  </svg>
);

interface LegendCardTileProps {
  card: LegendSkinCard;
  tileDataUi: string;
  panelDataUi: string;
}

/**
 * 整卡叠加卡面：图片仅提供卡框与立绘，势力书法字 / 竖排名牌 / 金色勾玉 / 技能面板由 CSS 精确定位叠加。
 * 同时供「三国杀手游风格皮肤」与「传奇整卡」两个分区复用。
 */
const LegendCardTile: React.FC<LegendCardTileProps> = ({ card, tileDataUi, panelDataUi }) => (
  <figure className={`skin-tile is-legend ${card.kingdomClass}`} data-ui={tileDataUi}>
    <div className="skin-tile-art">
      <img src={card.src} alt={`${card.name} · ${card.skinName}`} draggable={false} loading="lazy" />

      <span className="skin-tile-vignette" aria-hidden />

      <div
        className="legend-crest"
        style={{ left: `${card.crest.left}%`, top: `${card.crest.top}%` }}
        aria-hidden
      >
        <span className="legend-crest-char" style={{ fontSize: card.crest.size }}>
          {card.kingdom}
        </span>
      </div>

      <div
        className="skin-plaque legend-plaque"
        style={{
          left: `${card.plaque.left}%`,
          top: `${card.plaque.top}%`,
          width: `${card.plaque.width}%`,
          height: `${card.plaque.height}%`,
        }}
      >
        <span className="skin-plaque-name" style={{ fontSize: card.plaque.nameSize }}>
          {card.name}
        </span>
      </div>

      <div className="skin-tile-gems legend-gems" aria-label={`体力 ${card.hp}`}>
        {card.gems.centers.map((centerX, index) => (
          <span
            key={index}
            className="legend-gem"
            style={{
              left: `calc(${centerX}% - ${card.gems.size / 2}px)`,
              top: `calc(${card.gems.centerY}% - ${card.gems.size / 2}px)`,
              width: card.gems.size,
              height: card.gems.size,
            }}
          >
            <svg viewBox="0 0 32 32" aria-hidden="true" focusable="false">
              <use href="#legend-magatama-symbol" />
            </svg>
          </span>
        ))}
      </div>

      <div
        className={`legend-skill-panel${card.dense ? ' is-dense' : ''}${card.compact ? ' is-compact' : ''}`}
        style={{
          left: `${card.panel.left}%`,
          top: `${card.panel.top}%`,
          width: `${card.panel.width}%`,
          height: `${card.panel.height}%`,
        }}
        data-ui={panelDataUi}
      >
        <div className="legend-skill-list">
          {card.skills.map((skill) => (
            <div className="legend-skill-row" key={skill.name}>
              <span className="legend-skill-name">{skill.name}</span>
              <span className="legend-skill-desc">{skill.text}</span>
            </div>
          ))}
        </div>
      </div>

      <span className="skin-tile-glint" aria-hidden />
    </div>

    <figcaption className="skin-tile-caption">
      <div className="skin-tile-heading">
        <span className="skin-tile-name">{card.skinName}</span>
        <span className="skin-tile-faction">{card.kingdom}</span>
      </div>
      <span className="skin-tile-label">{card.label}</span>
      <p className="skin-tile-desc">{card.desc}</p>
    </figcaption>
  </figure>
);

/**
 * 三国杀手游风格皮肤展示：五张整卡皮肤（魏曹操 / 曹操帝王风 / 蜀刘备 / 吴孙权 / 群吕布）。
 */
export const SkinShowcase: React.FC = () => {
  return (
    <div className="skin-showcase" data-ui="resource.skin.showcase">
      {SKIN_CARDS.map((card) => (
        <LegendCardTile
          key={card.id}
          card={card}
          tileDataUi={`resource.skin.new:${card.id}`}
          panelDataUi={`resource.skin.new.panel:${card.id}`}
        />
      ))}
    </div>
  );
};

/**
 * 参考图风格・传奇整卡展示。
 */
export const LegendSkinShowcase: React.FC = () => {
  return (
    <div className="skin-showcase legend-skin-showcase" data-ui="resource.skin.legend">
      {LEGEND_SKINS.map((card) => (
        <LegendCardTile
          key={card.id}
          card={card}
          tileDataUi={`resource.skin.legend:${card.id}`}
          panelDataUi={`resource.skin.legend.panel:${card.id}`}
        />
      ))}
    </div>
  );
};

export default SkinShowcase;
