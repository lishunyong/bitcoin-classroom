#!/usr/bin/env node
/**
 * 《智能物流信息技术》— ₿ 比特币区块链沉浸式互动式教学（局域网离线课堂版）
 * Zero-dependency Node.js server (http, crypto, fs, path, os + SSE).
 * Chongqing Jiaotong University · School of Economics & Management
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const BtcCrypto = require('./public/js/crypto.js');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const TEACHER_PIN = String(process.env.TEACHER_PIN || '2026');
const COIN = 10000; // 1.0000 teaching coin = 10000 units (exact integer math)
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const STATE_FILE = path.join(DATA_DIR, 'chain_state.json');

const DEFAULT_DIFFICULTY_BITS = 17;
const DEFAULT_HALVING_INTERVAL = 10;
const INITIAL_REWARD_COINS = 50;
const FAUCET_AMOUNT = 10 * COIN; // 10.00 coins
const TARGET_BLOCK_MS = 18000; // Classroom target block time for dynamic difficulty demo
const DIFFICULTY_ADJUST_INTERVAL = 5;

const LOGISTICS_MEMOS = [
  '渝欧班列运费结算',
  '果园港冷链仓储费',
  '西部陆海新通道保费',
  '寸滩保税仓提货单',
  '新能源重卡充电结算',
  '智慧托盘押金退还',
  '跨境集装箱清关费',
  '生鲜冷链温控服务费'
];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};

// ==================== LAN IP Discovery ====================
function getLanUrls() {
  const ifaces = os.networkInterfaces();
  const urls = [];
  for (const name of Object.keys(ifaces)) {
    for (const info of ifaces[name] || []) {
      const fam = typeof info.family === 'string' ? info.family : String(info.family);
      if ((fam === 'IPv4' || fam === '4') && !info.internal) {
        urls.push({
          iface: name,
          ip: info.address,
          studentUrl: `http://${info.address}:${PORT}`,
          instructorUrl: `http://${info.address}:${PORT}/instructor`
        });
      }
    }
  }
  // Prefer private LAN ranges first (192.168, 10., 172.16-31)
  urls.sort((a, b) => {
    const score = (ip) => ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : 2;
    return score(a.ip) - score(b.ip);
  });
  return urls;
}

// ==================== Helpers ====================
function fmtCoins(units) {
  return (Number(units || 0) / COIN).toFixed(2);
}

function epochRewardUnits(height, halvingInterval = state.config.halvingInterval) {
  const epoch = Math.floor(Math.max(0, height) / Math.max(1, halvingInterval));
  if (epoch >= 32) return 0;
  const raw = Math.floor((INITIAL_REWARD_COINS * COIN) / Math.pow(2, epoch));
  return raw;
}

function totalScheduledSupplyUnits(halvingInterval = state.config.halvingInterval) {
  let total = 0;
  for (let e = 0; e < 32; e++) {
    const r = Math.floor((INITIAL_REWARD_COINS * COIN) / Math.pow(2, e));
    if (r === 0) break;
    total += r * halvingInterval;
  }
  return total;
}

function nowIso() {
  return new Date().toISOString();
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// ==================== Genesis & Fresh State ====================
function createAiNodes() {
  const defs = [
    { id: 'ai-satoshi-mini', name: 'AI节点·小聪', role: 'ai', seed: 'cqjtu-ai-node-xiaocong-2026' },
    { id: 'ai-satoshi-2', name: 'AI节点·中本聪二号', role: 'ai', seed: 'cqjtu-ai-node-nakamoto2-2026' },
    { id: 'ai-hash-kun', name: 'AI节点·哈希君', role: 'ai', seed: 'cqjtu-ai-node-hashjun-2026' }
  ];
  return defs.map((d) => {
    const priv = BtcCrypto.sha256(d.seed);
    const wallet = BtcCrypto.deriveWalletFromPrivateKey(priv);
    return {
      id: d.id,
      name: d.name,
      role: 'ai',
      address: wallet.address,
      pubKey: wallet.pubKeyCompressed,
      privateKey: wallet.privateKey, // server-side only, stripped in public state
      online: true,
      lastSeen: Date.now()
    };
  });
}

function createFaucetKey() {
  const priv = BtcCrypto.sha256('cqjtu-system-faucet-genesis-2026');
  return BtcCrypto.deriveWalletFromPrivateKey(priv);
}

const FAUCET_WALLET = createFaucetKey();

function buildInitialState() {
  const aiNodes = createAiNodes();
  const ts = Date.now();

  // Genesis block gives initial treasury coins to faucet + 3 AI nodes so AI nodes can send realistic txs right away
  const genesisOutputs = [
    { address: FAUCET_WALLET.address, amount: 2000 * COIN, label: '教学水龙头储备' },
    { address: aiNodes[0].address, amount: 20 * COIN, label: aiNodes[0].name },
    { address: aiNodes[1].address, amount: 20 * COIN, label: aiNodes[1].name },
    { address: aiNodes[2].address, amount: 20 * COIN, label: aiNodes[2].name }
  ];
  const genesisCoinbase = {
    txId: BtcCrypto.sha256('genesis-cqjtu-2026-smart-logistics'),
    isCoinbase: true,
    inputs: [],
    outputs: genesisOutputs,
    timestamp: ts,
    memo: '重庆交通大学《智能物流信息技术》创世区块 · 2026',
    miner: '创世系统',
    fee: 0
  };
  const merkleRoot = BtcCrypto.computeMerkleRoot([genesisCoinbase.txId]);
  const header = {
    height: 0,
    prevHash: '0'.repeat(64),
    merkleRoot,
    timestamp: ts,
    difficultyBits: DEFAULT_DIFFICULTY_BITS,
    nonce: 0
  };
  const blockHash = BtcCrypto.computeBlockHash(header);

  const genesisBlock = {
    ...header,
    hash: blockHash,
    miner: '创世系统',
    minerAddress: FAUCET_WALLET.address,
    reward: 0,
    fees: 0,
    txs: [genesisCoinbase]
  };

  return {
    version: 1,
    createdAt: nowIso(),
    config: {
      difficultyBits: DEFAULT_DIFFICULTY_BITS,
      halvingInterval: DEFAULT_HALVING_INTERVAL,
      aiNodesPaused: false,
      targetBlockMs: TARGET_BLOCK_MS,
      difficultyAdjustInterval: DIFFICULTY_ADJUST_INTERVAL,
      initialRewardCoins: INITIAL_REWARD_COINS
    },
    aiNodes,
    students: {}, // address -> { address, nickname, studentIdSuffix, pubKey, joinedAt, lastSeen, minedBlocks, validTxs, verifications, attacksAttempted, faucetReceived }
    blocks: [genesisBlock],
    mempool: [],
    attackLogs: [], // { id, time, type, actor, detail, blocked, reason }
    eventsLog: [
      {
        id: 'evt-0',
        time: ts,
        kind: 'block',
        actor: '创世系统',
        summary: '创世区块 #0 已生成，3 个 AI 伴随节点与教学水龙头就绪'
      }
    ],
    difficultyHistory: [
      { height: 0, bits: DEFAULT_DIFFICULTY_BITS, time: ts, elapsedMs: 0 }
    ]
  };
}

let state = null;
let saveTimer = null;

function loadState() {
  ensureDir(DATA_DIR);
  if (fs.existsSync(STATE_FILE)) {
    try {
      const raw = fs.readFileSync(STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.blocks) && parsed.blocks.length > 0 && Array.isArray(parsed.aiNodes)) {
        state = parsed;
        console.log(`[Storage] 已恢复链上状态：区块高度 #${state.blocks.length - 1}，内存池 ${state.mempool.length} 笔，学生 ${Object.keys(state.students || {}).length} 人`);
        return;
      }
    } catch (err) {
      console.warn('[Storage] 读取历史状态失败，重新初始化创世链:', err.message);
    }
  }
  state = buildInitialState();
  saveStateNow();
}

function saveStateNow() {
  try {
    ensureDir(DATA_DIR);
    const tmp = STATE_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, STATE_FILE);
  } catch (err) {
    console.error('[Storage] 持久化失败:', err.message);
  }
}

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(saveStateNow, 400);
}

// ==================== UTXO Engine ====================
function computeUtxoSet(includeMempool = false) {
  const utxos = new Map(); // `${txId}:${vout}` -> { txId, vout, address, amount, height, confirmed, memo, isCoinbase }
  for (const blk of state.blocks) {
    for (const tx of blk.txs || []) {
      for (const inp of tx.inputs || []) {
        utxos.delete(`${inp.txId}:${inp.vout}`);
      }
      (tx.outputs || []).forEach((out, idx) => {
        utxos.set(`${tx.txId}:${idx}`, {
          txId: tx.txId,
          vout: idx,
          address: out.address,
          amount: Number(out.amount),
          height: blk.height,
          confirmed: true,
          memo: tx.memo || '',
          isCoinbase: !!tx.isCoinbase
        });
      });
    }
  }
  if (includeMempool) {
    for (const tx of state.mempool) {
      for (const inp of tx.inputs || []) {
        utxos.delete(`${inp.txId}:${inp.vout}`);
      }
      (tx.outputs || []).forEach((out, idx) => {
        utxos.set(`${tx.txId}:${idx}`, {
          txId: tx.txId,
          vout: idx,
          address: out.address,
          amount: Number(out.amount),
          height: null, // Unconfirmed: NEVER display #-1!
          confirmed: false,
          memo: tx.memo || '',
          isCoinbase: false
        });
      });
    }
  }
  return utxos;
}

function getMempoolSpentKeys() {
  const spent = new Set();
  for (const tx of state.mempool) {
    for (const inp of tx.inputs || []) {
      spent.add(`${inp.txId}:${inp.vout}`);
    }
  }
  return spent;
}

function getAddressDisplayName(addr) {
  if (!addr) return '未知地址';
  if (addr === FAUCET_WALLET.address) return '教学水龙头';
  const ai = state.aiNodes.find((n) => n.address === addr);
  if (ai) return ai.name;
  const st = state.students[addr];
  if (st) return st.displayName || `${st.nickname}(${st.studentIdSuffix})`;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

// ==================== Validation Logic ====================
function validateTransaction(tx, opts = {}) {
  const confirmedUtxos = computeUtxoSet(false);
  const mempoolSpent = opts.ignoreMempool ? new Set() : getMempoolSpentKeys();
  const blockSpent = opts.localSpentSet || new Set();

  if (!tx || !Array.isArray(tx.inputs) || !Array.isArray(tx.outputs)) {
    return { ok: false, code: 'MALFORMED', reason: '交易数据结构不完整' };
  }
  if (tx.inputs.length === 0) {
    return { ok: false, code: 'NO_INPUTS', reason: '普通交易必须包含至少 1 个 UTXO 输入' };
  }
  if (tx.outputs.length === 0) {
    return { ok: false, code: 'NO_OUTPUTS', reason: '交易必须包含至少 1 个输出' };
  }

  // Signature verification
  const sigCheck = BtcCrypto.verifyTransactionSignature(tx);
  if (!sigCheck.ok) {
    return { ok: false, code: 'BAD_SIGNATURE', reason: sigCheck.reason };
  }

  const seenInTx = new Set();
  let inputSum = 0;
  const derivedAddr = sigCheck.derivedAddr;

  for (const inp of tx.inputs) {
    const key = `${inp.txId}:${inp.vout}`;
    if (seenInTx.has(key)) {
      return { ok: false, code: 'DUPLICATE_INPUT', reason: `同一笔交易内重复引用了 UTXO (${key.slice(0, 12)}…)` };
    }
    seenInTx.add(key);

    if (blockSpent.has(key)) {
      return { ok: false, code: 'DOUBLE_SPEND_BLOCK', reason: `区块内存在双花冲突：UTXO ${inp.txId.slice(0, 8)}…:${inp.vout} 已被消费` };
    }
    if (mempoolSpent.has(key)) {
      return { ok: false, code: 'DOUBLE_SPEND_MEMPOOL', reason: `检测到双花攻击！UTXO ${inp.txId.slice(0, 8)}…:${inp.vout} 已在内存池中被另一笔待确认交易锁定` };
    }

    let utxo = confirmedUtxos.get(key);
    // Allow spending confirmed UTXOs or mempool outputs if chained in classroom
    if (!utxo && opts.allowChainedMempool) {
      const memUtxos = computeUtxoSet(true);
      utxo = memUtxos.get(key);
    }
    if (!utxo) {
      return { ok: false, code: 'UTXO_NOT_FOUND', reason: `引用的 UTXO (${inp.txId.slice(0, 8)}…:${inp.vout}) 不存在或已被花掉` };
    }
    if (utxo.address !== derivedAddr) {
      return { ok: false, code: 'OWNER_MISMATCH', reason: `无权花费该 UTXO：签名公钥地址 (${derivedAddr.slice(0, 8)}…) 与锁定的地址 (${utxo.address.slice(0, 8)}…) 不匹配` };
    }
    inputSum += Number(utxo.amount);
  }

  let outputSum = 0;
  for (const out of tx.outputs) {
    const amt = Number(out.amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      return { ok: false, code: 'INVALID_AMOUNT', reason: '交易输出金额必须为正数' };
    }
    if (!out.address || typeof out.address !== 'string') {
      return { ok: false, code: 'INVALID_ADDRESS', reason: '交易输出地址无效' };
    }
    outputSum += Math.round(amt);
  }

  if (inputSum < outputSum) {
    return {
      ok: false,
      code: 'INSUFFICIENT_FUNDS',
      reason: `输入总额 (${fmtCoins(inputSum)}) 小于输出总额 (${fmtCoins(outputSum)})，无法凭空增发！`
    };
  }

  const fee = inputSum - outputSum;
  return { ok: true, inputSum, outputSum, fee, derivedAddr };
}

function validateBlock(blk) {
  const tip = state.blocks[state.blocks.length - 1];
  const expectedHeight = tip.height + 1;
  if (!blk || typeof blk !== 'object') {
    return { ok: false, code: 'MALFORMED_BLOCK', reason: '区块格式无效' };
  }
  if (blk.height !== expectedHeight) {
    return { ok: false, code: 'BAD_HEIGHT', reason: `区块高度不连续：期望 #${expectedHeight}，收到 #${blk.height}` };
  }
  if (blk.prevHash !== tip.hash) {
    return { ok: false, code: 'BAD_PREV_HASH', reason: `前序哈希指针断裂：期望 ${tip.hash.slice(0, 12)}…，收到 ${String(blk.prevHash || '').slice(0, 12)}…` };
  }
  if (!Array.isArray(blk.txs) || blk.txs.length === 0) {
    return { ok: false, code: 'EMPTY_TXS', reason: '区块必须至少包含 1 笔 Coinbase 奖励交易' };
  }

  const txIds = blk.txs.map((t) => t.txId);
  const expectedMerkle = BtcCrypto.computeMerkleRoot(txIds);
  if (blk.merkleRoot !== expectedMerkle) {
    return { ok: false, code: 'BAD_MERKLE_ROOT', reason: 'Merkle Root 与交易列表重算结果不一致' };
  }

  const expectedHash = BtcCrypto.computeBlockHash(blk);
  if (blk.hash !== expectedHash) {
    return { ok: false, code: 'BAD_BLOCK_HASH', reason: '区块哈希与区块头重算结果不一致' };
  }

  const requiredBits = state.config.difficultyBits;
  if (Number(blk.difficultyBits) !== requiredBits) {
    return { ok: false, code: 'BAD_DIFFICULTY', reason: `难度位数不符：当前全网要求 ${requiredBits} bits` };
  }
  if (!BtcCrypto.checkPowBits(blk.hash, requiredBits)) {
    return { ok: false, code: 'POW_FAILED', reason: `工作量证明未达标：当前哈希前导零位数不足 ${requiredBits} bits` };
  }

  // Validate Coinbase & regular transactions
  const coinbase = blk.txs[0];
  if (!coinbase || !coinbase.isCoinbase) {
    return { ok: false, code: 'MISSING_COINBASE', reason: '区块首笔交易必须是 Coinbase 挖矿奖励交易' };
  }

  const localSpent = new Set();
  let totalFees = 0;
  for (let i = 1; i < blk.txs.length; i++) {
    const res = validateTransaction(blk.txs[i], { ignoreMempool: true, localSpentSet: localSpent });
    if (!res.ok) {
      return { ok: false, code: `TX_${res.code}`, reason: `区块内第 ${i + 1} 笔交易无效：${res.reason}` };
    }
    for (const inp of blk.txs[i].inputs) {
      localSpent.add(`${inp.txId}:${inp.vout}`);
    }
    totalFees += res.fee;
  }

  const allowedReward = epochRewardUnits(expectedHeight);
  const coinbaseOutSum = (coinbase.outputs || []).reduce((acc, o) => acc + Number(o.amount || 0), 0);
  if (coinbaseOutSum > allowedReward + totalFees) {
    return {
      ok: false,
      code: 'INVALID_COINBASE_OVERISSUANCE',
      reason: `共识规则拦截：伪造超发 Coinbase！当前高度 #${expectedHeight} 法定区块奖励为 ${fmtCoins(allowedReward)} 币 + 手续费 ${fmtCoins(totalFees)} 币 = ${fmtCoins(allowedReward + totalFees)} 币，但该区块试图凭空增发 ${fmtCoins(coinbaseOutSum)} 币！`
    };
  }

  return { ok: true, totalFees, allowedReward, coinbaseOutSum };
}

// ==================== SSE Broadcast ====================
const sseClients = new Set();

function sendSse(res, event, data) {
  try {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  } catch (e) {
    sseClients.delete(res);
  }
}

function broadcast(event, data) {
  for (const res of sseClients) {
    sendSse(res, event, data);
  }
}

// Keepalive ping every 15s for flaky campus Wi-Fi
setInterval(() => {
  for (const res of sseClients) {
    try {
      res.write(': keepalive\n\n');
    } catch (e) {
      sseClients.delete(res);
    }
  }
}, 15000);

function pushEventLog(kind, actor, summary, extra = {}) {
  const evt = {
    id: `evt-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    time: Date.now(),
    kind,
    actor,
    summary,
    ...extra
  };
  state.eventsLog.unshift(evt);
  if (state.eventsLog.length > 80) state.eventsLog.length = 80;
  return evt;
}

function logAttack(type, actor, detail, blocked, reason) {
  const rec = {
    id: `atk-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    time: nowIso(),
    timestamp: Date.now(),
    type,
    actor: actor || '匿名节点',
    detail,
    blocked,
    reason
  };
  state.attackLogs.unshift(rec);
  if (state.attackLogs.length > 200) state.attackLogs.length = 200;
  pushEventLog('attack', rec.actor, `${blocked ? '拦截' : '记录'}【${type}】：${reason}`, { attackType: type });
  broadcast('attack', rec);
  broadcast('gossip', { kind: 'alert', from: rec.actor, label: type, time: Date.now() });
  scheduleSave();
  return rec;
}

// ==================== Public State Builder ====================
function getEconomicsSummary() {
  const tipHeight = state.blocks.length - 1;
  const halvingInterval = state.config.halvingInterval;
  const currentEpoch = Math.floor(tipHeight / halvingInterval);
  const nextHeight = tipHeight + 1;
  const nextReward = epochRewardUnits(nextHeight);
  const totalSupply = totalScheduledSupplyUnits(halvingInterval);
  // Count mined coinbase rewards (excluding genesis treasury setup for fair issuance progress)
  let issuedUnits = 0;
  for (let i = 1; i < state.blocks.length; i++) {
    const b = state.blocks[i];
    if (b.isFaucetBlock) continue;
    issuedUnits += Number(b.reward || 0);
  }
  const schedule = [];
  for (let e = 0; e < 6; e++) {
    const r = Math.floor((INITIAL_REWARD_COINS * COIN) / Math.pow(2, e));
    schedule.push({
      epoch: e + 1,
      startHeight: e * halvingInterval,
      endHeight: (e + 1) * halvingInterval - 1,
      rewardCoins: fmtCoins(r),
      epochSupplyCoins: fmtCoins(r * halvingInterval),
      active: currentEpoch === e
    });
  }
  const blocksToHalving = halvingInterval - (nextHeight % halvingInterval || halvingInterval);
  return {
    tipHeight,
    currentEpoch: currentEpoch + 1,
    halvingInterval,
    initialRewardCoins: INITIAL_REWARD_COINS,
    nextBlockRewardUnits: nextReward,
    nextBlockRewardCoins: fmtCoins(nextReward),
    blocksToHalving: nextHeight % halvingInterval === 0 ? 0 : blocksToHalving,
    issuedUnits,
    issuedCoins: fmtCoins(issuedUnits),
    totalSupplyUnits: totalSupply,
    totalSupplyCoins: fmtCoins(totalSupply),
    issuancePercent: totalSupply > 0 ? Math.min(100, Number(((issuedUnits / totalSupply) * 100).toFixed(2))) : 0,
    schedule,
    difficultyBits: state.config.difficultyBits,
    difficultyAdjustInterval: state.config.difficultyAdjustInterval,
    targetBlockSec: Math.round(state.config.targetBlockMs / 1000)
  };
}

function getPublicState() {
  const confirmedUtxos = Array.from(computeUtxoSet(false).values());
  const mempoolSpent = getMempoolSpentKeys();
  const utxosAnnotated = confirmedUtxos.map((u) => ({
    ...u,
    lockedInMempool: mempoolSpent.has(`${u.txId}:${u.vout}`)
  }));

  // Also include mempool outputs as unconfirmed UTXOs (height: null -> UI shows 待确认（内存池）)
  for (const tx of state.mempool) {
    (tx.outputs || []).forEach((out, idx) => {
      utxosAnnotated.push({
        txId: tx.txId,
        vout: idx,
        address: out.address,
        amount: Number(out.amount),
        height: null,
        confirmed: false,
        lockedInMempool: false,
        memo: tx.memo || '',
        isCoinbase: false
      });
    });
  }

  const tipHeight = state.blocks.length - 1;
  const now = Date.now();

  const nodes = [
    ...state.aiNodes.map((n) => ({
      id: n.id,
      name: n.name,
      role: 'ai',
      address: n.address,
      status: state.config.aiNodesPaused ? 'paused' : 'online',
      syncedHeight: tipHeight
    })),
    ...Object.values(state.students).map((s) => ({
      id: s.address,
      name: s.displayName || `${s.nickname}(${s.studentIdSuffix})`,
      role: 'student',
      address: s.address,
      status: (now - (s.lastSeen || 0) < 120000) ? 'online' : 'idle',
      syncedHeight: tipHeight,
      minedBlocks: s.minedBlocks || 0,
      validTxs: s.validTxs || 0,
      verifications: s.verifications || 0,
      attacksAttempted: s.attacksAttempted || 0
    }))
  ];

  // Leaderboard
  const minerCounts = {};
  for (const b of state.blocks) {
    if (b.height === 0 || b.isFaucetBlock) continue;
    const m = b.miner || '未知矿工';
    minerCounts[m] = minerCounts[m] || { miner: m, blocks: 0, rewards: 0, fees: 0 };
    minerCounts[m].blocks += 1;
    minerCounts[m].rewards += Number(b.reward || 0);
    minerCounts[m].fees += Number(b.fees || 0);
  }
  const leaderboard = Object.values(minerCounts)
    .sort((a, b) => b.blocks - a.blocks || b.rewards - a.rewards)
    .map((x) => ({
      miner: x.miner,
      blocks: x.blocks,
      rewardsCoins: fmtCoins(x.rewards),
      feesCoins: fmtCoins(x.fees)
    }));

  const addressLabels = {
    [FAUCET_WALLET.address]: '教学水龙头'
  };
  for (const n of state.aiNodes) addressLabels[n.address] = n.name;
  for (const s of Object.values(state.students)) {
    addressLabels[s.address] = s.displayName || `${s.nickname}(${s.studentIdSuffix})`;
  }

  return {
    config: state.config,
    tipHeight,
    coinUnit: COIN,
    blocks: state.blocks,
    mempool: state.mempool,
    utxos: utxosAnnotated,
    nodes,
    addressLabels,
    leaderboard,
    economics: getEconomicsSummary(),
    difficultyHistory: state.difficultyHistory.slice(-30),
    attackLogs: state.attackLogs.slice(0, 40),
    eventsLog: state.eventsLog.slice(0, 35),
    stats: {
      totalBlocks: state.blocks.length,
      minedBlocks: state.blocks.filter((b) => b.height > 0 && !b.isFaucetBlock).length,
      totalTxs: state.blocks.reduce((a, b) => a + (b.txs || []).length, 0),
      mempoolCount: state.mempool.length,
      studentCount: Object.keys(state.students).length,
      onlineSseClients: sseClients.size,
      attackBlockedCount: state.attackLogs.filter((a) => a.blocked).length,
      totalVerifications: Object.values(state.students).reduce((a, s) => a + (s.verifications || 0), 0)
    },
    lanUrls: getLanUrls(),
    serverTime: Date.now()
  };
}

function broadcastState() {
  broadcast('state', getPublicState());
}

// ==================== Faucet Helper (Real Confirmed Block) ====================
function issueFaucetToAddress(targetAddress, amountUnits, label, memoText = '课堂登录自动水龙头发放') {
  const utxos = Array.from(computeUtxoSet(false).values()).filter(
    (u) => u.address === FAUCET_WALLET.address && !getMempoolSpentKeys().has(`${u.txId}:${u.vout}`)
  );
  utxos.sort((a, b) => b.amount - a.amount);
  let collected = 0;
  const inputs = [];
  for (const u of utxos) {
    inputs.push({ txId: u.txId, vout: u.vout, address: u.address });
    collected += u.amount;
    if (collected >= amountUnits) break;
  }
  const ts = Date.now();
  const outputs = [{ address: targetAddress, amount: amountUnits }];
  const change = collected - amountUnits;
  if (change > 0) outputs.push({ address: FAUCET_WALLET.address, amount: change });

  let faucetTx;
  if (inputs.length > 0 && collected >= amountUnits) {
    faucetTx = BtcCrypto.signTransaction({
      inputs,
      outputs,
      timestamp: ts,
      memo: memoText
    }, FAUCET_WALLET);
    faucetTx.fromLabel = '教学水龙头';
    faucetTx.toLabel = label;
    faucetTx.fee = 0;
  } else {
    // Fallback if treasury depleted: mint special teaching faucet coinbase
    faucetTx = {
      txId: BtcCrypto.sha256(`faucet-${targetAddress}-${ts}-${Math.random()}`),
      isCoinbase: true,
      inputs: [],
      outputs: [{ address: targetAddress, amount: amountUnits }],
      timestamp: ts,
      memo: memoText,
      miner: '教学水龙头',
      fee: 0
    };
  }

  // Wrap in a confirmed lightweight faucet block so students get a REAL block height (never #-1)
  const tip = state.blocks[state.blocks.length - 1];
  const height = tip.height + 1;
  const merkleRoot = BtcCrypto.computeMerkleRoot([faucetTx.txId]);
  const header = {
    height,
    prevHash: tip.hash,
    merkleRoot,
    timestamp: ts,
    difficultyBits: state.config.difficultyBits,
    nonce: 0
  };
  const blk = {
    ...header,
    hash: BtcCrypto.computeBlockHash(header),
    miner: '教学水龙头（确认）',
    minerAddress: FAUCET_WALLET.address,
    reward: 0,
    fees: 0,
    isFaucetBlock: true,
    txs: [faucetTx]
  };
  state.blocks.push(blk);
  pushEventLog('faucet', '教学水龙头', `向 ${label} 发放 ${fmtCoins(amountUnits)} 教学币（区块 #${height} 已确认）`);
  broadcast('gossip', { kind: 'faucet', from: '教学水龙头', label: `空投 ${fmtCoins(amountUnits)} 币`, time: ts });
  scheduleSave();
  return { tx: faucetTx, block: blk };
}

// ==================== Autonomous AI Peer Nodes ====================
function aiTick() {
  if (state.config.aiNodesPaused) return;
  if (state.mempool.length >= 6) return; // keep mempool lively but uncluttered

  const aiNodes = state.aiNodes;
  const fromIdx = Math.floor(Math.random() * aiNodes.length);
  const fromNode = aiNodes[fromIdx];

  // Pick a recipient: 75% another AI node, 25% a random online student
  const studentList = Object.values(state.students);
  let toAddress = '';
  let toName = '';
  if (studentList.length > 0 && Math.random() < 0.25) {
    const s = studentList[Math.floor(Math.random() * studentList.length)];
    toAddress = s.address;
    toName = s.displayName || s.nickname;
  } else {
    const toNode = aiNodes[(fromIdx + 1 + Math.floor(Math.random() * (aiNodes.length - 1))) % aiNodes.length];
    toAddress = toNode.address;
    toName = toNode.name;
  }

  const spentKeys = getMempoolSpentKeys();
  const avail = Array.from(computeUtxoSet(false).values()).filter(
    (u) => u.address === fromNode.address && !spentKeys.has(`${u.txId}:${u.vout}`)
  );
  if (avail.length === 0) return;

  avail.sort((a, b) => b.amount - a.amount);
  const u = avail[0];
  const fee = Math.min(2000, Math.floor(u.amount * 0.02)); // 0.20 coin max fee
  const sendUnits = Math.max(COIN, Math.min(u.amount - fee, (Math.floor(Math.random() * 3) + 1) * COIN));
  if (u.amount < sendUnits + fee) return;

  const outputs = [{ address: toAddress, amount: sendUnits }];
  const change = u.amount - sendUnits - fee;
  if (change > 0) outputs.push({ address: fromNode.address, amount: change });

  const memo = LOGISTICS_MEMOS[Math.floor(Math.random() * LOGISTICS_MEMOS.length)];
  const rawTx = {
    inputs: [{ txId: u.txId, vout: u.vout, address: fromNode.address }],
    outputs,
    timestamp: Date.now(),
    memo
  };
  const signed = BtcCrypto.signTransaction(rawTx, {
    privateKey: fromNode.privateKey,
    pubKeyCompressed: fromNode.pubKey
  });
  signed.fromLabel = fromNode.name;
  signed.toLabel = toName;
  signed.fee = fee;
  signed.inputSum = u.amount;
  signed.outputSum = sendUnits + change;
  signed.isAi = true;

  const check = validateTransaction(signed);
  if (!check.ok) return;

  state.mempool.push(signed);
  pushEventLog('tx', fromNode.name, `${fromNode.name} → ${toName} 转账 ${fmtCoins(sendUnits)} 币（${memo}）`);
  broadcast('gossip', { kind: 'tx', from: fromNode.name, to: toName, amount: fmtCoins(sendUnits), time: Date.now() });
  broadcastState();
  scheduleSave();
}

// Keep mempool alive with periodic AI transactions every 18s
setInterval(aiTick, 18000);

// ==================== HTTP Helpers ====================
function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function isAuthorizedPin(req, urlObj, body) {
  const pin = req.headers['x-instructor-pin']
    || urlObj.searchParams.get('pin')
    || (body && body.pin)
    || '';
  return String(pin) === TEACHER_PIN;
}

function csvEscape(val) {
  const s = String(val ?? '');
  if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function buildEvidenceCsv() {
  const lines = [];
  lines.push(['记录类型', '时间', '高度/ID', '参与者', '摘要/详情', '金额(教学币)', '状态/拦截结果'].map(csvEscape).join(','));

  for (const b of state.blocks) {
    lines.push([
      b.isFaucetBlock ? '水龙头确认块' : '区块',
      new Date(b.timestamp).toISOString(),
      `#${b.height}`,
      b.miner,
      `交易数=${(b.txs || []).length}, 难度=${b.difficultyBits}bits, 哈希=${b.hash.slice(0, 16)}…`,
      fmtCoins(Number(b.reward || 0) + Number(b.fees || 0)),
      '已上链确认'
    ].map(csvEscape).join(','));

    for (const tx of b.txs || []) {
      const totalOut = (tx.outputs || []).reduce((a, o) => a + Number(o.amount || 0), 0);
      lines.push([
        tx.isCoinbase ? 'Coinbase交易' : '普通交易',
        new Date(tx.timestamp || b.timestamp).toISOString(),
        tx.txId.slice(0, 16),
        tx.fromLabel || (tx.isCoinbase ? b.miner : '节点'),
        tx.memo || '',
        fmtCoins(totalOut),
        `区块#${b.height}确认`
      ].map(csvEscape).join(','));
    }
  }

  for (const a of state.attackLogs) {
    lines.push([
      `攻击实验-${a.type}`,
      a.time,
      a.id,
      a.actor,
      `${a.detail} | ${a.reason}`,
      '',
      a.blocked ? '已拦截' : '已记录'
    ].map(csvEscape).join(','));
  }

  for (const s of Object.values(state.students)) {
    lines.push([
      '学生参与度',
      s.joinedAt || '',
      s.address.slice(0, 12),
      s.displayName || s.nickname,
      `挖出区块=${s.minedBlocks || 0}, 有效交易=${s.validTxs || 0}, 亲自验证=${s.verifications || 0}, 攻击实验=${s.attacksAttempted || 0}`,
      '',
      '已登记'
    ].map(csvEscape).join(','));
  }

  // UTF-8 BOM for Microsoft Excel compatibility in China
  return '\uFEFF' + lines.join('\r\n');
}

// ==================== Request Router ====================
const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;

  // CORS for LAN flexibility
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,X-Instructor-Pin');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  // SSE stream
  if (pathname === '/events' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write('retry: 3000\n\n');
    sseClients.add(res);
    sendSse(res, 'state', getPublicState());
    req.on('close', () => {
      sseClients.delete(res);
    });
    return;
  }

  // Container Health Check (DeployVera / Docker)
  if (pathname === '/health' && req.method === 'GET') {
    return sendJson(res, 200, {
      ok: true,
      height: state.blocks.length - 1,
      mempool: state.mempool.length,
      sseClients: sseClients.size,
      uptimeSec: Math.round(process.uptime())
    });
  }

  // REST API
  if (pathname === '/api/state' && req.method === 'GET') {
    return sendJson(res, 200, getPublicState());
  }

  if (pathname === '/api/network-info' && req.method === 'GET') {
    return sendJson(res, 200, { port: PORT, lanUrls: getLanUrls() });
  }

  if (pathname === '/api/login' && req.method === 'POST') {
    try {
      const body = await parseJsonBody(req);
      const nickname = String(body.nickname || '').trim().slice(0, 16);
      const studentIdSuffix = String(body.studentIdSuffix || '').trim().slice(0, 8);
      const address = String(body.address || '').trim();
      const pubKey = String(body.pubKey || '').trim();

      if (!nickname || !address || !pubKey) {
        return sendJson(res, 400, { ok: false, error: '请填写昵称并提供有效的钱包公钥/地址' });
      }
      // Verify address matches pubKey
      let derived = '';
      try {
        derived = BtcCrypto.pubKeyToAddress(pubKey);
      } catch (e) {
        return sendJson(res, 400, { ok: false, error: '公钥格式无效' });
      }
      if (derived !== address) {
        return sendJson(res, 400, { ok: false, error: '地址与公钥哈希校验不匹配' });
      }

      const displayName = studentIdSuffix ? `${nickname}(${studentIdSuffix})` : nickname;
      let grantedFaucet = false;
      if (!state.students[address]) {
        state.students[address] = {
          address,
          nickname,
          studentIdSuffix,
          displayName,
          pubKey,
          joinedAt: nowIso(),
          lastSeen: Date.now(),
          minedBlocks: 0,
          validTxs: 0,
          verifications: 0,
          attacksAttempted: 0,
          faucetReceived: true
        };
        issueFaucetToAddress(address, FAUCET_AMOUNT, displayName, '学生首次登录自动水龙头发放');
        grantedFaucet = true;
      } else {
        state.students[address].nickname = nickname;
        state.students[address].studentIdSuffix = studentIdSuffix;
        state.students[address].displayName = displayName;
        state.students[address].lastSeen = Date.now();
      }

      broadcastState();
      scheduleSave();
      return sendJson(res, 200, {
        ok: true,
        grantedFaucet,
        faucetCoins: fmtCoins(FAUCET_AMOUNT),
        student: state.students[address],
        state: getPublicState()
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (pathname === '/api/tx' && req.method === 'POST') {
    try {
      const body = await parseJsonBody(req);
      const tx = body.tx;
      const actor = body.actor || getAddressDisplayName(tx?.inputs?.[0]?.address);
      const attackType = body.attackType || null;

      const check = validateTransaction(tx);
      if (!check.ok) {
        if (attackType) {
          logAttack(attackType, actor, body.detail || check.reason, true, check.reason);
          const addr = tx?.inputs?.[0]?.address;
          if (addr && state.students[addr]) state.students[addr].attacksAttempted += 1;
        }
        return sendJson(res, 400, { ok: false, code: check.code, error: check.reason });
      }

      const toAddr = tx.outputs?.[0]?.address;
      const toLabel = getAddressDisplayName(toAddr);
      tx.fromLabel = actor;
      tx.toLabel = toLabel;
      tx.fee = check.fee;
      tx.inputSum = check.inputSum;
      tx.outputSum = check.outputSum;
      tx.receivedAt = Date.now();

      state.mempool.push(tx);
      if (state.students[check.derivedAddr]) {
        state.students[check.derivedAddr].validTxs += 1;
        state.students[check.derivedAddr].lastSeen = Date.now();
      }

      const sendAmount = tx.outputs?.[0]?.amount || 0;
      pushEventLog('tx', actor, `${actor} → ${toLabel} 广播 ${fmtCoins(sendAmount)} 币（手续费 ${fmtCoins(check.fee)}）`);
      broadcast('gossip', { kind: 'tx', from: actor, to: toLabel, amount: fmtCoins(sendAmount), time: Date.now() });
      broadcastState();
      scheduleSave();
      return sendJson(res, 200, { ok: true, tx, fee: check.fee });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (pathname === '/api/attack/log' && req.method === 'POST') {
    try {
      const body = await parseJsonBody(req);
      const type = String(body.type || '攻击实验');
      const actor = String(body.actor || '学生节点');
      const detail = String(body.detail || '');
      const reason = String(body.reason || '已被全节点共识校验拦截');
      const address = body.address;
      if (address && state.students[address]) {
        state.students[address].attacksAttempted += 1;
        state.students[address].lastSeen = Date.now();
      }
      const rec = logAttack(type, actor, detail, true, reason);
      broadcastState();
      return sendJson(res, 200, { ok: true, record: rec });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (pathname === '/api/block' && req.method === 'POST') {
    try {
      const body = await parseJsonBody(req);
      const blk = body.block;
      const actor = body.actor || blk?.miner || '学生矿工';

      const check = validateBlock(blk);
      if (!check.ok) {
        if (check.code === 'INVALID_COINBASE_OVERISSUANCE' || body.isAttackDemo) {
          logAttack(
            body.attackType || '伪造超发 100 币',
            actor,
            `高度 #${blk?.height} Coinbase 输出异常`,
            true,
            check.reason
          );
          if (blk?.minerAddress && state.students[blk.minerAddress]) {
            state.students[blk.minerAddress].attacksAttempted += 1;
          }
        }
        return sendJson(res, 400, { ok: false, code: check.code, error: check.reason });
      }

      const prevTip = state.blocks[state.blocks.length - 1];
      blk.reward = check.allowedReward;
      blk.fees = check.totalFees;
      blk.acceptedAt = Date.now();
      state.blocks.push(blk);

      // Remove confirmed txs from mempool
      const confirmedIds = new Set(blk.txs.map((t) => t.txId));
      state.mempool = state.mempool.filter((t) => !confirmedIds.has(t.txId));

      if (blk.minerAddress && state.students[blk.minerAddress]) {
        state.students[blk.minerAddress].minedBlocks += 1;
        state.students[blk.minerAddress].lastSeen = Date.now();
      }

      // Record difficulty history & gentle classroom dynamic difficulty suggestion (auto-adjust if interval hit)
      const elapsedMs = Math.max(500, blk.acceptedAt - (prevTip.acceptedAt || prevTip.timestamp));
      state.difficultyHistory.push({
        height: blk.height,
        bits: blk.difficultyBits,
        time: blk.acceptedAt,
        elapsedMs
      });

      const minedCount = state.blocks.filter((b) => b.height > 0 && !b.isFaucetBlock).length;
      if (minedCount > 0 && minedCount % state.config.difficultyAdjustInterval === 0) {
        const recent = state.difficultyHistory.slice(-state.config.difficultyAdjustInterval);
        const avgMs = recent.reduce((a, r) => a + (r.elapsedMs || TARGET_BLOCK_MS), 0) / recent.length;
        const oldBits = state.config.difficultyBits;
        let newBits = oldBits;
        if (avgMs < TARGET_BLOCK_MS * 0.45 && oldBits < 21) newBits = oldBits + 1;
        else if (avgMs > TARGET_BLOCK_MS * 2.2 && oldBits > 14) newBits = oldBits - 1;
        if (newBits !== oldBits) {
          state.config.difficultyBits = newBits;
          pushEventLog('difficulty', '共识算法', `动态难度调整：近 ${state.config.difficultyAdjustInterval} 块平均耗时 ${(avgMs / 1000).toFixed(1)}s，难度 ${oldBits} → ${newBits} bits`);
        }
      }

      pushEventLog(
        'block',
        actor,
        `${actor} 挖出区块 #${blk.height}（含 ${blk.txs.length} 笔交易，奖励 ${fmtCoins(blk.reward)} + 手续费 ${fmtCoins(blk.fees)} 币）`
      );
      broadcast('block', { block: blk, actor });
      broadcast('gossip', { kind: 'block', from: actor, height: blk.height, time: Date.now() });
      broadcastState();
      scheduleSave();
      return sendJson(res, 200, { ok: true, block: blk });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (pathname === '/api/verify-record' && req.method === 'POST') {
    try {
      const body = await parseJsonBody(req);
      const addr = body.address;
      if (addr && state.students[addr]) {
        state.students[addr].verifications += 1;
        state.students[addr].lastSeen = Date.now();
        scheduleSave();
      }
      broadcastState();
      return sendJson(res, 200, { ok: true });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (pathname === '/api/tutor/ask' && req.method === 'POST') {
    try {
      const body = await parseJsonBody(req);
      const q = String(body.question || '').trim();
      const econ = getEconomicsSummary();
      const answer = generateTutorAnswer(q, econ, body.context || {});
      return sendJson(res, 200, { ok: true, question: q, answer });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  // ==================== Instructor API (PIN Protected) ====================
  if (pathname === '/api/instructor/verify-pin' && req.method === 'POST') {
    const body = await parseJsonBody(req).catch(() => ({}));
    if (!isAuthorizedPin(req, urlObj, body)) {
      return sendJson(res, 401, { ok: false, error: '教师 PIN 码错误（默认 2026，可通过 TEACHER_PIN 环境变量修改）' });
    }
    return sendJson(res, 200, { ok: true, state: getPublicState() });
  }

  if (pathname === '/api/instructor/reset' && req.method === 'POST') {
    const body = await parseJsonBody(req).catch(() => ({}));
    if (!isAuthorizedPin(req, urlObj, body)) return sendJson(res, 401, { ok: false, error: 'PIN 码错误' });
    state = buildInitialState();
    saveStateNow();
    broadcast('reset', { time: Date.now() });
    broadcastState();
    return sendJson(res, 200, { ok: true, state: getPublicState() });
  }

  if (pathname === '/api/instructor/difficulty' && req.method === 'POST') {
    const body = await parseJsonBody(req).catch(() => ({}));
    if (!isAuthorizedPin(req, urlObj, body)) return sendJson(res, 401, { ok: false, error: 'PIN 码错误' });
    const bits = Math.max(12, Math.min(24, Math.round(Number(body.difficultyBits || 17))));
    state.config.difficultyBits = bits;
    pushEventLog('difficulty', '教师大屏', `教师手动调整全网挖矿难度为 ${bits} bits`);
    saveStateNow();
    broadcastState();
    return sendJson(res, 200, { ok: true, difficultyBits: bits });
  }

  if (pathname === '/api/instructor/halving' && req.method === 'POST') {
    const body = await parseJsonBody(req).catch(() => ({}));
    if (!isAuthorizedPin(req, urlObj, body)) return sendJson(res, 401, { ok: false, error: 'PIN 码错误' });
    const interval = Math.max(2, Math.min(100, Math.round(Number(body.halvingInterval || 10))));
    state.config.halvingInterval = interval;
    pushEventLog('config', '教师大屏', `教师调整课堂减半周期为每 ${interval} 个区块`);
    saveStateNow();
    broadcastState();
    return sendJson(res, 200, { ok: true, halvingInterval: interval });
  }

  if (pathname === '/api/instructor/ai-nodes' && req.method === 'POST') {
    const body = await parseJsonBody(req).catch(() => ({}));
    if (!isAuthorizedPin(req, urlObj, body)) return sendJson(res, 401, { ok: false, error: 'PIN 码错误' });
    state.config.aiNodesPaused = !!body.paused;
    pushEventLog('config', '教师大屏', state.config.aiNodesPaused ? '已暂停 3 个 AI 伴随节点自动发交易' : '已恢复 3 个 AI 伴随节点运行');
    saveStateNow();
    broadcastState();
    return sendJson(res, 200, { ok: true, aiNodesPaused: state.config.aiNodesPaused });
  }

  if (pathname === '/api/instructor/airdrop' && req.method === 'POST') {
    const body = await parseJsonBody(req).catch(() => ({}));
    if (!isAuthorizedPin(req, urlObj, body)) return sendJson(res, 401, { ok: false, error: 'PIN 码错误' });
    const coins = Math.max(1, Math.min(50, Number(body.coins || 5)));
    const units = Math.round(coins * COIN);
    const target = body.address;
    let count = 0;
    if (target) {
      issueFaucetToAddress(target, units, getAddressDisplayName(target), `教师定向空投 ${coins.toFixed(2)} 币`);
      count = 1;
    } else {
      for (const s of Object.values(state.students)) {
        issueFaucetToAddress(s.address, units, s.displayName || s.nickname, `教师课堂集体空投 ${coins.toFixed(2)} 币`);
        count += 1;
      }
    }
    broadcastState();
    return sendJson(res, 200, { ok: true, count, coins });
  }

  if (pathname === '/api/instructor/inject-attack' && req.method === 'POST') {
    const body = await parseJsonBody(req).catch(() => ({}));
    if (!isAuthorizedPin(req, urlObj, body)) return sendJson(res, 401, { ok: false, error: 'PIN 码错误' });
    const kind = body.kind || 'double-spend';
    const map = {
      'double-spend': ['尝试双花', '教师模拟同一 UTXO 构造两笔冲突交易广播至内存池', '内存池检测到输入 UTXO 已被锁定，第二笔交易被全节点拒收'],
      tamper: ['尝试篡改金额', '教师将已签名草稿输出金额偷偷 +5.00 教学币后重新广播', 'ECDSA 数字签名校验失败（哈希摘要变化导致 r/s 与公钥不匹配）'],
      coinbase: ['伪造超发 100 币', '教师尝试广播 Coinbase 奖励为 100.00 币的恶意区块', `共识规则拦截：超出当前法定区块奖励上限 (${getEconomicsSummary().nextBlockRewardCoins} 币 + 手续费)`]
    };
    const [type, detail, reason] = map[kind] || map['double-spend'];
    const rec = logAttack(type, '教师大屏演示', detail, true, reason);
    broadcastState();
    return sendJson(res, 200, { ok: true, record: rec });
  }

  if (pathname === '/api/instructor/export' && req.method === 'GET') {
    if (!isAuthorizedPin(req, urlObj, null)) return sendJson(res, 401, { ok: false, error: 'PIN 码错误' });
    const format = (urlObj.searchParams.get('format') || 'csv').toLowerCase();
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    if (format === 'json') {
      const payload = {
        course: '《智能物流信息技术》— ₿ 比特币区块链沉浸式互动式教学（局域网课堂版）',
        institution: '重庆交通大学 · 经济与管理学院',
        exportedAt: nowIso(),
        stats: getPublicState().stats,
        economics: getEconomicsSummary(),
        blocks: state.blocks,
        mempool: state.mempool,
        attackLogs: state.attackLogs,
        students: Object.values(state.students)
      };
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="bitcoin-classroom-evidence-${stamp}.json"`
      });
      return res.end(JSON.stringify(payload, null, 2));
    }
    const csv = buildEvidenceCsv();
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="bitcoin-classroom-evidence-${stamp}.csv"`
    });
    return res.end(csv);
  }

  // ==================== Static Files ====================
  let filePath = pathname === '/' ? '/index.html'
    : pathname === '/instructor' ? '/instructor.html'
      : pathname;
  const safePath = path.normalize(filePath).replace(/^(\.\.(\/|\\|$))+/, '');
  const fullPath = path.join(PUBLIC_DIR, safePath);

  if (fullPath.startsWith(PUBLIC_DIR) && fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    return fs.createReadStream(fullPath).pipe(res);
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('404 Not Found');
});

// ==================== Local Rule-Based Contextual AI Tutor ====================
function generateTutorAnswer(q, econ, ctx) {
  const s = q.toLowerCase();
  if (s.includes('utxo') || s.includes('找零') || s.includes('余额')) {
    return `比特币底层没有传统银行的“账户余额”字段，而是记录每一笔**未花费交易输出（UTXO）**。就像你口袋里有几张面额不同的纸币：当你要付 3.00 币但只有一张 10.00 币的 UTXO 时，必须整张投入（输入 10.00），给对方 3.00、给自己**找零**约 6.90、差额 0.10 作为**矿工费**。当前系统高度 #${econ.tipHeight}，待确认的 UTXO 会明确显示为“待确认（内存池）”。`;
  }
  if (s.includes('双花') || s.includes('double')) {
    return `**双花攻击**就是试图把同一张“钞票”（同一个 UTXO）花两次。在比特币里，全节点和 AI 节点（小聪、中本聪二号、哈希君）在收到第二笔交易时，会发现其引用的 \`txId:vout\` 已经被内存池或链上区块锁定，立即拒收！你可以随时点钱包页的「尝试双花」亲眼看到全节点的拦截过程。`;
  }
  if (s.includes('篡改') || s.includes('签名') || s.includes('ecdsa') || s.includes('公钥') || s.includes('私钥')) {
    return `你的私钥是通过 CSPRNG 随机生成的 256 位大整数，经过 **secp256k1 椭圆曲线**算出压缩公钥，再做 **SHA-256 → RIPEMD-160 → Base58Check** 得到比特币地址。转账时私钥对交易摘要做 ECDSA 签名。任何人只要偷偷把金额改了哪怕 +5.00 币，重算出来的摘要就会完全不同，全节点用公钥验签立刻失败，无需信任中心服务器！`;
  }
  if (s.includes('超发') || s.includes('coinbase') || s.includes('100') || s.includes('2100万') || s.includes('减半')) {
    return `比特币总量上限由**全网节点共同遵守的共识规则**强制保证，而不是靠谁自觉。当前课堂高度 #${econ.tipHeight}，采用加速减半规则（每 **${econ.halvingInterval}** 块减半一次，对比真实比特币的 210,000 块 / 2100 万枚 BTC），下一块法定奖励仅 **${econ.nextBlockRewardCoins}** 币。如果有人试图在 Coinbase 里伪造 100.00 币，哪怕他算出了合法的 PoW 哈希，所有全节点仍会直接拒收该区块！`;
  }
  if (s.includes('merkle') || s.includes('默克尔') || s.includes('spv')) {
    return `**Merkle 树**把区块内所有交易两两拼接再做 SHA-256，层层汇总成区块头里唯一的 **Merkle Root**。轻节点（SPV）验证某笔交易是否被打包，不需要下载整块交易，只需沿树向上提供一条对数级长度的“兄弟哈希路径”（SPV 证明）。快去「⛓ 区块」页点击任意叶子节点体验高亮证明路径！`;
  }
  if (s.includes('pow') || s.includes('挖矿') || s.includes('难度') || s.includes('哈希')) {
    return `**工作量证明（PoW）**就是矿工不断更改区块头里的 \`nonce\` 随机数，反复做 SHA-256，直到哈希值前导零位数达到目标难度（当前全网要求 **${econ.difficultyBits} bits**，平均需尝试约 ${Math.round(Math.pow(2, econ.difficultyBits)).toLocaleString()} 次）。难度每 ${econ.difficultyAdjustInterval} 个矿工块根据出块速度动态微调，确保出块节奏稳定。`;
  }
  if (s.includes('p2p') || s.includes('gossip') || s.includes('节点') || s.includes('广播')) {
    return `比特币采用去中心化 **P2P Gossip 泛洪协议**：你发出交易或挖出新区块后，先发 \`inv\`（清单通知）给邻居节点，邻居发现没有再回复 \`getdata\` 请求完整数据，校验合法后继续转发给全网。去「🌐 网络」页可以看到实时 SVG 拓扑波纹！`;
  }
  if (s.includes('物流') || s.includes('供应链') || s.includes('应用')) {
    return `在《智能物流信息技术》中，比特币底层四大支柱直接对应智慧供应链痛点：**哈希指针与 Merkle 树**用于运单防篡改存证；**非对称加密与签名**实现电子提单确权与货权交割；**UTXO 状态机**防止仓单重复质押（类比“双花”）；**分布式共识**降低多方跨主体对账成本（如渝欧班列、果园港冷链多方结算）。`;
  }
  return `好问题！结合当前链上状态（高度 **#${econ.tipHeight}**、难度 **${econ.difficultyBits} bits**、下一块奖励 **${econ.nextBlockRewardCoins}** 币、已发行 **${econ.issuancePercent}%**），你可以把比特币理解成由四大支柱协同驱动的机器：① **P2P Gossip** 负责信息扩散；② **secp256k1 + ECDSA** 负责身份与防篡改；③ **UTXO + Merkle + PoW** 负责账本防双花与不可逆；④ **减半与动态难度**负责货币纪律。试试点下方快捷问题，或在「钱包 / 挖矿 / 区块」里亲手触发一次实验！`;
}

// ==================== Startup ====================
loadState();

server.listen(PORT, HOST, () => {
  const lanUrls = getLanUrls();
  console.log('');
  console.log('==================================================================');
  console.log('  《智能物流信息技术》— ₿ 比特币区块链沉浸式互动式教学（局域网版）');
  console.log('  重庆交通大学 · 经济与管理学院 | 纯教学模拟沙盘（无真实货币价值）');
  console.log('==================================================================');
  console.log(`  本机访问 (学生端):   http://localhost:${PORT}`);
  console.log(`  本机访问 (教师大屏): http://localhost:${PORT}/instructor`);
  console.log(`  教师大屏默认 PIN 码: ${TEACHER_PIN}  (可通过环境变量 TEACHER_PIN 修改)`);
  console.log('------------------------------------------------------------------');
  if (lanUrls.length > 0) {
    console.log('  检测到以下局域网 IPv4 地址（供学生手机/电脑扫码或直连）：');
    for (const u of lanUrls) {
      console.log(`    [${u.iface}] 学生端: ${u.studentUrl}`);
      console.log(`    [${u.iface}] 教师端: ${u.instructorUrl}`);
    }
  } else {
    console.log('  未检测到外部局域网 IPv4 地址，请检查 Wi-Fi 或网线连接。');
  }
  console.log('------------------------------------------------------------------');
  console.log(`  状态文件持久化路径: ${STATE_FILE}`);
  console.log('  按 Ctrl + C 可安全停止服务器（链上状态已自动保存）');
  console.log('==================================================================');
  console.log('');
});

function gracefulShutdown(signal) {
  console.log(`\n[Shutdown] 收到 ${signal}，正在保存链上状态...`);
  saveStateNow();
  process.exit(0);
}
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
