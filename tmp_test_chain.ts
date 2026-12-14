import { GameEngine } from './src/game/GameEngine';
import { Card, CardType, CardSuit, CardColor, GamePhase, SpellCardName } from './src/types/game';

function makeCard(id: string, name: string): Card {
  return {
    id,
    name,
    type: CardType.SPELL,
    suit: CardSuit.SPADE,
    number: 1,
    color: CardColor.BLACK,
    description: '',
  };
}

async function prepareEngine() {
  const engine: any = new GameEngine(4);
  engine.state = engine.initializeGame(4);
  engine.state.phase = GamePhase.PLAY;
  engine.state.currentPlayerIndex = 0;

  // 全部设为非 AI，避免 AI 自动打出无懈，便于精确控制每个响应阶段
  engine.state.players.forEach((p: any) => {
    p.isAI = false;
    p.handCards = [];
    p.isChained = false;
  });
  engine.state.pendingResponse = undefined;
  return engine;
}

async function caseNoNullification() {
  const engine = await prepareEngine();
  const [p0, p1] = engine.state.players;
  const iron = makeCard('iron-1', SpellCardName.IRON_CHAIN);
  p0.handCards = [iron];

  const logs: string[] = [];
  engine.onAction((action: any) => { if (action.logMessage) logs.push(action.logMessage); });

  // 故意按非座位顺序传入目标：先座位2，再座位1
  const ok = engine.executeIronChainSpell(p0, iron, [p1, p0]);
  if (!ok) throw new Error('executeIronChainSpell 返回 false');
  const firstTarget = engine.state.pendingResponse?.request.nullifyTargetId;
  console.log(`[用例1 无人无懈] 第一个响应目标: ${firstTarget} (期望 ${p0.id})`);
  if (firstTarget !== p0.id) throw new Error('目标未按座位顺序排序');

  await new Promise(r => setTimeout(r, 3000));
  console.log(`  结果: p0.isChained=${p0.isChained}, p1.isChained=${p1.isChained}`);
  logs.forEach(l => console.log('   -', l));
  if (!p0.isChained || !p1.isChained) throw new Error('两个目标都应进入连环状态');
  if (engine.state.pendingResponse) throw new Error('结算完成后 pendingResponse 未清理');
  console.log('  用例1 PASS\n');
}

async function caseNullifyFirstTarget() {
  const engine = await prepareEngine();
  const [p0, p1] = engine.state.players;
  const iron = makeCard('iron-2', SpellCardName.IRON_CHAIN);
  const nullify1 = makeCard('null-1', SpellCardName.NULLIFICATION);
  const nullify2 = makeCard('null-2', SpellCardName.NULLIFICATION);
  p0.handCards = [iron];
  // p1 持两张无懈：一张抵消 p0 的目标结算，一张留给自己作为目标时的响应阶段
  p1.handCards = [nullify1, nullify2];

  const logs: string[] = [];
  engine.onAction((action: any) => { if (action.logMessage) logs.push(action.logMessage); });

  engine.executeIronChainSpell(p0, iron, [p1, p0]);
  const firstTarget = engine.state.pendingResponse?.request.nullifyTargetId;
  console.log(`[用例2 第一个目标被无懈] 第一个响应目标: ${firstTarget} (期望 ${p0.id})`);

  const used = engine.respondToNullification(p1.id, nullify1.id);
  console.log('  p1 对第一个目标使用无懈可击:', used);

  // 等待反无懈轮次结束 + 第一个目标结算 + 进入第二个目标自己的无懈可击响应阶段
  await new Promise(r => setTimeout(r, 4600));

  const pending = engine.state.pendingResponse;
  console.log(`  第二个目标的响应阶段: nullifyTargetId=${pending?.request.nullifyTargetId} (期望 ${p1.id})`);
  console.log(`  本轮可响应名单: ${JSON.stringify(pending?.request.nullifyPendingIds)}`);
  if (!pending) throw new Error('第二个目标没有单独的无懈可击响应阶段');
  if (pending.request.nullifyTargetId !== p1.id) throw new Error('第二个响应阶段目标错误');
  if (!pending.request.nullifyPendingIds?.includes(p1.id)) throw new Error('第二个目标未获得无懈可击响应机会');
  if (p0.isChained !== false) throw new Error('第一个目标应被无懈可击抵消，但仍进入连环状态');

  // 第二个目标自己放弃无懈
  engine.declineNullification(p1.id);
  await new Promise(r => setTimeout(r, 800));

  console.log(`  结果: p0.isChained=${p0.isChained}, p1.isChained=${p1.isChained}`);
  console.log(`  pendingResponse=${engine.state.pendingResponse ? '存在' : '已清理'}`);
  logs.forEach(l => console.log('   -', l));
  if (p1.isChained !== true) throw new Error('第二个目标放弃无懈后应进入连环状态');
  if (engine.state.pendingResponse) throw new Error('结算完成后 pendingResponse 未清理');
  console.log('  用例2 PASS\n');
}

(async () => {
  await caseNoNullification();
  await caseNullifyFirstTarget();
  console.log('全部用例通过');
  process.exit(0);
})().catch(err => {
  console.error('FAIL:', err);
  process.exit(1);
});
