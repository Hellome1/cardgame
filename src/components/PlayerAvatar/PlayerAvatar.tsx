import React, { useState } from 'react';
import { Player, Identity, SpellCardName, GamePhase, Kingdom } from '../../types/game';
import './PlayerAvatar.css';

// 势力旗牌底图（seedream 生成并做透明化处理，统一鎏金浮雕风格）
const FACTION_PLATES: Record<string, string> = {
  [Kingdom.WEI]: '/ui/card/faction_wei.png',
  [Kingdom.SHU]: '/ui/card/faction_shu.png',
  [Kingdom.WU]: '/ui/card/faction_wu.png',
  [Kingdom.QUN]: '/ui/card/faction_qun.png',
};

// 座位号的中文数字显示（一、二、三……）
const SEAT_NUMERALS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

interface PlayerAvatarProps {
  player: Player;
  isCurrentTurn: boolean;
  isSelected: boolean;
  isHuman: boolean;
  showIdentity: boolean;
  isLord?: boolean;
  isSelectable?: boolean;
  isUnselectable?: boolean;  // 当需要选择目标但不可选时（如距离不够）
  onClick?: () => void;
  setRef?: (el: HTMLElement | null) => void;
  gamePhase?: GamePhase;  // 当前游戏阶段
  responseTimer?: { timeLeft: number; maxTime: number } | null;  // 无懈可击响应阶段的共享计时条
  turnTimer?: { timeLeft: number; maxTime: number } | null;  // Bot 出牌阶段倒计时（武将牌下方）
  seatNumber?: number;  // 座位顺序（从 1 开始，用于牌桌顺序提示）
  // 渲染版本令牌：引擎会原地修改玩家数据，player 引用不变；
  // memo 通过该令牌感知游戏数据与选牌等交互状态是否已更新
  stateVersion?: unknown;
}

// 比较计时条：父组件每次渲染都会重建对象，需按值比较
const sameTimer = (
  a: { timeLeft: number; maxTime: number } | null | undefined,
  b: { timeLeft: number; maxTime: number } | null | undefined,
): boolean => {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.timeLeft === b.timeLeft && a.maxTime === b.maxTime;
};

// onClick / setRef 每次渲染都是新函数，但它们只依赖 player.id，语义不变，故不参与比较
const arePlayerAvatarPropsEqual = (prev: PlayerAvatarProps, next: PlayerAvatarProps): boolean => {
  return (
    prev.stateVersion === next.stateVersion &&
    prev.player === next.player &&
    prev.isCurrentTurn === next.isCurrentTurn &&
    prev.isSelected === next.isSelected &&
    prev.isHuman === next.isHuman &&
    prev.showIdentity === next.showIdentity &&
    prev.isLord === next.isLord &&
    prev.isSelectable === next.isSelectable &&
    prev.isUnselectable === next.isUnselectable &&
    prev.gamePhase === next.gamePhase &&
    prev.seatNumber === next.seatNumber &&
    sameTimer(prev.responseTimer, next.responseTimer) &&
    sameTimer(prev.turnTimer, next.turnTimer)
  );
};

