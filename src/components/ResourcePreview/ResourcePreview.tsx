import React, { useState } from 'react';
import { CHAIN_STYLES, getSelectedChainStyleId, setSelectedChainStyleId } from '../../game/ChainStyles';
import './ResourcePreview.css';

interface ResourcePreviewProps {
  onClose: () => void;
}

/**
 * 游戏资源预览：从开始界面进入，可查看资源效果并选择使用的样式。
 * 目前包含「铁索连环」子菜单，用刘备演示连环状态。
 */
export const ResourcePreview: React.FC<ResourcePreviewProps> = ({ onClose }) => {
  const [selectedId, setSelectedId] = useState(getSelectedChainStyleId);
  const [activeMenu, setActiveMenu] = useState<'chain'>('chain');

  const selectedStyle = CHAIN_STYLES.find(style => style.id === selectedId) ?? CHAIN_STYLES[0];

  const handleSelect = (id: string) => {
    setSelectedId(id);
    setSelectedChainStyleId(id);
  };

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
        </aside>

        <main className="resource-content">
          <div className="resource-card-stage">
            <div className="resource-card-scale">
              <div className="player-avatar kingdom-shu chained" data-ui="resource.preview.card">
                <img className="general-skin-bg" src="/avatars/liubei.jpg" alt="刘备" />
                <div className="chained-overlay">
                  <span
                    className="chain-image"
                    style={{ backgroundImage: `url(${selectedStyle.url})` }}
                  />
                  <span className="chained-label">连环</span>
                </div>
              </div>
            </div>
            <div className="resource-card-meta">
              <div className="resource-card-name">刘备 · 连环状态</div>
              <div className="resource-card-desc">当前风格：{selectedStyle.name}</div>
            </div>
          </div>

          {activeMenu === 'chain' && (
            <div className="chain-style-list">
              {CHAIN_STYLES.map(style => (
                <button
                  key={style.id}
                  className={`chain-style-item ${style.id === selectedId ? 'selected' : ''}`}
                  data-ui={`resource.chain.style:${style.id}`}
                  onClick={() => handleSelect(style.id)}
                >
                  <span
                    className="chain-style-thumb"
                    style={{ backgroundImage: `url(${style.url})` }}
                  />
                  <span className="chain-style-info">
                    <span className="chain-style-name">{style.name}</span>
                    <span className="chain-style-desc">{style.description}</span>
                  </span>
                  {style.id === selectedId && <span className="chain-style-check">已选用</span>}
                </button>
              ))}
            </div>
          )}
        </main>
      </div>
    </div>
  );
};

export default ResourcePreview;
