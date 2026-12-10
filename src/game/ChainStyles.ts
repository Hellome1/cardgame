// 铁索连环外观风格（AI 生成的资源图），可在开始界面的「游戏资源预览」中选择
export interface ChainStyle {
  id: string;
  name: string;
  description: string;
  url: string;
}

export const CHAIN_STYLES: ChainStyle[] = [
  {
    id: 'steel',
    name: '写实黑铁',
    description: '枪灰钢铁、冷白高光',
    url: '/chains/chain_steel.png',
  },
  {
    id: 'bronze',
    name: '青铜古锈',
    description: '青铜绿锈、厚重古朴',
    url: '/chains/chain_bronze.png',
  },
  {
    id: 'rune',
    name: '符文黑铁',
    description: '黑铁锁扣、紫色符文微光',
    url: '/chains/chain_rune.png',
  },
  {
    id: 'silver',
    name: '霜银',
    description: '亮银冷光、霜纹细节',
    url: '/chains/chain_silver.png',
  },
];

const STORAGE_KEY = 'chain_style_v1';
const DEFAULT_STYLE_ID = 'steel';

export function getSelectedChainStyleId(): string {
  try {
    const id = localStorage.getItem(STORAGE_KEY);
    return CHAIN_STYLES.some(style => style.id === id) ? id as string : DEFAULT_STYLE_ID;
  } catch {
    return DEFAULT_STYLE_ID;
  }
}

export function setSelectedChainStyleId(id: string) {
  try {
    localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // 存储不可用时忽略
  }
}

export function getSelectedChainStyle(): ChainStyle {
  const id = getSelectedChainStyleId();
  return CHAIN_STYLES.find(style => style.id === id) ?? CHAIN_STYLES[0];
}