const PlayerAvatarComponent: React.FC<PlayerAvatarProps> = ({
  player,
  isCurrentTurn,
  isSelected,
  isHuman,
  showIdentity,
  isLord = false,
  isSelectable = false,
  isUnselectable = false,
  onClick,
  setRef,
  gamePhase,
  responseTimer,
  turnTimer,
  seatNumber,
}) => {
  // 双击武将牌查看技能详情
  const [showSkillDetail, setShowSkillDetail] = useState(false);
  // 其他玩家身份默认隐藏，点击印玺查看/收起；主公身份始终明置
  const [identityRevealed, setIdentityRevealed] = useState(false);
  const identityVisible = player.identity === Identity.LORD || isHuman || identityRevealed;

  const getIdentityText = (identity: Identity) => {
    switch (identity) {
      case Identity.LORD:
        return '主公';
      case Identity.LOYALIST:
        return '忠臣';
      case Identity.REBEL:
        return '反贼';
      case Identity.TRAITOR:
        return '内奸';
      default:
        return '未知';
    }
  };

  // 身份印玺内的单字
  const getIdentityChar = (identity: Identity) => {
    switch (identity) {
      case Identity.LORD:
        return '主';
      case Identity.LOYALIST:
        return '忠';
      case Identity.REBEL:
        return '反';
      case Identity.TRAITOR:
        return '内';
      default:
        return '';
    }
  };

  const getIdentityClass = (identity: Identity) => {
    switch (identity) {
      case Identity.LORD:
        return 'identity-lord';
      case Identity.LOYALIST:
        return 'identity-loyalist';
      case Identity.REBEL:
        return 'identity-rebel';
      case Identity.TRAITOR:
        return 'identity-traitor';
      default:
        return '';
    }
  };

  const renderHpGems = () => {
    const gems = [];
    for (let i = 0; i < player.character.maxHp; i++) {
      gems.push(
        <span key={i} className={`hp-gem ${i >= player.character.hp ? 'lost' : ''}`} />
      );
    }
    return gems;
  };

  // 势力单字（用于左侧竖排名字条顶部）
  const getKingdomChar = (kingdom: Kingdom) => {
    switch (kingdom) {
      case Kingdom.WEI:
        return '魏';
      case Kingdom.SHU:
        return '蜀';
      case Kingdom.WU:
        return '吴';
      default:
        return '群';
    }
  };

  // 获取判定区图标
  const getDelayedSpellIcon = (spellName: string): string => {
    switch (spellName) {
      case SpellCardName.INDULGENCE:
        return '🎭'; // 乐不思蜀
      case SpellCardName.SUPPLY_SHORTAGE:
        return '🍞'; // 兵粮寸断
      case SpellCardName.LIGHTNING:
        return '⚡'; // 闪电
      default:
        return '📜';
    }
  };

  // 获取判定区描述
  const getDelayedSpellDesc = (spellName: string): string => {
    switch (spellName) {
      case SpellCardName.INDULGENCE:
        return '乐不思蜀：判定阶段，若结果不为红桃，跳过出牌阶段';
      case SpellCardName.SUPPLY_SHORTAGE:
        return '兵粮寸断：判定阶段，若结果不为梅花，跳过摸牌阶段';
      case SpellCardName.LIGHTNING:
        return '闪电：判定阶段，若结果为黑桃2-9，受到3点雷电伤害';
      default:
        return '';
    }
  };

  // 势力对应的武将牌配色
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

  return (
    <div className="player-avatar-wrapper" data-ui={`player.avatar:${player.id}`}>
      <div
        ref={setRef}
        className={`player-avatar${isCurrentTurn ? ' current-turn' : ''}${isSelected ? ' selected' : ''}${player.isDead ? ' dead' : ''}${isHuman ? ' human' : ''}${isSelectable ? ' selectable' : ''}${isUnselectable ? ' unselectable' : ''}${isLord ? ' lord-general' : ''} ${getKingdomClass(player.character.kingdom)}`}
        onClick={onClick}
        onDoubleClick={() => setShowSkillDetail(true)}
        title="双击查看武将技能"
      >
        {/* 武将皮肤作为整张牌的背景 */}
        <div className="general-glyph-bg">{player.character.name[0]}</div>
        <img
          className="general-skin-bg"
          src={player.character.avatar}
          alt=""
          draggable={false}
          onError={(event) => {
            event.currentTarget.style.display = 'none';
          }}
        />

        {/* 连环状态 - 从素材图裁切的金属铁链横绑在武将牌上 */}
        {player.isChained && (
          <div className="chained-overlay" data-ui={`player.chained:${player.id}`}>
            <span className="chain-image" />
          </div>
        )}

        {/* 判定区 - 上方小图标 */}
        <div className="delayed-spells-area">
          {player.delayedSpells.indulgence && (
            <div
              className="delayed-spell-icon indulgence"
              title={getDelayedSpellDesc(SpellCardName.INDULGENCE)}
            >
              {getDelayedSpellIcon(SpellCardName.INDULGENCE)}
            </div>
          )}
          {player.delayedSpells.supplyShortage && (
            <div
              className="delayed-spell-icon supply-shortage"
              title={getDelayedSpellDesc(SpellCardName.SUPPLY_SHORTAGE)}
            >
              {getDelayedSpellIcon(SpellCardName.SUPPLY_SHORTAGE)}
            </div>
          )}
          {player.delayedSpells.lightning && (
            <div
              className="delayed-spell-icon lightning"
              title={getDelayedSpellDesc(SpellCardName.LIGHTNING)}
            >
              {getDelayedSpellIcon(SpellCardName.LIGHTNING)}
            </div>
          )}
        </div>

        {/* 左侧栏：势力旗牌（势力+武将名）+ 血量宝石 */}
        <div className="player-left-column" data-ui={`player.left-column:${player.id}`}>
          <div
            className="player-faction-plate"
            style={{ backgroundImage: `url(${FACTION_PLATES[player.character.kingdom] || FACTION_PLATES[Kingdom.QUN]})` }}
          >
            <span className="player-faction-char">{getKingdomChar(player.character.kingdom)}</span>
            <span className="player-name-text">{player.character.name}</span>
          </div>
          <div className="player-hp-gems">{renderHpGems()}</div>
        </div>

        {/* 左下角手牌数金币徽章 */}
        <div className="player-hand-count" title={`手牌: ${player.handCards.length}`}>
          <span className="player-hand-value">{player.handCards.length}</span>
        </div>

        {/* 右上角 - 身份印玺（主公/忠臣/反贼/内奸）；主公始终明置，其他玩家默认隐藏，点击查看 */}
        {showIdentity && (
          <div
            className={`player-identity-badge ${getIdentityClass(player.identity)}${identityVisible ? '' : ' hidden'}`}
            data-ui={`player.identity:${player.id}`}
            title={identityVisible ? getIdentityText(player.identity) : '点击查看身份'}
            onClick={(e) => {
              e.stopPropagation();
              if (!isHuman && player.identity !== Identity.LORD) setIdentityRevealed(v => !v);
            }}
          >
            <span className="player-identity-char">
              {identityVisible ? getIdentityChar(player.identity) : '?'}
            </span>
          </div>
        )}

        {/* 右侧竖排技能铭牌（参考手游卡面，仅展示技能名） */}
        {player.character.skills.length > 0 && (
          <div className="player-skill-plaques" data-ui={`player.skill-plaques:${player.id}`}>
            {player.character.skills.map(skill => (
              <div className="player-skill-plaque" key={skill.id} title={skill.description}>
                {skill.name}
              </div>
            ))}
          </div>
        )}

        {/* 装备区 - 三排：武器、防具、马匹 */}
        <div className="player-equipment">
          <div className="equipment-slot">
            {player.equipment.weapon ? (
              <div className="equipment-item weapon" title={player.equipment.weapon.description}>
                <span className="equipment-icon">⚔️</span>
                <span className="equipment-name">{player.equipment.weapon.name}</span>
                <span className="equipment-range">[{player.equipment.weapon.range}]</span>
                <span className="equipment-suit">{player.equipment.weapon.suit}{player.equipment.weapon.number}</span>
              </div>
            ) : (
              <div className="equipment-item equipment-placeholder">武器</div>
            )}
          </div>
          <div className="equipment-slot">
            {player.equipment.armor ? (
              <div className="equipment-item armor" title={player.equipment.armor.description}>
                <span className="equipment-icon">🛡️</span>
                <span className="equipment-name">{player.equipment.armor.name}</span>
                <span className="equipment-suit">{player.equipment.armor.suit}{player.equipment.armor.number}</span>
              </div>
            ) : (
              <div className="equipment-item equipment-placeholder">防具</div>
            )}
          </div>
          <div className="equipment-slot horses-slot">
            {player.equipment.horsePlus ? (
              <div className="equipment-item horse" title={player.equipment.horsePlus.description}>
                <span className="equipment-icon">🐴</span>
                <span className="equipment-name">+1马</span>
                <span className="equipment-suit">{player.equipment.horsePlus.suit}{player.equipment.horsePlus.number}</span>
              </div>
            ) : (
              <div className="equipment-item equipment-placeholder">+1马</div>
            )}
            {player.equipment.horseMinus ? (
              <div className="equipment-item horse" title={player.equipment.horseMinus.description}>
                <span className="equipment-icon">🐴</span>
                <span className="equipment-name">-1马</span>
                <span className="equipment-suit">{player.equipment.horseMinus.suit}{player.equipment.horseMinus.number}</span>
              </div>
            ) : (
              <div className="equipment-item equipment-placeholder">-1马</div>
            )}
          </div>
        </div>

        {/* 右下角「将」字角标，参考手游卡面（不占整行） */}
        <div className="player-card-type" aria-hidden>将</div>
      </div>

      {/* 武将牌下方：座位号作为背景，计时条覆盖在座位号上方 */}
      <div className="player-seat-area" data-ui={`player.seat-area:${player.id}`}>
        {seatNumber !== undefined && (
          <div
            className="player-seat-badge"
            data-ui={`player.seat:${player.id}`}
            title="座位顺序：按此顺序行动"
          >
            {SEAT_NUMERALS[seatNumber - 1] ?? seatNumber}
          </div>
        )}

        {/* 无懈可击响应阶段 - 覆盖在座位号上方的共享计时条 */}
        {responseTimer && responseTimer.maxTime > 0 && (
          <div className="player-response-timer" data-ui={`player.response-timer:${player.id}`}>
            <div
              className="player-response-timer-bar"
              style={{
                width: `${Math.min(100, Math.max(0, (responseTimer.timeLeft / responseTimer.maxTime) * 100))}%`,
              }}
            />
          </div>
        )}

        {/* Bot 出牌阶段倒计时 - 覆盖在座位号上方 */}
        {!responseTimer && !isHuman && turnTimer && turnTimer.maxTime > 0 && (
          <div className="player-turn-timer" data-ui={`player.turn-timer:${player.id}`} title="出牌阶段倒计时">
            <div className="player-turn-timer-track">
              <div
                className="player-turn-timer-bar"
                style={{
                  width: `${Math.min(100, Math.max(0, (turnTimer.timeLeft / turnTimer.maxTime) * 100))}%`,
                }}
              />
            </div>
            <span className="player-turn-timer-text">{turnTimer.timeLeft}s</span>
          </div>
        )}
      </div>

      {/* 技能详情弹窗 - 双击武将牌显示 */}
      {showSkillDetail && (
        <div
          className="skill-detail-modal-overlay"
          data-ui="player.skills"
          onClick={(e) => {
            e.stopPropagation();
            setShowSkillDetail(false);
          }}
        >
          <div className="skill-detail-modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="skill-detail-header">
              <h3 className="skill-detail-character-name">{player.character.name}</h3>
              <button className="skill-detail-close-btn" onClick={() => setShowSkillDetail(false)}>
                ×
              </button>
            </div>
            <div className="skill-detail-body">
              <div className="skill-detail-section">
                <div className="skill-detail-section-title">武将技能</div>
                {player.character.skills.length > 0 ? (
                  <div className="skill-detail-list">
                    {player.character.skills.map(skill => (
                      <div key={skill.id} className="skill-detail-item">
                        <div className="skill-detail-name">{skill.name}</div>
                        <div className="skill-detail-description">{skill.description}</div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="skill-detail-empty">该武将没有技能</div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// 玩家武将牌：避免牌桌每秒计时等无关更新导致整块重渲染
export const PlayerAvatar = React.memo(PlayerAvatarComponent, arePlayerAvatarPropsEqual);
