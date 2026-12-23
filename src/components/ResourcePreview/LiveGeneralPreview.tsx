import React, { useState } from 'react';
import './LiveGeneralPreview.css';

type Faction = 'shen' | 'wu' | 'qun' | 'wei' | 'shu';

interface LiveGeneral {
  id: string;
  faction: Faction;
  factionLabel: string;
  name: string;
  skinName?: string;
  portrait: string;
  artCutout?: boolean;
  maxHp: number;
}

// 按实机截图中的武将卡风格展示：左侧势力姓名通栏、左下勾玉。
// 卡面采用官网武将详情页首图（经典原画），统一裁切为 630 × 880。
const LIVE_GENERALS: LiveGeneral[] = [
  {
    id: 'caocao',
    faction: 'wei',
    factionLabel: '魏',
    name: '曹操',
    portrait: '/ui/card/live/caocao_yuanhua.jpg',
    maxHp: 4,
  },
  {
    id: 'simayi',
    faction: 'wei',
    factionLabel: '魏',
    name: '司马懿',
    portrait: '/ui/card/live/simayi_yuanhua.jpg',
    maxHp: 3,
  },
  {
    id: 'liubei',
    faction: 'shu',
    factionLabel: '蜀',
    name: '刘备',
    portrait: '/ui/card/live/liubei_yuanhua.jpg',
    maxHp: 4,
  },
  {
    id: 'guanyu',
    faction: 'shu',
    factionLabel: '蜀',
    name: '关羽',
    portrait: '/ui/card/live/guanyu_yuanhua.jpg',
    maxHp: 4,
  },
  {
    id: 'zhangfei',
    faction: 'shu',
    factionLabel: '蜀',
    name: '张飞',
    portrait: '/ui/card/live/zhangfei_yuanhua.jpg',
    maxHp: 4,
  },
  {
    id: 'zhugeliang',
    faction: 'shu',
    factionLabel: '蜀',
    name: '诸葛亮',
    portrait: '/ui/card/live/zhugeliang_yuanhua.jpg',
    maxHp: 3,
  },
  {
    id: 'sp_zhaoyun',
    faction: 'qun',
    factionLabel: '群',
    name: 'SP赵云',
    portrait: '/ui/card/live/sp_zhaoyun_yuanhua.jpg',
    maxHp: 3,
  },
  {
    id: 'sunquan',
    faction: 'wu',
    factionLabel: '吴',
    name: '孙权',
    portrait: '/ui/card/live/sunquan_yuanhua.jpg',
    maxHp: 4,
  },
  {
    id: 'zhouyu',
    faction: 'wu',
    factionLabel: '吴',
    name: '周瑜',
    portrait: '/ui/card/live/zhouyu_yuanhua.jpg',
    maxHp: 3,
  },
  {
    id: 'xiaoqiao',
    faction: 'wu',
    factionLabel: '吴',
    name: '小乔',
    portrait: '/ui/card/live/xiaoqiao_yuanhua.jpg',
    maxHp: 3,
  },
  {
    id: 'sp_sunshangxiang',
    faction: 'shu',
    factionLabel: '蜀',
    name: 'SP孙尚香',
    portrait: '/ui/card/live/sp_sunshangxiang_yuanhua.jpg',
    maxHp: 3,
  },
  {
    id: 'lvbu',
    faction: 'qun',
    factionLabel: '群',
    name: '吕布',
    portrait: '/ui/card/live/lvbu_yuanhua.jpg',
    maxHp: 4,
  },
  {
    id: 'diaochan',
    faction: 'qun',
    factionLabel: '群',
    name: '貂蝉',
    portrait: '/ui/card/live/diaochan_yuanhua.jpg',
    maxHp: 3,
  },
  {
    id: 'shenzhugeliang',
    faction: 'shen',
    factionLabel: '神',
    name: '诸葛亮',
    portrait: '/ui/card/live/shenzhugeliang_yuanhua.jpg',
    maxHp: 3,
  },
  {
    id: 'huangyueying',
    faction: 'shu',
    factionLabel: '蜀',
    name: '黄月英',
    portrait: '/ui/card/live/huangyueying_shiji_cutout.png?v=inmatch-2',
    artCutout: true,
    maxHp: 3,
  },
];

