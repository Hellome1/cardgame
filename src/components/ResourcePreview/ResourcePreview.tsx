import React, { useState } from 'react';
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

/**
 * 游戏资源预览：从开始界面进入，查看关键美术资源。
 * 目前包含「铁索连环」与「武将卡皮肤」两个子菜单。
 */
export const ResourcePreview: React.FC<ResourcePreviewProps> = ({ onClose }) => {
  const [activeMenu, setActiveMenu] = useState<'chain' | 'skins'>('chain');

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
            武将卡皮肤
          </button>
        </aside>

        <main className="resource-content">
          {activeMenu === 'skins' ? (
            <div className="card-skin-gallery" data-ui="resource.skin.gallery">
              <figure className="card-skin-item">
                <img
                  src="/ui/card/skins/kingdom_card_wei.jpg"
                  alt="AI 复刻武将卡：魏势力帝王风"
                />
                <figcaption>
                  <span className="card-skin-name">魏 · 帝王风（AI 参考复刻）</span>
                  <span className="card-skin-desc">
                    参考截图生成：暗金描边卡框、左侧竖排空白名牌、绿色体力宝石、右上身份印玺、铁索横向绑在卡面中部
                  </span>
                </figcaption>
              </figure>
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
                            backgroundImage: `url(${variant.src}?v=1)`,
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
