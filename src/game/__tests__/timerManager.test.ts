import { describe, it, expect } from 'vitest';
import { CardType, SpellCardName } from '../../types/game';
import { TimerManager } from '../TimerManager';
import { makeCard, prepareEngine, waitFor } from './helpers';

describe('TimerManager', () => {
  it('dispose 后取消未执行任务，并且不再接受新任务', async () => {
    const timers = new TimerManager();
    let fired = 0;
    timers.set(() => { fired += 1; }, 10);
    timers.set(() => { fired += 1; }, 10);
    expect(timers.pendingCount).toBe(2);

    timers.dispose();
    expect(timers.pendingCount).toBe(0);

    // 销毁后再安排任务应被忽略
    timers.set(() => { fired += 1; }, 10);
    await new Promise(r => setTimeout(r, 60));
    expect(fired).toBe(0);
  });

  it('clearAll 只取消未执行任务，之后仍可继续安排', async () => {
    const timers = new TimerManager();
    let fired = 0;
    timers.set(() => { fired += 1; }, 10);
    timers.clearAll();
    expect(timers.pendingCount).toBe(0);

    timers.set(() => { fired += 1; }, 10);
    await new Promise(r => setTimeout(r, 60));
    expect(fired).toBe(1);
    timers.dispose();
  });
});

describe('GameEngine.dispose', () => {
  it('销毁后不再推进逐目标结算', async () => {
    const engine = prepareEngine();
    const [p0, p1] = engine.state.players;
    const iron = makeCard('iron-dispose', SpellCardName.IRON_CHAIN, CardType.SPELL);
    p0.handCards = [iron];

    engine.executeIronChainSpell(p0, iron, [p1, p0]);
    expect(await waitFor(() => p0.isChained)).toBe(true);

    // 第二个目标的结算由延时任务推进，销毁引擎后应被取消
    engine.dispose();
    await new Promise(r => setTimeout(r, 2200));
    expect(p1.isChained).toBe(false);
    expect(engine.state.pendingResponse).toBeTruthy();
  });
});
