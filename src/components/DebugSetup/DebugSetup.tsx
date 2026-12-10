import React, { useState, useMemo, useEffect } from 'react';
import { Identity, CardType, CardSuit, Card, Character } from '../../types/game';
import { CharacterManager } from '../../game/CharacterManager';
import { CardManager } from '../../game/CardManager';
import './DebugSetup.css';

interface DebugSetupProps {
  onStartDebug: (config: DebugConfig) => void;
  onCancel: () => void;
}

export interface DebugConfig {
  players: {
    characterId: string;
    identity: Identity;
    initialHandCards: string[];  // 卡牌ID列表（用于显示）
    initialHandCardNames?: string[];  // 卡牌名称列表（用于实际发牌）
  }[];
}

// 调试配置历史记录：保存在 localStorage，下次打开自动还原上一次选择
const DEBUG_HISTORY_KEY = 'debug_setup_history_v1';
const DEBUG_HISTORY_LIMIT = 5;

interface SavedCardInfo {
  name: string;
  suit: CardSuit;
  number: number;
}

interface SavedDebugConfig {
  savedAt: number;
  playerCount: number;
  players: {
    characterId: string;
    identity: Identity;
    cards: SavedCardInfo[];
  }[];
}

function loadDebugHistory(): SavedDebugConfig[] {
  try {
    const raw = localStorage.getItem(DEBUG_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveDebugHistory(history: SavedDebugConfig[]) {
  try {
    localStorage.setItem(DEBUG_HISTORY_KEY, JSON.stringify(history.slice(0, DEBUG_HISTORY_LIMIT)));
  } catch {
    // 存储不可用时忽略（隐私模式等）
  }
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

// 势力边框色
const kingdomBorderColors: Record<string, string> = {
  '魏': '#5c6bc0',
  '蜀': '#e57373',
  '吴': '#81c784',
  '群': '#ffb74d',
};

// 势力名称
const kingdomNames: Record<string, string> = {
  '魏': '魏国',
  '蜀': '蜀国',
  '吴': '吴国',
  '群': '群雄',
};

export const DebugSetup: React.FC<DebugSetupProps> = ({ onStartDebug, onCancel }) => {
  const characterManager = CharacterManager.getInstance();
  const cardManager = CardManager.getInstance();
  const allCharacters = characterManager.getAllCharacters();

  // 创建牌堆，供整个组件使用（静默模式，不记录日志）
  // 每次组件挂载时重新创建，确保使用最新的牌堆配置
  const fullDeck = useMemo(() => {
    const deck = cardManager.createStandardDeck(true);
    console.log('[DebugSetup] 创建牌堆，基本牌数量:', deck.filter(c => c.type === CardType.BASIC).length);
    return deck;
  }, []);

  // 按势力分类武将
  const charactersByKingdom = useMemo(() => {
    const grouped: Record<string, Character[]> = {
      '魏': [],
      '蜀': [],
      '吴': [],
      '群': [],
    };
    allCharacters.forEach(char => {
      if (grouped[char.kingdom]) {
        grouped[char.kingdom].push(char);
      }
    });
    return grouped;
  }, [allCharacters]);

  // 按类型分类牌堆
  const deckByCategory = useMemo(() => {
    console.log('[DebugSetup] 分类牌堆，总牌数:', fullDeck.length);
    console.log('[DebugSetup] 第一张牌的type:', fullDeck[0]?.type, 'name:', fullDeck[0]?.name);
    const basicCards = fullDeck.filter(c => c.type === 'basic');
    const spellCards = fullDeck.filter(c => c.type === 'spell');
    const equipmentCards = fullDeck.filter(c => c.type === 'equipment');
    console.log('[DebugSetup] 分类结果 - 基本牌:', basicCards.length, '锦囊牌:', spellCards.length, '装备牌:', equipmentCards.length);
    return { basicCards, spellCards, equipmentCards };
  }, [fullDeck]);

  const [playerCount, setPlayerCount] = useState(() => {
    const last = loadDebugHistory()[0];
    return last?.playerCount ?? 2;
  });
  
  // 使用 useMemo 计算初始玩家状态，确保使用同一个 fullDeck
  const initialPlayers = useMemo(() => {
    // 查找指定的卡牌：桃、火攻、兵粮寸断、决斗
    const peachCard = fullDeck.find(c => c.name === '桃');
    const fireAttackCard = fullDeck.find(c => c.name === '火攻');
    const supplyShortageCard = fullDeck.find(c => c.name === '兵粮寸断');
    const duelCard = fullDeck.find(c => c.name === '决斗');
    
    // 找到司马懿
    const simaYi = allCharacters.find(c => c.id === 'simayi');
    
    const selectedCardIds = [
      peachCard?.id || '',
      fireAttackCard?.id || '',
      supplyShortageCard?.id || '',
      duelCard?.id || '',
    ].filter(id => id !== '');

    const selectedCardNames = [
      peachCard?.name || '',
      fireAttackCard?.name || '',
      supplyShortageCard?.name || '',
      duelCard?.name || '',
    ].filter(name => name !== '');

    return [
      {
        characterId: 'huanggai', // 玩家1：黄盖
        identity: Identity.LORD, // 主公
        selectedCards: selectedCardIds,
        selectedCardNames: selectedCardNames,
      },
      {
        characterId: simaYi?.id || 'simayi', // 玩家2：司马懿
        identity: Identity.REBEL, // 反贼
        selectedCards: [],
        selectedCardNames: [],
      },
    ];
  }, [fullDeck, allCharacters]);

  // 将历史记录中的手牌（按名称/花色/点数）映射回本次新建的牌堆
  const restorePlayersFromConfig = (config: SavedDebugConfig) => {
    const usedCardIds = new Set<string>();
    return config.players.slice(0, config.playerCount).map((savedPlayer) => {
      const selectedCards: string[] = [];
      const selectedCardNames: string[] = [];
      savedPlayer.cards.forEach((savedCard) => {
        const matched = fullDeck.find(c =>
          !usedCardIds.has(c.id) &&
          c.name === savedCard.name &&
          c.suit === savedCard.suit &&
          c.number === savedCard.number
        ) || fullDeck.find(c => !usedCardIds.has(c.id) && c.name === savedCard.name);
        if (matched) {
          usedCardIds.add(matched.id);
          selectedCards.push(matched.id);
          selectedCardNames.push(matched.name);
        }
      });
      return {
        characterId: savedPlayer.characterId,
        identity: savedPlayer.identity,
        selectedCards,
        selectedCardNames,
      };
    });
  };

  const [players, setPlayers] = useState(() => {
    const last = loadDebugHistory()[0];
    if (last) {
      const restored = restorePlayersFromConfig(last);
      if (restored.length === last.playerCount && restored.every(p => p.characterId)) {
        return restored;
      }
    }
    return initialPlayers;
  });

  // 当前选中的玩家索引
  const [selectedPlayerIndex, setSelectedPlayerIndex] = useState(0);
  
  // 当前选中的栏目：'character' 或 'cards'
  const [activeTab, setActiveTab] = useState<'character' | 'cards'>('character');

  // 历史记录列表
  const [history, setHistory] = useState<SavedDebugConfig[]>(() => loadDebugHistory());

  // 配置变化时自动记录历史，下次打开调试模式即可还原上一次选择
  useEffect(() => {
    if (players.length === 0) return;
    const config: SavedDebugConfig = {
      savedAt: Date.now(),
      playerCount,
      players: players.map(p => ({
        characterId: p.characterId,
        identity: p.identity,
        cards: p.selectedCards
          .map(id => fullDeck.find(c => c.id === id))
          .filter((card): card is Card => card !== undefined)
          .map(card => ({ name: card.name, suit: card.suit, number: card.number })),
      })),
    };

    const existing = loadDebugHistory();
    const signature = JSON.stringify(config.players) + '|' + config.playerCount;
    const lastSignature = existing[0]
      ? JSON.stringify(existing[0].players) + '|' + existing[0].playerCount
      : '';
    if (signature === lastSignature) return;

    const next = [config, ...existing].slice(0, DEBUG_HISTORY_LIMIT);
    saveDebugHistory(next);
    setHistory(next);
  }, [players, playerCount, fullDeck]);

  const applyHistory = (index: number) => {
    const config = history[index];
    if (!config) return;
    const restored = restorePlayersFromConfig(config);
    if (restored.length === 0 || restored.some(p => !p.characterId)) {
      alert('该历史记录包含已不存在的武将，无法还原');
      return;
    }
    setPlayerCount(config.playerCount);
    setPlayers(restored);
    setSelectedPlayerIndex(0);
  };

  const clearHistory = () => {
    saveDebugHistory([]);
    setHistory([]);
  };

  const formatHistoryLabel = (config: SavedDebugConfig) => {
    const time = new Date(config.savedAt).toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
    });
    const names = config.players
      .map(p => allCharacters.find(c => c.id === p.characterId)?.name || '?')
      .join('/');
    return `${time} · ${config.playerCount}人 · ${names}`;
  };

  const handleCharacterSelect = (characterId: string) => {
    const newPlayers = [...players];
    newPlayers[selectedPlayerIndex].characterId = characterId;
    setPlayers(newPlayers);
  };

  const handleIdentityChange = (identity: Identity) => {
    const newPlayers = [...players];
    newPlayers[selectedPlayerIndex].identity = identity;
    setPlayers(newPlayers);
  };

  const handleCardToggle = (cardId: string, cardName: string) => {
    const newPlayers = players.map((p, index) => {
      if (index !== selectedPlayerIndex) return p;

      const cardIndex = p.selectedCards.indexOf(cardId);

      if (cardIndex > -1) {
        // 移除卡牌 - 创建新数组
        return {
          ...p,
          selectedCards: p.selectedCards.filter((_, i) => i !== cardIndex),
          selectedCardNames: p.selectedCardNames?.filter((_, i) => i !== cardIndex) || [],
        };
      } else {
        // 添加卡牌
        if (p.selectedCards.length < 8) {
          return {
            ...p,
            selectedCards: [...p.selectedCards, cardId],
            selectedCardNames: [...(p.selectedCardNames || []), cardName],
          };
        } else {
          alert('每个玩家最多选择8张初始手牌');
          return p;
        }
      }
    });

    setPlayers(newPlayers);
  };

  const handlePlayerCountChange = (count: number) => {
    setPlayerCount(count);
    const newPlayers = Array(count)
      .fill(null)
      .map((_, i) => ({
        characterId: players[i]?.characterId || '',
        identity: players[i]?.identity || (i === 0 ? Identity.LORD : Identity.REBEL),
        selectedCards: players[i]?.selectedCards || [],
        selectedCardNames: players[i]?.selectedCardNames || [],
      }));
    setPlayers(newPlayers);
    if (selectedPlayerIndex >= count) {
      setSelectedPlayerIndex(0);
    }
  };

  const handleStart = () => {
    if (players.some((p) => !p.characterId)) {
      alert('请为所有玩家选择武将');
      return;
    }

    const config: DebugConfig = {
      players: players.map((p) => ({
        characterId: p.characterId,
        identity: p.identity,
        initialHandCards: p.selectedCards,
        initialHandCardNames: p.selectedCardNames,
      })),
    };

    onStartDebug(config);
  };

  // 快速分配4张随机牌
  const assignRandomCards = () => {
    const newPlayers = [...players];
    const player = newPlayers[selectedPlayerIndex];
    const randomCards = fullDeck
      .filter(c => !player.selectedCards.includes(c.id))
      .sort(() => Math.random() - 0.5)
      .slice(0, 4);

    randomCards.forEach(card => {
      if (player.selectedCards.length < 8) {
        player.selectedCards.push(card.id);
        if (!player.selectedCardNames) {
          player.selectedCardNames = [];
        }
        player.selectedCardNames.push(card.name);
      }
    });
    setPlayers(newPlayers);
  };

  // 清空当前玩家的手牌
  const clearPlayerCards = () => {
    const newPlayers = [...players];
    newPlayers[selectedPlayerIndex].selectedCards = [];
    newPlayers[selectedPlayerIndex].selectedCardNames = [];
    setPlayers(newPlayers);
  };

  // 随机选择武将
  const assignRandomCharacter = () => {
    const newPlayers = [...players];
    const randomCharacter = allCharacters[Math.floor(Math.random() * allCharacters.length)];
    newPlayers[selectedPlayerIndex].characterId = randomCharacter.id;
    setPlayers(newPlayers);
  };

  const currentPlayer = players[selectedPlayerIndex];
  
  // 获取当前玩家已选的手牌详情
  const selectedCardsDetails = useMemo(() => {
    return currentPlayer.selectedCards
      .map(cardId => fullDeck.find(c => c.id === cardId))
      .filter((card): card is Card => card !== undefined);
  }, [currentPlayer.selectedCards, fullDeck]);

  return (
    <div className="debug-setup-overlay">
      <div className="debug-setup-modal">
        <h2 className="debug-setup-title">🎮 调试模式设置</h2>

        <div className="debug-setup-content">
          {/* 左侧：玩家列表 */}
          <div className="debug-setup-left">
            {/* 历史记录：选择后还原该次配置 */}
            {history.length > 0 && (
              <div className="debug-history">
                <label>历史记录</label>
                <select
                  data-ui="debug.history.select"
                  value=""
                  onChange={(e) => {
                    if (e.target.value === '') return;
                    applyHistory(Number(e.target.value));
                  }}
                  title="选择历史记录还原上一次的配置"
                >
                  <option value="">还原历史配置…</option>
                  {history.map((config, index) => (
                    <option key={`${config.savedAt}-${index}`} value={index}>
                      {formatHistoryLabel(config)}
                    </option>
                  ))}
                </select>
                <button
                  className="history-clear"
                  data-ui="debug.history.clear"
                  onClick={clearHistory}
                  title="清空历史记录"
                >
                  清空
                </button>
              </div>
            )}

            <div className="player-count-selector">
              <label>玩家人数：</label>
              <select value={playerCount} onChange={(e) => handlePlayerCountChange(Number(e.target.value))}>
                <option value={2}>2人</option>
                <option value={3}>3人</option>
                <option value={4}>4人</option>
                <option value={5}>5人</option>
                <option value={6}>6人</option>
                <option value={7}>7人</option>
                <option value={8}>8人</option>
              </select>
            </div>

            <div className="players-list">
              {players.map((player, index) => {
                const character = allCharacters.find(c => c.id === player.characterId);
                const playerCards = player.selectedCards
                  .map(cardId => fullDeck.find(c => c.id === cardId))
                  .filter((card): card is Card => card !== undefined);
                
                return (
                  <div 
                    key={index} 
                    className={`player-item ${selectedPlayerIndex === index ? 'selected' : ''}`}
                    onClick={() => setSelectedPlayerIndex(index)}
                  >
                    <div className="player-item-header">
                      <span className="player-item-number">玩家 {index + 1}</span>
                      <select
                        className="player-identity-select"
                        value={player.identity}
                        onChange={(e) => {
                          const newPlayers = [...players];
                          newPlayers[index].identity = e.target.value as Identity;
                          setPlayers(newPlayers);
                        }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <option value={Identity.LORD}>主公</option>
                        <option value={Identity.LOYALIST}>忠臣</option>
                        <option value={Identity.REBEL}>反贼</option>
                        <option value={Identity.TRAITOR}>内奸</option>
                      </select>
                    </div>
                    
                    {/* 显示武将 */}
                    {character ? (
                      <div className="player-item-character">
                        <span 
                          className="character-kingdom" 
                          style={{ background: kingdomBorderColors[character.kingdom] }}
                        >
                          {character.kingdom}
                        </span>
                        <span className="character-name">{character.name}</span>
                      </div>
                    ) : (
                      <div className="player-item-hint">未选择武将</div>
                    )}
                    
                    {/* 显示手牌 */}
                    {playerCards.length > 0 ? (
                      <div className="player-item-cards-list">
                        {playerCards.slice(0, 4).map((card, i) => (
                          <span 
                            key={i} 
                            className="player-card-tag"
                            style={{ color: suitColors[card.suit] }}
                          >
                            {suitDisplay[card.suit]}{card.number} {card.name}
                          </span>
                        ))}
                        {playerCards.length > 4 && (
                          <span className="more-cards">+{playerCards.length - 4}</span>
                        )}
                      </div>
                    ) : (
                      <div className="player-item-cards-empty">无手牌</div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* 右侧：配置区域 */}
          <div className="debug-setup-right">
            {/* 当前玩家信息 */}
            <div className="current-player-info">
              <span className="current-player-label">配置玩家 {selectedPlayerIndex + 1}</span>
              {currentPlayer.characterId && (
                <span className="current-player-character">
                  武将: {allCharacters.find(c => c.id === currentPlayer.characterId)?.name}
                </span>
              )}
            </div>

            {/* 已选手牌显示区域 - 固定显示 */}
            <div className="selected-cards-display">
              <div className="display-title">
                已选手牌 
                <span className="card-count">({selectedCardsDetails.length}/8)</span>
              </div>
              {selectedCardsDetails.length > 0 ? (
                <div className="display-cards">
                  {selectedCardsDetails.map((card) => (
                    <div 
                      key={card.id} 
                      className="display-card"
                      style={{ color: suitColors[card.suit] }}
                      onClick={() => handleCardToggle(card.id, card.name)}
                      title="点击移除"
                    >
                      <div className="display-card-header">
                        <span className="display-card-suit">{suitDisplay[card.suit]}</span>
                        <span className="display-card-number">{card.number}</span>
                      </div>
                      <div className="display-card-body">
                        <span className="display-card-name">{card.name}</span>
                      </div>
                      <span 
                        className="display-remove"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCardToggle(card.id, card.name);
                        }}
                      >
                        ×
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="display-empty">未选择手牌</div>
              )}
            </div>

            {/* 栏目切换 */}
            <div className="tabs-container">
              <div 
                className={`tab ${activeTab === 'character' ? 'active' : ''}`}
                onClick={() => setActiveTab('character')}
              >
                🎭 选择武将
              </div>
              <div 
                className={`tab ${activeTab === 'cards' ? 'active' : ''}`}
                onClick={() => setActiveTab('cards')}
              >
                🃏 选择手牌
              </div>
            </div>

            {/* 内容区域 */}
            <div className="tab-content">
              {activeTab === 'character' ? (
                /* 武将选择区 */
                <div className="character-selection-panel">
                  <div className="characters-by-kingdom">
                    {Object.entries(charactersByKingdom).map(([kingdom, characters]) => (
                      <div key={kingdom} className="kingdom-section">
                        <div 
                          className="kingdom-header"
                          style={{ borderLeftColor: kingdomBorderColors[kingdom] }}
                        >
                          <span className="kingdom-name" style={{ color: kingdomBorderColors[kingdom] }}>
                            {kingdomNames[kingdom]}
                          </span>
                          <span className="kingdom-count">{characters.length}人</span>
                        </div>
                        <div className="kingdom-characters">
                          {characters.map((character) => (
                            <CharacterCard
                              key={character.id}
                              character={character}
                              isSelected={currentPlayer.characterId === character.id}
                              onClick={() => handleCharacterSelect(character.id)}
                            />
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                /* 手牌选择区 */
                <div className="cards-selection-panel">
                  {/* 手牌选择 */}
                  <div className="cards-selection-area">
                    {/* 基本牌 */}
                    <div className="card-category">
                      <div className="category-header">
                        <span className="category-icon">⚔️</span>
                        <span className="category-name">基本牌</span>
                        <span className="category-count">{deckByCategory.basicCards.length}张</span>
                      </div>
                      <div className="cards-grid">
                        {deckByCategory.basicCards.map((card) => (
                          <CardItem
                            key={card.id}
                            card={card}
                            isSelected={currentPlayer.selectedCards.includes(card.id)}
                            onClick={() => handleCardToggle(card.id, card.name)}
                          />
                        ))}
                      </div>
                    </div>

                    {/* 锦囊牌 */}
                    <div className="card-category">
                      <div className="category-header">
                        <span className="category-icon">📜</span>
                        <span className="category-name">锦囊牌</span>
                        <span className="category-count">{deckByCategory.spellCards.length}张</span>
                      </div>
                      <div className="cards-grid">
                        {deckByCategory.spellCards.map((card) => (
                          <CardItem
                            key={card.id}
                            card={card}
                            isSelected={currentPlayer.selectedCards.includes(card.id)}
                            onClick={() => handleCardToggle(card.id, card.name)}
                          />
                        ))}
                      </div>
                    </div>

                    {/* 装备牌 */}
                    <div className="card-category">
                      <div className="category-header">
                        <span className="category-icon">🛡️</span>
                        <span className="category-name">装备牌</span>
                        <span className="category-count">{deckByCategory.equipmentCards.length}张</span>
                      </div>
                      <div className="cards-grid">
                        {deckByCategory.equipmentCards.map((card) => (
                          <CardItem
                            key={card.id}
                            card={card}
                            isSelected={currentPlayer.selectedCards.includes(card.id)}
                            onClick={() => handleCardToggle(card.id, card.name)}
                          />
                        ))}
                      </div>
                    </div>
                  </div>

                </div>
              )}
            </div>

            {/* 底部按钮栏 - 根据当前标签页显示不同按钮 */}
            <div className="config-footer">
              {activeTab === 'character' ? (
                // 武将选择界面：显示随机武将按钮
                <button className="action-btn" onClick={assignRandomCharacter}>
                  🎲 随机武将
                </button>
              ) : (
                // 手牌选择界面：显示随机手牌和清空手牌按钮
                <>
                  <button className="action-btn" onClick={assignRandomCards}>
                    🎲 随机4张
                  </button>
                  <button className="action-btn clear" onClick={clearPlayerCards}>
                    🗑️ 清空手牌
                  </button>
                </>
              )}
              <button className="start-game-btn" onClick={handleStart}>
                🎮 开始游戏
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

// 武将牌组件
interface CharacterCardProps {
  character: Character;
  isSelected: boolean;
  onClick: () => void;
}

const CharacterCard: React.FC<CharacterCardProps> = ({ character, isSelected, onClick }) => {
  return (
    <div
      className={`char-card ${isSelected ? 'selected' : ''}`}
      onClick={onClick}
      style={{ borderColor: kingdomBorderColors[character.kingdom] || kingdomBorderColors['群'] }}
      title={character.name}
    >
      <div className="char-card-name">{character.name}</div>
      <div className="char-card-hp">{'♥'.repeat(character.maxHp)}</div>
      {isSelected && <div className="selected-mark">✓</div>}
    </div>
  );
};

// 卡牌组件
interface CardItemProps {
  card: Card;
  isSelected: boolean;
  onClick: () => void;
}

const CardItem: React.FC<CardItemProps> = ({ card, isSelected, onClick }) => {
  return (
    <div
      className={`card-item ${isSelected ? 'selected' : ''}`}
      onClick={onClick}
      style={{ color: suitColors[card.suit] }}
    >
      <div className="card-item-top">
        <span className="card-item-suit">{suitDisplay[card.suit]}</span>
        <span className="card-item-number">{card.number}</span>
      </div>
      <div className="card-item-name">{card.name}</div>
      {isSelected && <div className="card-item-check">✓</div>}
    </div>
  );
};

// 获取身份标签
function getIdentityLabel(identity: Identity): string {
  switch (identity) {
    case Identity.LORD: return '主公';
    case Identity.LOYALIST: return '忠臣';
    case Identity.REBEL: return '反贼';
    case Identity.TRAITOR: return '内奸';
    default: return '未知';
  }
}

// 获取身份颜色
function getIdentityColor(identity: Identity): string {
  switch (identity) {
    case Identity.LORD: return '#ffd700';
    case Identity.LOYALIST: return '#4caf50';
    case Identity.REBEL: return '#f44336';
    case Identity.TRAITOR: return '#9c27b0';
    default: return '#aaa';
  }
}
