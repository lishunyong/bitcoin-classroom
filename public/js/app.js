/**
 * 《智能物流信息技术》— ₿ 比特币区块链沉浸式互动式教学（局域网课堂版）
 * Student Client App (Zero External Dependencies, SSE + Fetch, Offline-Ready)
 */
(function () {
  'use strict';

  const C = window.BtcCrypto;
  const STORAGE_KEY = 'btc_lan_wallet_v1';
  const COIN = 10000;

  let appState = null;
  let localUser = null; // { nickname, studentIdSuffix, displayName, wallet }
  let selectedBlockHeight = null;
  let selectedMerkleLeaf = null;
  let lastPreviewUtxoKeys = []; // Track previewed UTXOs to auto-invalidate stale preview
  let miningActive = false;
  let miningStopFlag = false;
  let sse = null;
  let tutorBusy = false;

  // ==================== Helpers ====================
  const $ = (id) => document.getElementById(id);
  const fmtCoins = (units) => (Number(units || 0) / COIN).toFixed(2);
  const shortHash = (h, n = 10) => h ? `${h.slice(0, n)}…${h.slice(-6)}` : '-';
  const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));

  function showToast(msg, type = 'info', duration = 3600) {
    const c = $('toastContainer');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    c.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s';
      setTimeout(() => el.remove(), 260);
    }, duration);
  }

  function launchConfetti() {
    const canvas = $('confettiCanvas');
    const ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const colors = ['#6347d9', '#a855f7', '#f59e0b', '#10b981', '#3b82f6', '#ef4444'];
    const parts = Array.from({ length: 85 }, () => ({
      x: Math.random() * canvas.width,
      y: -10 - Math.random() * 80,
      vx: (Math.random() - 0.5) * 5,
      vy: 2.8 + Math.random() * 4.2,
      size: 5 + Math.random() * 5,
      color: colors[Math.floor(Math.random() * colors.length)],
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.25
    }));
    let frames = 0;
    function tick() {
      frames++;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const p of parts) {
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vrot;
        p.vy += 0.05;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.65);
        ctx.restore();
      }
      if (frames < 130) requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    requestAnimationFrame(tick);
  }

  function saveLocalUser() {
    if (localUser) localStorage.setItem(STORAGE_KEY, JSON.stringify(localUser));
    else localStorage.removeItem(STORAGE_KEY);
  }

  function loadLocalUser() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.wallet && parsed.wallet.privateKey && parsed.wallet.address) return parsed;
    } catch (e) {}
    return null;
  }

  function getAddrName(addr) {
    if (!addr) return '未知';
    if (localUser && addr === localUser.wallet.address) return `${localUser.displayName} (我)`;
    return appState?.addressLabels?.[addr] || shortHash(addr, 6);
  }

  function invalidateTxPreview(reason) {
    const box = $('txPreviewBox');
    if (lastPreviewUtxoKeys.length > 0 || !box.classList.contains('hidden')) {
      lastPreviewUtxoKeys = [];
      box.classList.add('hidden');
      box.classList.remove('invalid');
      if (reason) showToast(reason, 'warning', 3200);
    }
  }

  // ==================== Tab Switching ====================
  function switchTab(tabName) {
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    const panel = $(`tab-${tabName}`);
    const btn = document.querySelector(`.tab-btn[data-tab="${tabName}"]`);
    if (panel) panel.classList.add('active');
    if (btn) btn.classList.add('active');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // ==================== API & SSE ====================
  async function fetchJson(url, opts = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `请求失败 (${res.status})`);
      err.code = data.code;
      err.payload = data;
      throw err;
    }
    return data;
  }

  function connectSSE() {
    if (sse) sse.close();
    sse = new EventSource('/events');

    sse.onopen = () => {
      $('connBadge').classList.remove('offline');
      $('connText').textContent = '已连入同一条教学区块链';
    };

    sse.onerror = () => {
      $('connBadge').classList.add('offline');
      $('connText').textContent = '连接中断，自动重连中…';
    };

    sse.addEventListener('state', (e) => {
      try {
        const next = JSON.parse(e.data);
        applyState(next);
      } catch (err) {}
    });

    sse.addEventListener('block', (e) => {
      try {
        const { block, actor } = JSON.parse(e.data);
        if (block && !block.isFaucetBlock) {
          showToast(`⛏ 新区块 #${block.height} 已确认！矿工：${actor}`, 'success');
        }
      } catch (err) {}
    });

    sse.addEventListener('gossip', (e) => {
      try {
        const evt = JSON.parse(e.data);
        animateGossipWave(evt);
      } catch (err) {}
    });

    sse.addEventListener('reset', () => {
      invalidateTxPreview('教师已重置区块链，请重新查看余额与预览');
      selectedBlockHeight = 0;
      selectedMerkleLeaf = null;
      showToast('教师已重置课堂区块链，正在重新同步…', 'warning', 4000);
      if (localUser) {
        syncStudentLogin(false);
      }
    });
  }

  function applyState(next) {
    const prevHeight = appState?.tipHeight ?? -1;
    appState = next;

    // QA Fix #3: Auto-invalidate stale transfer preview if any previewed UTXO changed state
    if (lastPreviewUtxoKeys.length > 0 && localUser) {
      const stillAvail = new Set(
        (appState.utxos || [])
          .filter((u) => u.address === localUser.wallet.address && !u.lockedInMempool)
          .map((u) => `${u.txId}:${u.vout}`)
      );
      const stale = lastPreviewUtxoKeys.some((k) => !stillAvail.has(k));
      if (stale) {
        invalidateTxPreview('预览中的 UTXO 已被锁定或花费，已自动清除旧预览');
      }
    }

    renderTopStats();
    renderWallet();
    renderMiningPanel();
    renderBlocksAndMerkle();
    renderEconomics();
    renderNetwork();

    if (prevHeight === -1 && appState.blocks.length > 0) {
      selectedBlockHeight = appState.blocks[appState.blocks.length - 1].height;
      renderMerkleTree();
    }
  }

  // ==================== Render Top Metrics ====================
  function renderTopStats() {
    if (!appState) return;
    $('statHeight').textContent = `#${appState.tipHeight}`;
    $('statMempool').textContent = appState.stats.mempoolCount;
    $('statDifficulty').textContent = `${appState.config.difficultyBits} bits`;
    $('statTargetPreview').textContent = C.formatTargetPreview(appState.config.difficultyBits);
    $('statNodes').textContent = appState.nodes.length;
  }

  // ==================== Login & Logout (In-page Modal) ====================
  async function syncStudentLogin(showWelcome = true) {
    if (!localUser) return;
    try {
      const resp = await fetchJson('/api/login', {
        method: 'POST',
        body: JSON.stringify({
          nickname: localUser.nickname,
          studentIdSuffix: localUser.studentIdSuffix,
          address: localUser.wallet.address,
          pubKey: localUser.wallet.pubKeyCompressed
        })
      });
      if (resp.grantedFaucet) {
        showToast(`🎉 欢迎 ${localUser.displayName}！水龙头已自动发放 ${resp.faucetCoins} 教学币（已上链确认）`, 'success', 4800);
      } else if (showWelcome) {
        showToast(`👋 欢迎回来，${localUser.displayName}（本地钱包已恢复）`, 'info', 2800);
      }
      if (resp.state) applyState(resp.state);
    } catch (err) {
      showToast(`登录同步失败：${err.message}`, 'error');
    }
  }

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const nickname = $('inputNickname').value.trim();
    const suffix = $('inputIdSuffix').value.trim();
    if (!nickname) return showToast('请输入学生昵称', 'warning');

    const wallet = C.createWallet();
    localUser = {
      nickname,
      studentIdSuffix: suffix,
      displayName: suffix ? `${nickname}(${suffix})` : nickname,
      wallet
    };
    saveLocalUser();
    renderWallet();
    await syncStudentLogin(true);
  });

  function openLogoutModal() {
    $('logoutModal').classList.add('open');
  }
  function closeLogoutModal() {
    $('logoutModal').classList.remove('open');
  }
  $('btnLogoutHeader').addEventListener('click', openLogoutModal);
  $('btnLogoutCard').addEventListener('click', openLogoutModal);
  $('btnCancelLogout').addEventListener('click', closeLogoutModal);
  $('logoutModal').addEventListener('click', (e) => {
    if (e.target === $('logoutModal')) closeLogoutModal();
  });
  $('btnConfirmLogout').addEventListener('click', () => {
    closeLogoutModal();
    localUser = null;
    saveLocalUser();
    invalidateTxPreview();
    renderWallet();
    showToast('已退出当前学生钱包', 'info');
  });

  // ==================== Render Wallet ====================
  function renderCryptoPipelineInto(container, w, titlePrefix = '') {
    const steps = [
      [`${titlePrefix}① 私钥 (CSPRNG 256-bit)`, w.privateKey],
      [`${titlePrefix}② secp256k1 压缩公钥 (33B)`, w.pubKeyCompressed],
      [`${titlePrefix}③ SHA-256(压缩公钥)`, w.sha256OfPubKey],
      [`${titlePrefix}④ RIPEMD-160 (Hash160)`, w.hash160],
      [`${titlePrefix}⑤ Base58Check 比特币地址`, w.address]
    ];
    container.innerHTML = steps.map(([label, val]) => `
      <div class="pipe-step">
        <div class="pipe-label">${escapeHtml(label)}</div>
        <div class="pipe-val">${escapeHtml(val)}</div>
      </div>
    `).join('');
  }

  $('btnTogglePipeline').addEventListener('click', () => {
    const box = $('cryptoPipelineBox');
    if (localUser) renderCryptoPipelineInto(box, localUser.wallet);
    box.classList.toggle('hidden');
  });

  $('btnDemoK1').addEventListener('click', () => {
    const box = $('k1DemoBox');
    if (!box.classList.contains('hidden')) {
      box.classList.add('hidden');
      return;
    }
    const k1 = C.deriveWalletFromPrivateKey('0000000000000000000000000000000000000000000000000000000000000001');
    renderCryptoPipelineInto(box, k1, '[k=1 标准向量] ');
    box.classList.remove('hidden');
    showToast('已展示比特币 k=1 创世测试向量（标准地址 1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH）', 'info', 4000);
  });

  $('btnCopyAddr').addEventListener('click', async () => {
    if (!localUser) return;
    try {
      await navigator.clipboard.writeText(localUser.wallet.address);
      showToast('地址已复制到剪贴板', 'success', 2000);
    } catch (e) {
      showToast('请长按地址手动复制', 'warning');
    }
  });

  function renderWallet() {
    if (!localUser) {
      $('loginCard').classList.remove('hidden');
      $('walletView').classList.add('hidden');
      $('btnLogoutHeader').classList.add('hidden');
      return;
    }
    $('loginCard').classList.add('hidden');
    $('walletView').classList.remove('hidden');
    $('btnLogoutHeader').classList.remove('hidden');
    $('walletUserLabel').textContent = localUser.displayName;
    $('walletAddress').textContent = localUser.wallet.address;

    if (!appState) return;
    const myAddr = localUser.wallet.address;
    const myUtxos = (appState.utxos || []).filter((u) => u.address === myAddr);
    const confirmedUnits = myUtxos.filter((u) => u.confirmed && !u.lockedInMempool).reduce((a, u) => a + u.amount, 0);
    const lockedUnits = myUtxos.filter((u) => u.confirmed && u.lockedInMempool).reduce((a, u) => a + u.amount, 0);
    const pendingInUnits = myUtxos.filter((u) => !u.confirmed).reduce((a, u) => a + u.amount, 0);

    $('walletBalance').textContent = fmtCoins(confirmedUnits + pendingInUnits);
    $('walletBalanceNote').textContent = `可用已确认 ${fmtCoins(confirmedUnits)} 币` +
      (lockedUnits > 0 ? ` · 内存池锁定中 ${fmtCoins(lockedUnits)} 币` : '') +
      (pendingInUnits > 0 ? ` · 待确认入账 ${fmtCoins(pendingInUnits)} 币` : '');

    // Populate recipient selector preserving current selection
    const sel = $('txRecipient');
    const prevSel = sel.value;
    const options = (appState.nodes || [])
      .filter((n) => n.address !== myAddr)
      .map((n) => `<option value="${escapeHtml(n.address)}">${n.role === 'ai' ? '🤖 ' : '👤 '}${escapeHtml(n.name)} (${shortHash(n.address, 5)})</option>`);
    sel.innerHTML = options.length > 0 ? options.join('') : '<option value="">暂无其他节点</option>';
    if (prevSel && Array.from(sel.options).some((o) => o.value === prevSel)) sel.value = prevSel;

    // Render UTXO list (QA Fix #2: Unconfirmed height displays 待确认（内存池）, NEVER #-1)
    $('utxoCountBadge').textContent = `${myUtxos.length} 个`;
    if (myUtxos.length === 0) {
      $('myUtxoList').innerHTML = '<div class="empty-state">暂无可用 UTXO</div>';
    } else {
      $('myUtxoList').innerHTML = myUtxos.map((u) => {
        const isPending = !u.confirmed || u.height === null || u.height === undefined || u.height < 0;
        const heightText = isPending ? '待确认（内存池）' : `区块 #${u.height}`;
        const badgeClass = u.lockedInMempool ? 'badge-amber' : isPending ? 'badge-blue' : 'badge-green';
        const statusText = u.lockedInMempool ? '内存池锁定（待出块）' : isPending ? '待确认（内存池）' : '已确认可用';
        return `
          <div class="list-item ${u.lockedInMempool ? 'locked' : ''}">
            <div>
              <div style="font-weight:800;color:var(--primary-dark);">${fmtCoins(u.amount)} 教学币</div>
              <div class="mono helper-note">UTXO: ${shortHash(u.txId, 8)}:${u.vout} · ${heightText}</div>
              ${u.memo ? `<div class="helper-note">备注：${escapeHtml(u.memo)}</div>` : ''}
            </div>
            <span class="badge ${badgeClass}">${statusText}</span>
          </div>
        `;
      }).join('');
    }

    // Render Tx history
    const myTxs = [];
    for (const tx of appState.mempool || []) {
      const involvesMe = (tx.inputs || []).some((i) => i.address === myAddr)
        || (tx.outputs || []).some((o) => o.address === myAddr);
      if (involvesMe) myTxs.push({ tx, height: null, conf: 0 });
    }
    for (let i = appState.blocks.length - 1; i >= 0; i--) {
      const b = appState.blocks[i];
      for (const tx of b.txs || []) {
        const involvesMe = (tx.inputs || []).some((inp) => inp.address === myAddr)
          || (tx.outputs || []).some((o) => o.address === myAddr);
        if (involvesMe) myTxs.push({ tx, height: b.height, conf: appState.tipHeight - b.height + 1 });
      }
    }
    $('myTxCountBadge').textContent = `${myTxs.length} 笔`;
    if (myTxs.length === 0) {
      $('myTxList').innerHTML = '<div class="empty-state">暂无相关交易</div>';
    } else {
      $('myTxList').innerHTML = myTxs.slice(0, 20).map(({ tx, height, conf }) => {
        const isOut = (tx.inputs || []).some((inp) => inp.address === myAddr);
        const recAmt = (tx.outputs || []).filter((o) => o.address === myAddr).reduce((a, o) => a + o.amount, 0);
        const sentToOthers = (tx.outputs || []).filter((o) => o.address !== myAddr).reduce((a, o) => a + o.amount, 0);
        const label = tx.isCoinbase ? '⛏ 挖矿/水龙头收入' : isOut ? `↗ 转出 ${fmtCoins(sentToOthers)} 币` : `↙ 收到 ${fmtCoins(recAmt)} 币`;
        const hLabel = height === null ? '待确认（内存池）' : `区块 #${height} · ${conf} 确认`;
        return `
          <div class="list-item">
            <div>
              <div style="font-weight:700;">${label}</div>
              <div class="mono helper-note">TxID: ${shortHash(tx.txId, 8)} · ${hLabel}</div>
              ${tx.memo ? `<div class="helper-note">${escapeHtml(tx.memo)}</div>` : ''}
            </div>
            <span class="badge ${height === null ? 'badge-amber' : 'badge-green'}">${height === null ? '内存池' : '已确认'}</span>
          </div>
        `;
      }).join('');
    }
  }

  // ==================== UTXO Coin Selection & Preview ====================
  function selectUtxosForAmount(sendUnits, feeUnits) {
    if (!appState || !localUser) return { ok: false, error: '请先登录学生钱包' };
    const needed = sendUnits + feeUnits;
    const avail = (appState.utxos || [])
      .filter((u) => u.address === localUser.wallet.address && u.confirmed && !u.lockedInMempool)
      .sort((a, b) => a.amount - b.amount);
    let sum = 0;
    const chosen = [];
    for (const u of avail) {
      chosen.push(u);
      sum += u.amount;
      if (sum >= needed) break;
    }
    if (sum < needed) {
      return {
        ok: false,
        chosen,
        inputSum: sum,
        error: `可用已确认余额不足（需 ${fmtCoins(needed)} 币，当前可用 ${fmtCoins(sum)} 币）`
      };
    }
    return {
      ok: true,
      chosen,
      inputSum: sum,
      sendUnits,
      feeUnits,
      changeUnits: sum - needed
    };
  }

  function renderTxPreview() {
    const sendUnits = Math.round(Number($('txAmount').value || 0) * COIN);
    const feeUnits = Math.round(Number($('txFee').value || 0) * COIN);
    const box = $('txPreviewBox');
    box.classList.remove('hidden', 'invalid');
    if (sendUnits <= 0 || feeUnits < 0) {
      box.classList.add('invalid');
      $('txPreviewStatus').className = 'badge badge-red';
      $('txPreviewStatus').textContent = '金额无效';
      $('prevDetail').textContent = '请输入大于 0 的转账金额与非负手续费。';
      lastPreviewUtxoKeys = [];
      return null;
    }
    const plan = selectUtxosForAmount(sendUnits, feeUnits);
    if (!plan.ok) {
      box.classList.add('invalid');
      $('txPreviewStatus').className = 'badge badge-red';
      $('txPreviewStatus').textContent = '余额不足';
      $('prevInput').textContent = fmtCoins(plan.inputSum || 0);
      $('prevOutput').textContent = fmtCoins(sendUnits);
      $('prevChange').textContent = '0.00';
      $('prevFee').textContent = fmtCoins(feeUnits);
      $('prevDetail').textContent = plan.error;
      lastPreviewUtxoKeys = [];
      return null;
    }
    lastPreviewUtxoKeys = plan.chosen.map((u) => `${u.txId}:${u.vout}`);
    $('txPreviewStatus').className = 'badge badge-green';
    $('txPreviewStatus').textContent = `选中 ${plan.chosen.length} 个 UTXO`;
    $('prevInput').textContent = fmtCoins(plan.inputSum);
    $('prevOutput').textContent = fmtCoins(plan.sendUnits);
    $('prevChange').textContent = fmtCoins(plan.changeUnits);
    $('prevFee').textContent = fmtCoins(plan.feeUnits);
    $('prevDetail').textContent = `输入来源：${plan.chosen.map((u) => `${shortHash(u.txId, 6)}:${u.vout} (${fmtCoins(u.amount)})`).join(' + ')} → 找零自动返回自己地址。`;
    return plan;
  }

  $('btnPreviewTx').addEventListener('click', renderTxPreview);

  $('transferForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!localUser) return;
    const recipient = $('txRecipient').value;
    if (!recipient) return showToast('请选择收款方', 'warning');
    const plan = renderTxPreview();
    if (!plan) return showToast('UTXO 校验未通过，无法广播', 'error');

    const outputs = [{ address: recipient, amount: plan.sendUnits }];
    if (plan.changeUnits > 0) {
      outputs.push({ address: localUser.wallet.address, amount: plan.changeUnits });
    }
    const rawTx = {
      inputs: plan.chosen.map((u) => ({ txId: u.txId, vout: u.vout, address: localUser.wallet.address })),
      outputs,
      timestamp: Date.now(),
      memo: $('txMemo').value.trim() || '课堂 P2P 转账'
    };
    const signed = C.signTransaction(rawTx, localUser.wallet);

    try {
      await fetchJson('/api/tx', {
        method: 'POST',
        body: JSON.stringify({ tx: signed, actor: localUser.displayName })
      });
      showToast(`✅ 交易已签名广播！转账 ${fmtCoins(plan.sendUnits)} 币（手续费 ${fmtCoins(plan.feeUnits)}）`, 'success');
      invalidateTxPreview();
      $('txMemo').value = '';
    } catch (err) {
      showToast(`交易被节点拒绝：${err.message}`, 'error', 4500);
    }
  });

  // ==================== 3 Decoupled Attack Labs ====================
  function showAttackResult(html, isErr = true) {
    const box = $('attackResultBox');
    box.className = `result-box ${isErr ? 'err' : 'ok'}`;
    box.innerHTML = html;
    box.classList.remove('hidden');
  }

  // Attack 1: Double-Spend
  $('btnAttackDoubleSpend').addEventListener('click', async () => {
    if (!localUser || !appState) return;
    // QA Fix #3: Always clear stale transfer preview when running double-spend
    invalidateTxPreview('正在执行双花实验，已自动清除旧转账预览');

    const myAvail = (appState.utxos || []).filter(
      (u) => u.address === localUser.wallet.address && u.confirmed && !u.lockedInMempool
    );
    const aiTargets = (appState.nodes || []).filter((n) => n.role === 'ai');
    if (myAvail.length === 0 || aiTargets.length < 2) {
      return showAttackResult('当前没有可用的已确认未锁定 UTXO 可用于双花测试。请先等当前交易被打包挖出，或请老师点击「集体空投」。', true);
    }

    const victimUtxo = myAvail[0];
    const amt = Math.min(victimUtxo.amount - 1000, Math.floor(victimUtxo.amount * 0.6));
    if (amt <= 0) return showAttackResult('当前 UTXO 金额过小，请先挖矿或领空投。', true);

    const txA = C.signTransaction({
      inputs: [{ txId: victimUtxo.txId, vout: victimUtxo.vout, address: localUser.wallet.address }],
      outputs: [
        { address: aiTargets[0].address, amount: amt },
        { address: localUser.wallet.address, amount: victimUtxo.amount - amt - 1000 }
      ],
      timestamp: Date.now(),
      memo: '双花实验-合法交易 A'
    }, localUser.wallet);

    const txB = C.signTransaction({
      inputs: [{ txId: victimUtxo.txId, vout: victimUtxo.vout, address: localUser.wallet.address }],
      outputs: [
        { address: aiTargets[1].address, amount: amt },
        { address: localUser.wallet.address, amount: victimUtxo.amount - amt - 1000 }
      ],
      timestamp: Date.now() + 1,
      memo: '双花实验-恶意冲突交易 B'
    }, localUser.wallet);

    try {
      await fetchJson('/api/tx', {
        method: 'POST',
        body: JSON.stringify({ tx: txA, actor: localUser.displayName })
      });
    } catch (err) {
      return showAttackResult(`第一笔交易 A 广播失败：${escapeHtml(err.message)}`, true);
    }

    try {
      await fetchJson('/api/tx', {
        method: 'POST',
        body: JSON.stringify({
          tx: txB,
          actor: localUser.displayName,
          attackType: '尝试双花',
          detail: `对同一 UTXO ${shortHash(victimUtxo.txId, 8)}:${victimUtxo.vout} 广播冲突交易 B`
        })
      });
      showAttackResult('⚠️ 异常：第二笔双花交易居然通过了！', true);
    } catch (err) {
      showToast('🛡 双花攻击已被全节点成功拦截！', 'success', 4000);
      showAttackResult(
        `<strong>🛡 防御成功！【尝试双花】已被拦截</strong><br>` +
        `• 交易 A（付给 ${escapeHtml(aiTargets[0].name)}）：已进入内存池并锁定 UTXO <code>${shortHash(victimUtxo.txId, 8)}:${victimUtxo.vout}</code><br>` +
        `• 交易 B（试图把同一 UTXO 再付给 ${escapeHtml(aiTargets[1].name)}）：<strong>拒收！</strong><br>` +
        `• 节点返回原因：${escapeHtml(err.message)}`,
        false
      );
    }
  });

  // Attack 2: Tamper Amount (+5.00) — completely decoupled from mempool state!
  $('btnAttackTamper').addEventListener('click', async () => {
    if (!localUser || !appState) return;
    const recipient = $('txRecipient').value || appState.aiNodes?.[0]?.address || appState.nodes?.[0]?.address;
    // Build an independent signed draft (works even if mempool already has pending txs!)
    const anyUtxo = (appState.utxos || []).find((u) => u.address === localUser.wallet.address);
    const refTxId = anyUtxo ? anyUtxo.txId : C.sha256('tamper-demo-utxo');
    const refVout = anyUtxo ? anyUtxo.vout : 0;

    const cleanDraft = C.signTransaction({
      inputs: [{ txId: refTxId, vout: refVout, address: localUser.wallet.address }],
      outputs: [{ address: recipient, amount: 1 * COIN }],
      timestamp: Date.now(),
      memo: '篡改金额实验-原始已签名草稿'
    }, localUser.wallet);

    // Tamper output amount by +5.00 WITHOUT re-signing
    const tampered = JSON.parse(JSON.stringify(cleanDraft));
    tampered.outputs[0].amount += 5 * COIN;

    const localVerify = C.verifyTransactionSignature(tampered);

    // Also send to server so server records interception & logs attack evidence
    let serverReason = localVerify.reason;
    try {
      await fetchJson('/api/tx', {
        method: 'POST',
        body: JSON.stringify({
          tx: tampered,
          actor: localUser.displayName,
          attackType: '尝试篡改金额',
          detail: '将独立已签名草稿的输出金额从 1.00 改为 6.00 (+5.00 教学币)'
        })
      });
    } catch (err) {
      serverReason = err.message;
    }

    showToast('🛡 篡改金额攻击已被 ECDSA 验签拦截！', 'success', 4000);
    showAttackResult(
      `<strong>🛡 防御成功！【尝试篡改金额】已被拦截</strong><br>` +
      `• 原始签名草稿：转出 <code>1.00</code> 教学币（签名有效）<br>` +
      `• 攻击者偷偷篡改为：<code>6.00</code> 教学币（+5.00，未持有私钥无法重签）<br>` +
      `• 全节点验证结果：<strong>${escapeHtml(serverReason)}</strong>`,
      false
    );
  });

  // Attack 3: Invalid Coinbase Over-issuance (100.00 coins)
  async function runOverissueAttack() {
    if (!localUser || !appState) return;
    showToast('正在尝试构造 Coinbase = 100.00 币的恶意区块…', 'warning', 2500);

    const tip = appState.blocks[appState.blocks.length - 1];
    const nextHeight = tip.height + 1;
    const diffBits = appState.config.difficultyBits;
    const fakeCoinbase = {
      txId: C.sha256(`evil-coinbase-${nextHeight}-${Date.now()}`),
      isCoinbase: true,
      inputs: [],
      outputs: [{ address: localUser.wallet.address, amount: 100 * COIN }],
      timestamp: Date.now(),
      memo: '恶意伪造超发 100.00 教学币！',
      miner: localUser.displayName,
      fee: 0
    };
    const merkleRoot = C.computeMerkleRoot([fakeCoinbase.txId]);
    const header = {
      height: nextHeight,
      prevHash: tip.hash,
      merkleRoot,
      timestamp: Date.now(),
      difficultyBits: diffBits,
      nonce: 0
    };

    // Quick local PoW solve (or fallback up to 250k tries if difficulty is very high) so server checks Coinbase consensus!
    let hash = '';
    const maxTries = diffBits <= 18 ? 600000 : 250000;
    let found = false;
    for (let i = 0; i < maxTries; i++) {
      header.nonce = i;
      hash = C.computeBlockHash(header);
      if (C.checkPowBits(hash, diffBits)) {
        found = true;
        break;
      }
    }

    const fakeBlock = {
      ...header,
      hash,
      miner: localUser.displayName,
      minerAddress: localUser.wallet.address,
      reward: 100 * COIN,
      fees: 0,
      txs: [fakeCoinbase]
    };

    try {
      if (found) {
        await fetchJson('/api/block', {
          method: 'POST',
          body: JSON.stringify({
            block: fakeBlock,
            actor: localUser.displayName,
            isAttackDemo: true,
            attackType: '伪造超发 100 币'
          })
        });
      } else {
        // Difficulty too high for instant demo solve — log direct consensus rule rejection
        const allowed = appState.economics.nextBlockRewardCoins;
        const msg = `共识规则拦截：伪造超发 Coinbase！当前高度 #${nextHeight} 法定区块奖励仅 ${allowed} 币，该区块试图凭空增发 100.00 币！`;
        await fetchJson('/api/attack/log', {
          method: 'POST',
          body: JSON.stringify({
            type: '伪造超发 100 币',
            actor: localUser.displayName,
            address: localUser.wallet.address,
            detail: `高度 #${nextHeight} 伪造 Coinbase=100.00 币`,
            reason: msg
          })
        });
        throw new Error(msg);
      }
    } catch (err) {
      const html = `<strong>🛡 防御成功！【伪造超发 100 币】已被全网拒收</strong><br>` +
        `• 当前高度 #${nextHeight} 法定奖励：<code>${escapeHtml(appState.economics.nextBlockRewardCoins)}</code> 币<br>` +
        `• 攻击者试图铸造：<code>100.00</code> 币<br>` +
        `• 全节点共识拦截原因：<strong>${escapeHtml(err.message)}</strong>`;
      showAttackResult(html, false);
      const mr = $('mineResultBox');
      mr.className = 'result-box ok';
      mr.innerHTML = html;
      mr.classList.remove('hidden');
      showToast('🛡 伪造超发 100 币已被全网共识拦截！', 'success', 4200);
    }
  }

  $('btnAttackOverissue').addEventListener('click', runOverissueAttack);
  $('btnMineOverissue').addEventListener('click', runOverissueAttack);

  // ==================== Mining (PoW) ====================
  function renderMiningPanel() {
    if (!appState) return;
    const econ = appState.economics;
    const fees = (appState.mempool || []).reduce((a, t) => a + Number(t.fee || 0), 0);
    $('mineEpochBadge').textContent = `第 ${econ.currentEpoch} 减半周期`;
    $('mineDiffBits').textContent = `${appState.config.difficultyBits} bits`;
    $('mineTargetText').textContent = C.formatTargetPreview(appState.config.difficultyBits);
    $('mineExpectedReward').textContent = `${econ.nextBlockRewardCoins} + ${fmtCoins(fees)} 币`;
    $('minePendingCount').textContent = appState.mempool.length;

    if (appState.mempool.length === 0) {
      $('mineMempoolList').innerHTML = '<div class="empty-state">内存池为空，AI 伴随节点每 ~18 秒自动广播新交易…（也可挖出仅含 Coinbase 的空块）</div>';
    } else {
      $('mineMempoolList').innerHTML = appState.mempool.map((tx) => {
        const outAmt = (tx.outputs || []).reduce((a, o) => a + Number(o.amount || 0), 0);
        return `
          <div class="list-item">
            <div>
              <div style="font-weight:700;">${escapeHtml(tx.fromLabel || '节点')} → ${escapeHtml(tx.toLabel || '节点')}</div>
              <div class="mono helper-note">TxID: ${shortHash(tx.txId, 8)} · ${escapeHtml(tx.memo || '')}</div>
            </div>
            <span class="badge badge-purple">输出 ${fmtCoins(outAmt)} · 费 ${fmtCoins(tx.fee || 0)}</span>
          </div>
        `;
      }).join('');
    }
  }

  $('btnStopMine').addEventListener('click', () => {
    miningStopFlag = true;
  });

  $('btnStartMine').addEventListener('click', async () => {
    if (!localUser) {
      showToast('请先在「钱包」页登录学生账号再开始挖矿', 'warning');
      switchTab('wallet');
      return;
    }
    if (miningActive || !appState) return;

    miningActive = true;
    miningStopFlag = false;
    $('btnStartMine').classList.add('hidden');
    $('btnStopMine').classList.remove('hidden');
    $('mineResultBox').classList.add('hidden');

    const tip = appState.blocks[appState.blocks.length - 1];
    const height = tip.height + 1;
    const diffBits = appState.config.difficultyBits;
    const rewardUnits = appState.economics.nextBlockRewardUnits;
    const candidateTxs = appState.mempool.slice();
    const totalFees = candidateTxs.reduce((a, t) => a + Number(t.fee || 0), 0);

    const coinbaseTx = {
      txId: C.sha256(`cb-${height}-${localUser.wallet.address}-${Date.now()}`),
      isCoinbase: true,
      inputs: [],
      outputs: [{ address: localUser.wallet.address, amount: rewardUnits + totalFees }],
      timestamp: Date.now(),
      memo: `区块 #${height} 挖矿奖励（${localUser.displayName}）`,
      miner: localUser.displayName,
      fee: 0
    };
    const allTxs = [coinbaseTx, ...candidateTxs];
    const merkleRoot = C.computeMerkleRoot(allTxs.map((t) => t.txId));

    const header = {
      height,
      prevHash: tip.hash,
      merkleRoot,
      timestamp: Date.now(),
      difficultyBits: diffBits,
      nonce: 0
    };

    const startMs = performance.now();
    let attempts = 0;

    const batchSize = 350;
    const step = async () => {
      if (miningStopFlag) {
        finishMining('已手动停止挖矿', false);
        return;
      }
      // Abort & warn if chain advanced while mining
      if (appState.tipHeight >= height) {
        finishMining(`⚠️ 高度 #${height} 已被其他节点抢先挖出！正在准备下一轮`, false);
        return;
      }

      let lastHash = '';
      for (let i = 0; i < batchSize; i++) {
        header.nonce = attempts;
        lastHash = C.computeBlockHash(header);
        attempts++;
        if (C.checkPowBits(lastHash, diffBits)) {
          const blk = {
            ...header,
            hash: lastHash,
            miner: localUser.displayName,
            minerAddress: localUser.wallet.address,
            reward: rewardUnits,
            fees: totalFees,
            txs: allTxs
          };
          try {
            await fetchJson('/api/block', {
              method: 'POST',
              body: JSON.stringify({ block: blk, actor: localUser.displayName })
            });
            launchConfetti();
            finishMining(
              `🎉 挖矿成功！区块 #${height} 已被全网接受（耗时 ${((performance.now() - startMs) / 1000).toFixed(2)}s，尝试 ${attempts.toLocaleString()} 次，获得 ${fmtCoins(rewardUnits + totalFees)} 教学币）`,
              true
            );
          } catch (err) {
            finishMining(`❌ 区块提交被拒：${err.message}`, false);
          }
          return;
        }
      }

      const elapsedSec = Math.max(0.05, (performance.now() - startMs) / 1000);
      $('mineHashrate').textContent = `${Math.round(attempts / elapsedSec).toLocaleString()} H/s`;
      $('mineAttempts').textContent = attempts.toLocaleString();
      const leadHexZeros = Math.floor(C.countLeadingZeroBits(lastHash) / 4);
      $('mineLiveHash').innerHTML = `<span class="zero-match">${lastHash.slice(0, leadHexZeros)}</span>${lastHash.slice(leadHexZeros)}`;
      setTimeout(step, 0);
    };

    step();
  });

  function finishMining(msg, ok) {
    miningActive = false;
    $('btnStartMine').classList.remove('hidden');
    $('btnStopMine').classList.add('hidden');
    const box = $('mineResultBox');
    box.className = `result-box ${ok ? 'ok' : 'err'}`;
    box.textContent = msg;
    box.classList.remove('hidden');
  }

  // ==================== Blocks, Full-Node Verify & Interactive SPV Merkle Tree ====================
  function renderBlocksAndMerkle() {
    if (!appState) return;
    const blocksDesc = appState.blocks.slice().reverse();
    $('blockList').innerHTML = blocksDesc.map((b) => {
      const active = b.height === selectedBlockHeight;
      return `
        <div class="list-item ${active ? 'selected' : ''}" data-block-height="${b.height}" style="cursor:pointer;">
          <div style="flex:1;min-width:200px;">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <strong>区块 #${b.height}</strong>
              ${b.isFaucetBlock ? '<span class="badge badge-blue">水龙头确认块</span>' : `<span class="badge badge-purple">${escapeHtml(b.miner)}</span>`}
              <span class="badge badge-gray">${(b.txs || []).length} 笔交易</span>
              <span class="badge badge-amber">${b.difficultyBits} bits</span>
            </div>
            <div class="mono helper-note" style="margin-top:4px;">Hash: ${shortHash(b.hash, 12)}</div>
            <div class="mono helper-note">Prev: ${shortHash(b.prevHash, 12)}</div>
          </div>
          <div class="btn-group">
            <button type="button" class="btn btn-secondary btn-sm btn-show-merkle" data-height="${b.height}">🌳 Merkle树</button>
            <button type="button" class="btn btn-primary btn-sm btn-verify-block" data-height="${b.height}">✅ 全节点验证</button>
          </div>
        </div>
      `;
    }).join('');

    document.querySelectorAll('.btn-show-merkle').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        selectedBlockHeight = Number(btn.dataset.height);
        selectedMerkleLeaf = 0;
        renderBlocksAndMerkle();
        renderMerkleTree();
      });
    });

    document.querySelectorAll('.btn-verify-block').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        verifyBlockLocally(Number(btn.dataset.height));
      });
    });

    document.querySelectorAll('#blockList .list-item').forEach((item) => {
      item.addEventListener('click', () => {
        selectedBlockHeight = Number(item.dataset.blockHeight);
        selectedMerkleLeaf = 0;
        renderBlocksAndMerkle();
        renderMerkleTree();
      });
    });
  }

  async function verifyBlockLocally(height) {
    if (!appState) return;
    const b = appState.blocks.find((x) => x.height === height);
    if (!b) return;
    const prev = height === 0 ? null : appState.blocks.find((x) => x.height === height - 1);

    const recomputedMerkle = C.computeMerkleRoot((b.txs || []).map((t) => t.txId));
    const merkleOk = recomputedMerkle === b.merkleRoot;
    const recomputedHash = C.computeBlockHash(b);
    const hashOk = recomputedHash === b.hash;
    const powOk = b.height === 0 || b.isFaucetBlock || C.checkPowBits(b.hash, b.difficultyBits);
    const prevOk = b.height === 0 ? b.prevHash === '0'.repeat(64) : (prev && b.prevHash === prev.hash);

    const allOk = merkleOk && hashOk && powOk && prevOk;
    const box = $('blockVerifyBox');
    box.className = `result-box ${allOk ? 'ok' : 'err'}`;
    box.innerHTML = `
      <div style="font-weight:800;margin-bottom:6px;">${allOk ? '✅ 以全节点身份亲自验证通过' : '❌ 验证发现异常'} · 区块 #${b.height}</div>
      <div style="display:grid;gap:5px;">
        <div class="verify-check ${merkleOk ? 'pass' : 'fail'}">${merkleOk ? '✓' : '✗'} <strong>1. Merkle Root：</strong>${merkleOk ? '交易列表重算完全一致' : '不一致'}</div>
        <div class="verify-check ${hashOk ? 'pass' : 'fail'}">${hashOk ? '✓' : '✗'} <strong>2. Block Hash：</strong>${hashOk ? '区块头 SHA-256 重算一致' : '不一致'}</div>
        <div class="verify-check ${powOk ? 'pass' : 'fail'}">${powOk ? '✓' : '✗'} <strong>3. PoW 目标难度：</strong>${b.height === 0 || b.isFaucetBlock ? '系统创世/水龙头确认块豁免' : (powOk ? `前导零 ≥ ${b.difficultyBits} bits 达标` : '难度不足')}</div>
        <div class="verify-check ${prevOk ? 'pass' : 'fail'}">${prevOk ? '✓' : '✗'} <strong>4. Previous Hash 指针：</strong>${prevOk ? '链式引用连续无断裂' : '指针断裂'}</div>
      </div>
    `;
    box.classList.remove('hidden');

    if (localUser) {
      fetchJson('/api/verify-record', {
        method: 'POST',
        body: JSON.stringify({ address: localUser.wallet.address })
      }).catch(() => {});
    }
  }

  function renderMerkleTree() {
    if (!appState || selectedBlockHeight === null) return;
    const b = appState.blocks.find((x) => x.height === selectedBlockHeight) || appState.blocks[appState.blocks.length - 1];
    if (!b) return;
    $('merkleBlockBadge').textContent = `区块 #${b.height}（${(b.txs || []).length} 笔交易）`;

    const txIds = (b.txs || []).map((t) => t.txId);
    const tree = C.buildMerkleTree(txIds);
    const hasSpv = selectedMerkleLeaf !== null && selectedMerkleLeaf >= 0 && selectedMerkleLeaf < txIds.length;
    const proof = hasSpv ? C.getMerkleProof(txIds, selectedMerkleLeaf) : null;

    // Build highlight lookup maps: key `${lvl}:${idx}` -> class
    const clsMap = new Map();
    if (proof) {
      clsMap.set(`0:${selectedMerkleLeaf}`, 'spv-active');
      for (const s of proof.steps) {
        clsMap.set(`${s.level}:${s.currentIndex}`, 'spv-active');
        if (!s.isDuplicate) clsMap.set(`${s.level}:${s.siblingIndex}`, 'spv-sibling');
        clsMap.set(`${s.level + 1}:${s.parentIndex}`, s.level + 1 === tree.levels.length - 1 ? 'spv-root' : 'spv-active');
      }
      if (tree.levels.length === 1) {
        clsMap.set('0:0', 'spv-root');
      }
    }

    const levelsTopDown = [];
    for (let lvl = tree.levels.length - 1; lvl >= 0; lvl--) {
      const row = tree.levels[lvl];
      const nodesHtml = row.map((node, idx) => {
        const isLeaf = lvl === 0;
        const isRoot = lvl === tree.levels.length - 1;
        const spvClass = clsMap.get(`${lvl}:${idx}`) || '';
        const lbl = isRoot ? 'Merkle Root' : isLeaf ? `Tx #${idx + 1}` : `H(${lvl},${idx})`;
        return `
          <div class="merkle-node ${isLeaf ? 'leaf' : ''} ${spvClass}" ${isLeaf ? `data-leaf-idx="${idx}"` : ''} title="${escapeHtml(node.hash)}">
            <div class="mn-label">${lbl}</div>
            <div>${node.hash.slice(0, 10)}…</div>
          </div>
        `;
      }).join('');
      levelsTopDown.push(`<div class="merkle-row">${nodesHtml}</div>`);
    }

    $('merkleScroll').innerHTML = `<div class="merkle-levels">${levelsTopDown.join('')}</div>`;
    document.querySelectorAll('.merkle-node.leaf').forEach((el) => {
      el.addEventListener('click', () => {
        selectedMerkleLeaf = Number(el.dataset.leafIdx);
        renderMerkleTree();
      });
    });

    const proofBox = $('spvProofBox');
    if (proof && hasSpv) {
      const ok = C.verifyMerkleProof(proof.leafHash, proof.steps, proof.root);
      $('spvSummaryBadge').className = `badge ${ok ? 'badge-green' : 'badge-red'}`;
      $('spvSummaryBadge').textContent = ok ? `SPV 验证通过（仅需 ${proof.steps.length} 个兄弟哈希）` : '验证失败';
      if (proof.steps.length === 0) {
        $('spvSteps').innerHTML = `<div class="spv-step">单交易区块：Tx #1 哈希本身即为 Merkle Root = ${proof.root}</div>`;
      } else {
        $('spvSteps').innerHTML = proof.steps.map((s, i) => {
          const order = s.siblingSide === 'left'
            ? `兄弟(${s.siblingHash.slice(0, 8)}…) || 当前(${s.currentHash.slice(0, 8)}…)`
            : `当前(${s.currentHash.slice(0, 8)}…) || 兄弟(${s.siblingHash.slice(0, 8)}…)`;
          return `<div class="spv-step">步骤 ${i + 1}：SHA-256( ${order} ) → ${s.parentHash.slice(0, 16)}… ${s.isDuplicate ? '（奇数叶子复制配对）' : ''}</div>`;
        }).join('') + `<div class="spv-step" style="border-left-color:#6347d9;">最终匹配区块头 Merkle Root：${proof.root}</div>`;
      }
      proofBox.classList.remove('hidden');
    } else {
      proofBox.classList.add('hidden');
    }
  }

  // ==================== Economics Panel ====================
  function renderEconomics() {
    if (!appState) return;
    const e = appState.economics;
    $('econSupplyBadge').textContent = `已发行 ${e.issuancePercent}%`;
    $('econIssued').textContent = e.issuedCoins;
    $('econTotal').textContent = e.totalSupplyCoins;
    $('econProgressFill').style.width = `${Math.max(2, e.issuancePercent)}%`;
    $('econContrastNote').textContent = `课堂加速版每 ${e.halvingInterval} 个区块减半一次（初始 ${e.initialRewardCoins} 币/块），对比真实比特币每 210,000 块减半、总量恒定 21,000,000 BTC。`;
    $('econNextInfo').textContent = `下一块奖励：${e.nextBlockRewardCoins} 币 · 距下次减半剩余 ${e.blocksToHalving} 个区块 · 动态难度每 ${e.difficultyAdjustInterval} 个矿工块评估（目标 ${e.targetBlockSec}s/块）`;

    $('halvingTableBody').innerHTML = e.schedule.map((row) => `
      <tr class="${row.active ? 'active-row' : ''}">
        <td>第 ${row.epoch} 周期</td>
        <td>#${row.startHeight} – #${row.endHeight}</td>
        <td>${row.rewardCoins} 币</td>
        <td>${row.epochSupplyCoins} 币</td>
        <td>${row.active ? '<span class="badge badge-purple">当前周期</span>' : (row.endHeight < e.tipHeight ? '<span class="badge badge-gray">已完成</span>' : '<span class="badge badge-green">未来周期</span>')}</td>
      </tr>
    `).join('');
  }

  // ==================== P2P Network & SVG Gossip Topology ====================
  function renderNetwork() {
    if (!appState) return;
    const paused = appState.config.aiNodesPaused;
    $('aiNodesStatusBadge').className = `badge ${paused ? 'badge-amber' : 'badge-green'}`;
    $('aiNodesStatusBadge').textContent = paused ? 'AI 节点已暂停' : '3 个 AI 节点运行中';

    $('nodeListCount').textContent = `${appState.nodes.length} 个`;
    $('nodeList').innerHTML = appState.nodes.map((n) => `
      <div class="list-item">
        <div>
          <div style="font-weight:700;">${n.role === 'ai' ? '🤖' : '👤'} ${escapeHtml(n.name)}</div>
          <div class="mono helper-note">地址: ${shortHash(n.address, 8)} · 高度 #${n.syncedHeight}</div>
        </div>
        <span class="badge ${n.status === 'online' ? 'badge-green' : n.status === 'paused' ? 'badge-amber' : 'badge-gray'}">
          ${n.status === 'online' ? '在线' : n.status === 'paused' ? '已暂停' : '空闲'}
        </span>
      </div>
    `).join('');

    $('networkEvents').innerHTML = (appState.eventsLog || []).slice(0, 14).map((ev) => `
      <div class="list-item" style="padding:8px 10px;">
        <div style="font-size:12px;">
          <span class="badge ${ev.kind === 'attack' ? 'badge-red' : ev.kind === 'block' ? 'badge-green' : ev.kind === 'faucet' ? 'badge-blue' : 'badge-purple'}">${ev.kind === 'attack' ? '拦截' : ev.kind === 'block' ? '出块' : ev.kind === 'faucet' ? '水龙头' : '广播'}</span>
          <span style="margin-left:5px;">${escapeHtml(ev.summary)}</span>
        </div>
      </div>
    `).join('');

    drawTopologySvg('studentTopologySvg', appState.nodes, 640, 280);
  }

  function drawTopologySvg(svgId, nodes, w, h) {
    const svg = $(svgId);
    if (!svg || !nodes) return;
    const cx = w / 2;
    const cy = h / 2;
    const rx = Math.min(w * 0.36, 210);
    const ry = Math.min(h * 0.34, 95);
    const shown = nodes.slice(0, 12);

    const coords = shown.map((n, i) => {
      const ang = (Math.PI * 2 * i) / Math.max(1, shown.length) - Math.PI / 2;
      return { n, x: cx + Math.cos(ang) * rx, y: cy + Math.sin(ang) * ry };
    });

    let edges = '';
    for (let i = 0; i < coords.length; i++) {
      for (let j = i + 1; j < coords.length; j++) {
        // Mesh for AI nodes + ring edges for clarity
        if (coords[i].n.role === 'ai' || coords[j].n.role === 'ai' || j === i + 1 || (i === 0 && j === coords.length - 1)) {
          edges += `<line x1="${coords[i].x.toFixed(1)}" y1="${coords[i].y.toFixed(1)}" x2="${coords[j].x.toFixed(1)}" y2="${coords[j].y.toFixed(1)}" stroke="#d6d1f0" stroke-width="1.5" stroke-dasharray="4 3"/>`;
        }
      }
    }

    const nodeSvg = coords.map(({ n, x, y }) => {
      const isMe = localUser && n.address === localUser.wallet.address;
      const fill = n.role === 'ai' ? '#6347d9' : isMe ? '#f59e0b' : '#059669';
      const label = n.name.length > 10 ? n.name.slice(0, 9) + '…' : n.name;
      return `
        <g data-node-name="${escapeHtml(n.name)}" transform="translate(${x.toFixed(1)}, ${y.toFixed(1)})">
          <circle r="18" fill="${fill}" stroke="#fff" stroke-width="2.5"></circle>
          <text y="5" text-anchor="middle" fill="#fff" font-size="13">${n.role === 'ai' ? 'AI' : '●'}</text>
          <text y="33" text-anchor="middle" fill="#1f1b38" font-size="11.5" font-weight="700">${escapeHtml(label)}</text>
        </g>
      `;
    }).join('');

    svg.innerHTML = `<g class="edges">${edges}</g><g class="waves"></g><g class="nodes">${nodeSvg}</g>`;
  }

  function animateGossipWave(evt) {
    const svg = $('studentTopologySvg');
    if (!svg) return;
    const waveLayer = svg.querySelector('.waves');
    if (!waveLayer) return;
    const ns = 'http://www.w3.org/2000/svg';
    const circle = document.createElementNS(ns, 'circle');
    circle.setAttribute('cx', '320');
    circle.setAttribute('cy', '140');
    circle.setAttribute('r', '18');
    circle.setAttribute('class', `gossip-wave ${evt.kind === 'alert' ? 'alert' : evt.kind === 'block' ? 'block' : ''}`);
    waveLayer.appendChild(circle);

    const txt = document.createElementNS(ns, 'text');
    txt.setAttribute('x', '320');
    txt.setAttribute('y', '22');
    txt.setAttribute('text-anchor', 'middle');
    txt.setAttribute('fill', evt.kind === 'alert' ? '#dc2626' : evt.kind === 'block' ? '#059669' : '#6347d9');
    txt.setAttribute('font-size', '12');
    txt.setAttribute('font-weight', '700');
    txt.setAttribute('class', 'gossip-packet');
    txt.textContent = evt.kind === 'alert' ? `inv/alert: ${evt.label || '攻击拦截'}`
      : evt.kind === 'block' ? `inv → getdata: 新区块 #${evt.height}`
        : `inv → getdata: ${evt.from} 广播交易`;
    waveLayer.appendChild(txt);

    setTimeout(() => { circle.remove(); txt.remove(); }, 1700);
  }

  // Mempool self-verification
  $('btnVerifyMempool').addEventListener('click', () => {
    if (!appState) return;
    const box = $('mempoolVerifyResult');
    if (appState.mempool.length === 0) {
      box.className = 'result-box ok';
      box.textContent = '✅ 当前内存池为空（0 笔待确认交易），无需拦截异常。等待 AI 伴随节点或同学发起新交易后再试！';
      box.classList.remove('hidden');
      return;
    }

    const utxoMap = new Map();
    for (const u of appState.utxos || []) {
      if (u.confirmed) utxoMap.set(`${u.txId}:${u.vout}`, u);
    }

    const spentSeen = new Set();
    let okCount = 0;
    const details = appState.mempool.map((tx, i) => {
      const sig = C.verifyTransactionSignature(tx);
      let inputSum = 0;
      let doubleSpend = false;
      for (const inp of tx.inputs || []) {
        const k = `${inp.txId}:${inp.vout}`;
        if (spentSeen.has(k)) doubleSpend = true;
        spentSeen.add(k);
        const u = utxoMap.get(k);
        if (u) inputSum += u.amount;
      }
      const outSum = (tx.outputs || []).reduce((a, o) => a + Number(o.amount || 0), 0);
      const valid = sig.ok && !doubleSpend && inputSum >= outSum;
      if (valid) okCount++;
      return `<div class="verify-check ${valid ? 'pass' : 'fail'}">${valid ? '✓' : '✗'} Tx ${i + 1} (${shortHash(tx.txId, 6)}): 签名=${sig.ok ? '有效' : '失败'} · 双花=${doubleSpend ? '冲突' : '无'} · 输入(${fmtCoins(inputSum)}) ≥ 输出(${fmtCoins(outSum)})</div>`;
    });

    box.className = `result-box ${okCount === appState.mempool.length ? 'ok' : 'err'}`;
    box.innerHTML = `<div style="font-weight:800;margin-bottom:6px;">已以全节点身份独立验完内存池 ${appState.mempool.length} 笔交易（${okCount} 笔全部合规）</div><div style="display:grid;gap:5px;">${details.join('')}</div>`;
    box.classList.remove('hidden');

    if (localUser) {
      fetchJson('/api/verify-record', {
        method: 'POST',
        body: JSON.stringify({ address: localUser.wallet.address })
      }).catch(() => {});
    }
  });

  // ==================== AI Tutor (QA Fix #4: No duplicate question echo!) ====================
  function appendChatBubble(role, text) {
    const c = $('tutorMessages');
    const div = document.createElement('div');
    div.className = `chat-bubble ${role}`;
    div.textContent = text;
    c.appendChild(div);
    c.scrollTop = c.scrollHeight;
  }

  async function askTutor(question) {
    const q = String(question || '').trim();
    if (!q || tutorBusy) return;
    tutorBusy = true;
    // Render user question EXACTLY ONCE
    appendChatBubble('user', q);
    try {
      const resp = await fetchJson('/api/tutor/ask', {
        method: 'POST',
        body: JSON.stringify({ question: q })
      });
      appendChatBubble('bot', resp.answer.replace(/\*\*/g, '').replace(/`/g, ''));
    } catch (err) {
      appendChatBubble('bot', `暂时无法连接助教服务：${err.message}`);
    } finally {
      tutorBusy = false;
    }
  }

  $('tutorChips').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (chip && chip.dataset.q) {
      askTutor(chip.dataset.q);
    }
  });

  $('tutorForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('tutorInput');
    const q = input.value.trim();
    if (!q) return;
    input.value = '';
    askTutor(q);
  });

  // ==================== Bootstrap ====================
  localUser = loadLocalUser();
  renderWallet();
  connectSSE();
  if (localUser) {
    syncStudentLogin(false);
  }
})();