// 原画保持当前显示尺寸，只做位移；x/y 使用 cqw（1cqw = 卡宽的 1%）。
const ART_FOCUS: Record<string, { x: number; y: number }> = {
  // 黄月英的顶部留白已做进透明画布，不再叠加旧皮肤的纵向位移。
  huangyueying: { x: 0, y: 0 },
};

const LIT_GEMS = {
  healthy: '/ui/card/live/hp_magatama.png?v=3',
  warning: '/ui/card/live/hp_magatama_yellow.png?v=3',
  critical: '/ui/card/live/hp_magatama_red.png?v=3',
} as const;
const LOST_GEM = '/ui/card/live/hp_magatama_lost.png?v=3';

type HpTone = keyof typeof LIT_GEMS;

const HP_TONE_LABEL: Record<HpTone, string> = {
  healthy: '健康',
  warning: '亚健康',
  critical: '不健康',
};

// 体力按当前比例分为三档：>2/3 健康，>1/3 亚健康，<=1/3 不健康
const getHpTone = (hp: number, maxHp: number): HpTone => {
  const ratio = maxHp > 0 ? hp / maxHp : 0;
  if (ratio <= 1 / 3) return 'critical';
  if (ratio <= 2 / 3) return 'warning';
  return 'healthy';
};

/**
 * 武将卡实机样式：只还原卡片本身，不复刻选将界面的 HUD。
 * 左侧竖排勾玉 = 体力：绿 / 黄 / 红表示健康 / 亚健康 / 不健康，失血后变暗，吃桃恢复。
 */
