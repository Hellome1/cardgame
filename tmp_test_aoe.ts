import { GameEngine } from './src/game/GameEngine';
import {
  Card, CardType, CardSuit, CardColor, GamePhase, SpellCardName, BasicCardName,
} from './src/types/game';

function makeCard(id: string, name: string, type = CardType.BASIC): Card {
  return {
    id, name, type,
    suit: CardSuit.SPADE,
    number: 1,
    color: CardColor.BLACK,
    description: '',
  };
}

async function waitFor(fn: () => boolean, timeout = 8000, step = 80): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (fn()) return true;
    await new Promise(r => setTimeout(r, step));
  }
  return false;
}

async function prepareEngine() {
  const engine: any = new GameEngine(4);
  engine.state = engine.initializeGame(4);
  engine.state.phase = GamePhase.PLAY;
  engine.state.currentPlayerIndex = 0;
  engine.state.players.forEach((p: any) => {
    p.isAI = false;
    p.handCards = [];
    p.isChained = false;
    p.character.hp = 10; p.character.maxHp = 10;
  });
  engine.state.pendingResponse = undefined;
  return engine;
}

async function caseSavagePerTarget() {
  const engine = await prepareEngine();
  const [p0, p1, p2, p3] = engine.state.players;
  const savage = makeCard('savage-1', SpellCardName.SAVAGE, CardType.SPELL);
  const attack1 = makeCard('atk-1', BasicCardName.ATTACK);
  const attack3 = makeCard('atk-3', BasicCardName.ATTACK);
  p0.handCards = [savage];
  p1.handCards = [attack1];
  p2.handCards = [];
  p3.handCards = [attack3];

  const logs: string[] = [];
  engine.onAction((a: any) => { if (a.logMessage) logs.push(a.logMessage); });

  engine.executeMultiTargetSpell(p0, savage);

  // 第一个目标应为座位2（p1），且直接进入其【杀】响应
  if (engine.state.pendingResponse?.request.targetPlayerId !== p1.id ||
      engine.state.pendingResponse?.request.responseType !== 'attack') {
    throw new Error('第一个目标未按座位顺序进入【杀】响应');
  }
  console.log(`[用例1 南蛮] 第一个目标: ${p1.id} (期望 ${p1.id})，响应类型=${engine.state.pendingResponse.request.responseType}`);

  engine.respondToAttack(p1.id, attack1.id);
  if (p1.character.hp !== 10) throw new Error('打处【杀】的目标不应受伤');

  // 等第二个目标（p2）的响应阶段
  const reachedP2 = await waitFor(() => engine.state.pendingResponse?.request.targetPlayerId === p2.id);
  if (!reachedP2) throw new Error('没有轮到座位3的目标响应');
  console.log(`  第二个目标: ${p2.id}，响应类型=${engine.state.pendingResponse?.request.responseType}`);
  engine.respondToAttack(p2.id);
  console.log(`  DEBUG p2.character.hp=${p2.character.hp} state.character.hp=${engine.state.players[2].character.hp} logs=${JSON.stringify(logs.slice(-4))}`);
  if (p2.character.hp !== 9) throw new Error('未打出【杀】的目标应受到1点伤害');

  const reachedP3 = await waitFor(() => engine.state.pendingResponse?.request.targetPlayerId === p3.id);
  if (!reachedP3) throw new Error('没有轮到座位4的目标响应');
  engine.respondToAttack(p3.id, attack3.id);

  const finished = await waitFor(() => !engine.state.pendingResponse);
  if (!finished) throw new Error('南蛮入侵未正常结束');

  console.log(`  结果: p1.character.hp=${p1.character.hp}, p2.character.hp=${p2.character.hp}, p3.character.hp=${p3.character.hp}`);
  logs.forEach(l => console.log('   -', l));
  if (p1.character.hp !== 10 || p3.character.hp !== 10) throw new Error('成功响应的目标不应受伤');
  console.log('  用例1 PASS\n');
}

async function caseArcheryNullifyPerTarget() {
  const engine = await prepareEngine();
  const [p0, p1, p2, p3] = engine.state.players;
  const archery = makeCard('arch-1', SpellCardName.ARCHERY, CardType.SPELL);
  const nullify = makeCard('null-1', SpellCardName.NULLIFICATION, CardType.SPELL);
  const keepDodge = makeCard('dodge-keep', BasicCardName.DODGE);
  p0.handCards = [archery];
  p1.handCards = [nullify, keepDodge];
  p2.handCards = [];
  p3.handCards = [];

  const logs: string[] = [];
  engine.onAction((a: any) => { if (a.logMessage) logs.push(a.logMessage); });

  engine.executeMultiTargetSpell(p0, archery);
  console.log(`[用例2 万箭] 第一个无懈目标: ${engine.state.pendingResponse?.request.nullifyTargetId} (期望 ${p1.id})`);

  // 座位2 用无懈抵消针对自己的效果
  engine.respondToNullification(p1.id, nullify.id);

  // 进入座位3（p2）自己的无懈/闪响应阶段
  const reachedP2 = await waitFor(() => engine.state.pendingResponse?.request.targetPlayerId === p2.id);
  if (!reachedP2) throw new Error('第一个目标被抵消后没有继续结算第二个目标');
  console.log(`  第二个目标的响应: target=${engine.state.pendingResponse?.request.targetPlayerId}, type=${engine.state.pendingResponse?.request.responseType}`);
  if (engine.state.pendingResponse.request.responseType !== 'dodge') throw new Error('第二个目标未进入【闪】响应阶段');

  // 第一目标（p1）应完全未受影响，且闪仍在手牌
  if (p1.character.hp !== 10) throw new Error('被无懈抵消的目标不应受伤');
  if (!p1.handCards.some(c => c.id === keepDodge.id)) throw new Error('被无懈抵消的目标不应消耗【闪】');

  engine.respondToAttack(p2.id);
  await waitFor(() => engine.state.pendingResponse?.request.targetPlayerId === p3.id);
  engine.respondToAttack(p3.id);
  const finished = await waitFor(() => !engine.state.pendingResponse);
  if (!finished) throw new Error('万箭齐发未正常结束');

  console.log(`  结果: p1.character.hp=${p1.character.hp}, p2.character.hp=${p2.character.hp}, p3.character.hp=${p3.character.hp}`);
  logs.forEach(l => console.log('   -', l));
  if (p2.character.hp !== 9 || p3.character.hp !== 9) throw new Error('未打出【闪】的目标应受到1点伤害');
  console.log('  用例2 PASS\n');
}

(async () => {
  await caseSavagePerTarget();
  await caseArcheryNullifyPerTarget();
  console.log('全部用例通过');
  process.exit(0);
})().catch(err => {
  console.error('FAIL:', err);
  process.exit(1);
});

