import React, { useMemo } from 'react';
import { CharacterManager } from '../../game/CharacterManager';
import { Kingdom } from '../../types/game';
import './UIPreview.css';

interface UIPreviewProps {
  onClose: () => void;
}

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

export const UIPreview: React.FC<UIPreviewProps> = ({ onClose }) => {
  // 所有武将及其原始皮肤
  const characters = useMemo(() => CharacterManager.getInstance().getAllCharacters(), []);

  return (
    <div className="ui-preview">
      <div className="ui-preview-header">
        <div className="ui-preview-title-group">
          <h1 className="ui-preview-title">武将皮肤预览</h1>
          <span className="ui-preview-subtitle">
            共 {characters.length} 位武将的原始皮肤，尺寸与武将牌一致（不会开始游戏）
          </span>
        </div>
        <button className="ui-preview-close" onClick={onClose} data-ui="preview.close">返回主界面</button>
      </div>

      <div className="skin-grid">
        {characters.map(character => (
          <div
            key={character.id}
            className={`skin-card ${getKingdomClass(character.kingdom)}`}
            data-ui={`preview.skin:${character.id}`}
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
    </div>
  );
};