export const LiveGeneralPreview: React.FC = () => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hpMap, setHpMap] = useState<Record<string, number>>(() =>
    LIVE_GENERALS.reduce<Record<string, number>>((acc, g) => {
      acc[g.id] = g.maxHp;
      return acc;
    }, {}),
  );

  const selected = LIVE_GENERALS.find((g) => g.id === selectedId) ?? null;
  const selectedHp = selected ? hpMap[selected.id] ?? selected.maxHp : 0;
  const selectedTone = selected ? getHpTone(selectedHp, selected.maxHp) : null;

  const changeHp = (delta: number) => {
    if (!selected) return;
    const target = selected;
    setHpMap((prev) => {
      const cur = prev[target.id] ?? target.maxHp;
      const next = Math.min(target.maxHp, Math.max(0, cur + delta));
      return { ...prev, [target.id]: next };
    });
  };

  const resetHp = () => {
    if (!selected) return;
    const target = selected;
    setHpMap((prev) => ({ ...prev, [target.id]: target.maxHp }));
  };

  return (
    <div className="live-preview" data-ui="resource.live.preview">
      <div className="live-style-head">
        <span className="live-style-title">实机武将卡样式</span>
        <span className="live-style-sub">左侧势力姓名通栏 · 勾玉体力</span>
      </div>

      <div className="live-card-grid">
        {LIVE_GENERALS.map((g) => {
          const hp = hpMap[g.id] ?? g.maxHp;
          const isSelected = g.id === selectedId;
          const tone = getHpTone(hp, g.maxHp);
          return (
            <figure className="live-card-item" key={g.id}>
              <button
                type="button"
                className={[
                  'live-card',
                  `live-faction-${g.faction}`,
                  `hp-${tone}`,
                  isSelected ? 'selected' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                data-ui={`resource.live.card.${g.id}`}
                aria-pressed={isSelected}
                onClick={() => setSelectedId(g.id)}
              >
                <span className="live-card-art-mask">
                  <img
                    className={`live-card-art${g.artCutout ? ' live-card-art-cutout' : ''}`}
                    src={g.portrait}
                    alt={g.name}
                    draggable={false}
                    style={{
                      '--art-x': `${ART_FOCUS[g.id]?.x ?? 0}cqw`,
                      '--art-y': `${ART_FOCUS[g.id]?.y ?? 0}cqw`,
                    } as React.CSSProperties}
                  />
                </span>

                <span className="live-card-strip">
                  <span className="live-faction-char">{g.factionLabel}</span>
                  <span
                    className={`live-name${g.name.length > 4 ? ' live-name-extra-long' : g.name.length > 3 ? ' live-name-long' : ''}`}
                  >
                    {Array.from(g.name).map((char, index) => (
                      <span className="live-name-char" key={`${char}-${index}`}>{char}</span>
                    ))}
                  </span>
                  <span className="live-hp-gems" data-ui={`resource.live.gems.${g.id}`}>
                    {Array.from({ length: g.maxHp }).map((_, i) => {
                      const lit = i < hp;
                      return (
                        <span
                          key={i}
                          className={`live-gem ${lit ? 'lit' : 'lost'}`}
                          data-lit={lit ? '1' : '0'}
                        >
                          <img className="gem-img gem-lost" src={LOST_GEM} alt="" draggable={false} />
                          <img className="gem-img gem-lit" src={LIT_GEMS[tone]} alt="" draggable={false} />
                        </span>
                      );
                    })}
                  </span>
                </span>
              </button>

              <figcaption>
                <span className="live-card-caption-name">
                  <i className={`live-caption-faction live-faction-${g.faction}`}>{g.factionLabel}</i>
                  <span className="live-caption-title">
                    {g.name}
                    <small className="live-caption-skin">{g.skinName ?? '经典形象'}</small>
                  </span>
                </span>
                <span
                  className={`live-card-caption-hp hp-text-${tone}`}
                  title={HP_TONE_LABEL[tone]}
                  data-ui={`resource.live.hp-mini.${g.id}`}
                >
                  体力 {hp} / {g.maxHp}
                </span>
              </figcaption>
            </figure>
          );
        })}
      </div>

      <div className="live-hp-panel" data-ui="resource.live.panel">
        <div className="live-hp-legend">
          <span className="live-hp-legend-gems">
            <img src={LIT_GEMS.healthy} alt="健康：绿色勾玉" draggable={false} />
            <img src={LIT_GEMS.warning} alt="亚健康：黄色勾玉" draggable={false} />
            <img src={LIT_GEMS.critical} alt="不健康：红色勾玉" draggable={false} />
            <img src={LOST_GEM} alt="失血：灰暗勾玉" draggable={false} />
          </span>
          <span className="live-hp-legend-text">
            左侧勾玉 = 体力：绿色健康、黄色亚健康、红色不健康；失血变暗，吃桃恢复
          </span>
        </div>

        <div className="live-hp-status">
          <span className="live-hp-target">
            {selected ? `当前演示：${selected.name}` : '尚未选择武将'}
          </span>
          {selected && selectedTone ? (
            <>
              <span className={`live-hp-state hp-state-${selectedTone}`} data-ui="resource.live.hp-state">
                {HP_TONE_LABEL[selectedTone]}
              </span>
              <span className={`live-hp-value hp-text-${selectedTone}`} data-ui="resource.live.hp-text">
                体力 {selectedHp} / {selected.maxHp}
              </span>
            </>
          ) : (
            <span className="live-hp-value" data-ui="resource.live.hp-text">
              点击一张武将牌开始演示
            </span>
          )}
        </div>

        <div className="live-hp-actions">
          <button
            type="button"
            className="live-hp-btn live-hp-btn-damage"
            data-ui="resource.live.damage"
            disabled={!selected || selectedHp <= 0}
            onClick={() => changeHp(-1)}
          >
            受到伤害 −1
          </button>
          <button
            type="button"
            className="live-hp-btn live-hp-btn-peach"
            data-ui="resource.live.peach"
            disabled={!selected || selectedHp >= selected.maxHp}
            onClick={() => changeHp(1)}
          >
            桃 +1
          </button>
          <button
            type="button"
            className="live-hp-btn live-hp-btn-reset"
            data-ui="resource.live.reset"
            disabled={!selected || selectedHp >= selected.maxHp}
            onClick={resetHp}
          >
            恢复满血
          </button>
        </div>

        <p className="live-hp-hint">点击任意武将牌切换演示对象，体力按武将分别保存。</p>
      </div>
    </div>
  );
};

export default LiveGeneralPreview;
