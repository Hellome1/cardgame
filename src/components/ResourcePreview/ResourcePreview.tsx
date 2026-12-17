import React, { useMemo, useState } from 'react';
import { CharacterManager } from '../../game/CharacterManager';
import { Kingdom } from '../../types/game';
import { LegendMagatamaDefs, LegendSkinShowcase, SkinShowcase } from './SkinShowcase';
import './ResourcePreview.css';

interface ResourcePreviewProps {
  onClose: () => void;
}

// 三国杀手游风格铁索连环：保留两种大小环交替样式（seedream 生成 + 抠白）
interface ChainVariant {
  src: string;
  name: string;
  desc: string;
  height?: number;
}

const CHAIN_VARIANTS: ChainVariant[] = [
  { src: '/chains/variants/chain_spell.png', name: '锦囊同风 · 黑铁重链', desc: '原画同材质 · 横绑武将牌效果', height: 30 },
  { src: '/chains/variants/chain_01.png', name: '01 · 标准古铜', desc: '大小环交替 · 12 环' },
  { src: '/chains/variants/chain_07.png', name: '07 · 暗铜尘锈', desc: '大小环交替 · 暗沉战场感' },
];

// 势力配色（与武将牌保持一致）
const getKingdomClass = (kingdom: Kingdom) => {
  switch (kingdom) {
    case Kingdom.WEI:
      return 'kingdom-wei';
    case Kingdom.SHU:
      return 'kingdom-shu';
    case Kingdom.WU:
      return 'kingdom-wu';
    default:
      return 'kingdom-qun';
  }
};

/**
 * 游戏资源预览：从开始界面进入，查看关键美术资源。
 * 二级菜单包含「铁索连环」与「皮肤预览」，皮肤预览中展示原版武将皮肤与三国杀手游风格新皮肤。
 */
export const ResourcePreview: React.FC<ResourcePreviewProps> = ({ onClose }) => {
  const [activeMenu, setActiveMenu] = useState<'chain' | 'skins'>('chain');

  // 所有武将及其原始皮肤
  const characters = useMemo(() => CharacterManager.getInstance().getAllCharacters(), []);

  return (
    <div className="resource-preview">
      <header className="resource-header">
        <h2>游戏资源预览</h2>
        <button className="resource-close" data-ui="resource.close" onClick={onClose}>
          返回
        </button>
      </header>

      <div className="resource-body">
        <aside className="resource-menu">
          <button
            className={`resource-menu-item ${activeMenu === 'chain' ? 'active' : ''}`}
            data-ui="resource.menu.chain"
            onClick={() => setActiveMenu('chain')}
          >
            铁索连环
          </button>
          <button
            className={`resource-menu-item ${activeMenu === 'skins' ? 'active' : ''}`}
            data-ui="resource.menu.skins"
            onClick={() => setActiveMenu('skins')}
          >
            皮肤预览
          </button>
        </aside>

        <main className="resource-content">
          {activeMenu === 'skins' ? (
            <div className="skin-preview" data-ui="resource.skin.preview">
              <LegendMagatamaDefs />
              <section className="skin-section">
                <header className="skin-section-header">
                  <h3>原版武将皮肤</h3>
                  <span>共 {characters.length} 位武将 · 游戏内原始立绘</span>
                </header>
                <div className="skin-grid" data-ui="resource.skin.original">
                  {characters.map(character => (
                    <div
                      key={character.id}
                      className={`skin-card ${getKingdomClass(character.kingdom)}`}
                      data-ui={`resource.skin:${character.id}`}
                    >
                      <img
                        className="skin-image"
                        src={character.avatar}
                        alt={character.name}
                        draggable={false}
                        onError={(event) => {
                          event.currentTarget.style.display = 'none';
                        }}
                      />
                      <span className="skin-kingdom">{character.kingdom}</span>
                      <div className="skin-name">{character.name}</div>
                    </div>
                  ))}
                </div>
              </section>

              <section className="skin-section">
                <header className="skin-section-header">
                  <h3>三国杀手游风格皮肤</h3>
                  <span>曹操 / 刘备 / 孙权 / 吕布 · 整卡卡框 · 技能面板</span>
                </header>
                <SkinShowcase />
              </section>

              <section className="skin-section">
                <header className="skin-section-header">
                  <h3>参考图风格・传奇整卡</h3>
                  <span>魏 / 蜀 / 吴 / 群 四势力 · 整卡卡框 · 技能面板</span>
                </header>
                <LegendSkinShowcase />
              </section>
            </div>
          ) : (
            <div className="chain-variant-gallery" data-ui="resource.chain.gallery">
              <figure className="spell-art-item">
                <img
                  src="/chains/raw_spell_card.jpg"
                  alt="铁索连环锦囊卡原画（三国杀手游风格）"
                />
                <figcaption>
                  <span className="card-skin-name">铁索连环 · 锦囊卡原画</span>
                  <span className="card-skin-desc">
                    参考三国杀手游：黑铁重链在雷暴江面连环战船，暗青冷光、水墨云层
                  </span>
                </figcaption>
              </figure>
              <figure className="chain-variant-item">
                <div className="chain-variant-scale">
                  <div className="player-avatar kingdom-shu chained" data-ui="resource.chain.applied">
                    <img className="general-skin-bg" src="/avatars/liubei.jpg" alt="刘备" />
                    <div className="chained-overlay">
                      <span className="chain-image" />
                    </div>
                  </div>
                </div>
                <figcaption>
                  <span className="card-skin-name">当前使用 · 黑铁重链</span>
                  <span className="card-skin-desc">锦囊原画同材质 · 卡高 46% 横绑</span>
                </figcaption>
              </figure>
              {CHAIN_VARIANTS.map((variant) => (
                <figure className="chain-variant-item" key={variant.src}>
                  <div className="chain-variant-scale">
                    <div className="player-avatar kingdom-shu chained" data-ui={`resource.chain.${variant.src}`}>
                      <img className="general-skin-bg" src="/avatars/liubei.jpg" alt="刘备" />
                      <div className="chained-overlay">
                        <span
                          className="chain-image"
                          style={{
                            backgroundImage: `url(${variant.src}?v=4)`,
                            ...(variant.height ? { height: variant.height } : {}),
                          }}
                        />
                      </div>
                    </div>
                  </div>
                  <figcaption>
                    <span className="card-skin-name">{variant.name}</span>
                    <span className="card-skin-desc">{variant.desc}</span>
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
        </main>
      </div>
    </div>
  );
};

export default ResourcePreview;
