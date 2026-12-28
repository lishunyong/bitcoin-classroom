/**
 * Teacher Big-Screen Dashboard Controller (/instructor)
 * Zero External Dependencies · Offline-Ready LAN QR Code · SVG Charts · CSV/JSON Evidence Export
 */
(function () {
  'use strict';

  const PIN_KEY = 'btc_lan_teacher_pin_v1';
  let currentPin = sessionStorage.getItem(PIN_KEY) || '';
  let state = null;
  let sse = null;
  let selectedJoinUrl = '';

  const $ = (id) => document.getElementById(id);
  const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
  const shortHash = (h, n = 6) => h ? `${h.slice(0, n)}…${h.slice(-4)}` : '-';

  function showToast(msg, type = 'info') {
    const c = $('toastContainer');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    c.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s';
      setTimeout(() => el.remove(), 260);
    }, 3500);
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      headers: {
        'Content-Type': 'application/json',
        'X-Instructor-Pin': currentPin,
        ...(opts.headers || {})
      },
      ...opts
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
    return data;
  }

  // ==================== PIN Auth ====================
  async function tryUnlock(pin) {
    try {
      const resp = await fetch('/api/instructor/verify-pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Instructor-Pin': pin },
        body: JSON.stringify({ pin })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || 'PIN 错误');
      currentPin = pin;
      sessionStorage.setItem(PIN_KEY, pin);
      $('pinGate').classList.add('hidden');
      $('dashboardView').classList.remove('hidden');
      $('pinError').classList.add('hidden');
      applyState(data.state);
      connectSSE();
    } catch (err) {
      $('pinError').textContent = err.message;
      $('pinError').classList.remove('hidden');
      sessionStorage.removeItem(PIN_KEY);
    }
  }

  $('pinForm').addEventListener('submit', (e) => {
    e.preventDefault();
    tryUnlock($('pinInput').value.trim());
  });

  // ==================== SSE Live Sync ====================
  function connectSSE() {
    if (sse) sse.close();
    sse = new EventSource('/events');
    sse.onopen = () => {
      $('instConnBadge').classList.remove('offline');
      $('instConnText').textContent = '实时同步中';
    };
    sse.onerror = () => {
      $('instConnBadge').classList.add('offline');
      $('instConnText').textContent = '连接断开，重连中…';
    };
    sse.addEventListener('state', (e) => {
      try { applyState(JSON.parse(e.data)); } catch (err) {}
    });
    sse.addEventListener('gossip', (e) => {
      try { animateWave(JSON.parse(e.data)); } catch (err) {}
    });
  }

  // ==================== QR Code Renderer ====================
  function renderQrForUrl(url) {
    selectedJoinUrl = url;
    $('qrUrlText').textContent = url;
    $('linkOpenStudent').href = url;
    try {
      $('qrFrame').innerHTML = window.BtcQRCode.toSVG(url, { size: 190, margin: 3, fg: '#1e1b4b', bg: '#ffffff' });
    } catch (e) {
      $('qrFrame').textContent = 'QR 生成失败';
    }
  }

  function isPrivateOrLocalHost(host) {
    return host === 'localhost' || host === '127.0.0.1' || /^192\.168\./.test(host) || /^10\./.test(host) || /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);
  }

  function renderLanSelector(lanUrls) {
    const sel = $('lanIfaceSelect');
    const hintEl = $('qrNetworkHint');
    const prev = sel.value;
    const currentOrigin = `${location.protocol}//${location.host}`;
    const isLocalMode = isPrivateOrLocalHost(location.hostname);
    if (hintEl) {
      hintEl.textContent = isLocalMode
        ? '提示：当前为本地局域网模式，请确保教师电脑与学生手机连接同一 Wi-Fi（或开启电脑移动热点）且放行 TCP 3000 端口。'
        : '提示：学生使用手机浏览器直接扫码或打开上方链接即可加入课堂（支持校园网、Wi-Fi 或 4G/5G 移动网络直接访问）。';
    }
    const list = [];
    if (!isLocalMode) {
      list.push({ iface: '公网访问地址', ip: location.hostname, studentUrl: currentOrigin });
    } else {
      if (lanUrls && lanUrls.length > 0) {
        for (const u of lanUrls) {
          if (!list.some((x) => x.studentUrl === u.studentUrl)) list.push(u);
        }
      }
      if (list.length === 0) {
        list.push({ iface: '本机', ip: location.hostname, studentUrl: currentOrigin });
      }
    }
    sel.innerHTML = list.map((u) => `<option value="${escapeHtml(u.studentUrl)}">[${escapeHtml(u.iface)}] ${escapeHtml(u.studentUrl)}</option>`).join('');
    if (prev && Array.from(sel.options).some((o) => o.value === prev)) {
      sel.value = prev;
    } else {
      sel.selectedIndex = 0;
    }
    if (sel.value !== selectedJoinUrl) {
      renderQrForUrl(sel.value);
    }
  }

  $('lanIfaceSelect').addEventListener('change', (e) => renderQrForUrl(e.target.value));
  $('btnCopyJoinUrl').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(selectedJoinUrl);
      showToast('已复制学生接入地址', 'success');
    } catch (e) {
      showToast('请手动复制上方 URL', 'warning');
    }
  });

  // ==================== Render Dashboard ====================
  function applyState(next) {
    state = next;
    $('dHeight').textContent = `#${state.tipHeight}`;
    $('dMinedCount').textContent = `矿工出块 ${state.stats.minedBlocks}`;
    $('dTxs').textContent = state.stats.totalTxs;
    $('dMempool').textContent = `内存池 ${state.stats.mempoolCount} 待确认`;
    $('dStudents').textContent = state.stats.studentCount;
    $('dSseClients').textContent = `实时连接 ${state.stats.onlineSseClients}`;
    $('dDiff').textContent = `${state.config.difficultyBits} bits`;
    $('dReward').textContent = `下一块 ${state.economics.nextBlockRewardCoins} 币`;
    $('dAttacks').textContent = state.stats.attackBlockedCount;
    $('dVerifies').textContent = `学生亲自验证 ${state.stats.totalVerifications} 次`;

    const paused = state.config.aiNodesPaused;
    $('dAiBadge').className = `badge ${paused ? 'badge-amber' : 'badge-green'}`;
    $('dAiBadge').textContent = paused ? 'AI 节点已暂停' : '3 个 AI 节点运行中';
    $('btnToggleAiNodes').textContent = paused ? '▶️ 恢复 AI 伴随节点' : '⏸ 暂停 AI 伴随节点';

    if (document.activeElement !== $('ctrlDiff')) $('ctrlDiff').value = state.config.difficultyBits;
    if (document.activeElement !== $('ctrlHalving')) $('ctrlHalving').value = state.config.halvingInterval;

    renderLanSelector(state.lanUrls);
    drawTopology('instTopologySvg', state.nodes, 760, 320);
    drawIssuanceChart(state.economics);
    drawDifficultyChart(state.difficultyHistory || []);

    // Leaderboard
    const lb = state.leaderboard || [];
    $('leaderboardBody').innerHTML = lb.length === 0
      ? '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);">暂无学生或 AI 矿工出块</td></tr>'
      : lb.map((r, i) => `
        <tr>
          <td>${i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : i + 1}</td>
          <td><strong>${escapeHtml(r.miner)}</strong></td>
          <td>${r.blocks}</td>
          <td>${r.rewardsCoins} 币</td>
          <td>${r.feesCoins} 币</td>
        </tr>
      `).join('');

    // Attack logs
    const al = state.attackLogs || [];
    $('attackLogList').innerHTML = al.length === 0
      ? '<div class="empty-state">尚未拦截到攻击实验（学生点击双花/篡改/超发 100 币或教师注入后将在此实时显示）</div>'
      : al.slice(0, 12).map((a) => `
        <div class="list-item" style="padding:8px 10px;">
          <div style="font-size:12px;">
            <span class="badge badge-red">${escapeHtml(a.type)}</span>
            <strong style="margin-left:5px;">${escapeHtml(a.actor)}</strong>
            <div class="helper-note" style="margin-top:2px;">${escapeHtml(a.reason)}</div>
          </div>
        </div>
      `).join('');

    // Student table
    const students = (state.nodes || []).filter((n) => n.role === 'student');
    $('studentTableBody').innerHTML = students.length === 0
      ? '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);">等待学生扫码登录…</td></tr>'
      : students.map((s) => `
        <tr>
          <td><strong>${escapeHtml(s.name)}</strong></td>
          <td class="mono">${shortHash(s.address, 6)}</td>
          <td>${s.minedBlocks || 0}</td>
          <td>${s.validTxs || 0}</td>
          <td>${s.verifications || 0}</td>
          <td>${s.attacksAttempted || 0}</td>
          <td><span class="badge ${s.status === 'online' ? 'badge-green' : 'badge-gray'}">${s.status === 'online' ? '在线' : '空闲'}</span></td>
        </tr>
      `).join('');
  }

  // ==================== SVG Topology & Wave Animation ====================
  function drawTopology(svgId, nodes, w, h) {
    const svg = $(svgId);
    if (!svg || !nodes) return;
    const cx = w / 2, cy = h / 2;
    const rx = Math.min(w * 0.37, 260);
    const ry = Math.min(h * 0.36, 112);
    const shown = nodes.slice(0, 16);
    const coords = shown.map((n, i) => {
      const ang = (Math.PI * 2 * i) / Math.max(1, shown.length) - Math.PI / 2;
      return { n, x: cx + Math.cos(ang) * rx, y: cy + Math.sin(ang) * ry };
    });
    let edges = '';
    for (let i = 0; i < coords.length; i++) {
      for (let j = i + 1; j < coords.length; j++) {
        if (coords[i].n.role === 'ai' || coords[j].n.role === 'ai' || j === i + 1 || (i === 0 && j === coords.length - 1)) {
          edges += `<line x1="${coords[i].x.toFixed(1)}" y1="${coords[i].y.toFixed(1)}" x2="${coords[j].x.toFixed(1)}" y2="${coords[j].y.toFixed(1)}" stroke="#d6d1f0" stroke-width="1.5" stroke-dasharray="4 3"/>`;
        }
      }
    }
    const nodesSvg = coords.map(({ n, x, y }) => `
      <g transform="translate(${x.toFixed(1)}, ${y.toFixed(1)})">
        <circle r="20" fill="${n.role === 'ai' ? '#6347d9' : '#059669'}" stroke="#fff" stroke-width="2.5"/>
        <text y="5" text-anchor="middle" fill="#fff" font-size="12" font-weight="700">${n.role === 'ai' ? 'AI' : '生'}</text>
        <text y="35" text-anchor="middle" fill="#1f1b38" font-size="11.5" font-weight="700">${escapeHtml(n.name.slice(0, 10))}</text>
      </g>
    `).join('');
    svg.innerHTML = `<g class="edges">${edges}</g><g class="waves"></g><g class="nodes">${nodesSvg}</g>`;
  }

  function animateWave(evt) {
    const svg = $('instTopologySvg');
    if (!svg) return;
    const waveLayer = svg.querySelector('.waves');
    if (!waveLayer) return;
    const ns = 'http://www.w3.org/2000/svg';
    const circle = document.createElementNS(ns, 'circle');
    circle.setAttribute('cx', '380');
    circle.setAttribute('cy', '160');
    circle.setAttribute('r', '20');
    circle.setAttribute('class', `gossip-wave ${evt.kind === 'alert' ? 'alert' : evt.kind === 'block' ? 'block' : ''}`);
    waveLayer.appendChild(circle);

    const txt = document.createElementNS(ns, 'text');
    txt.setAttribute('x', '380');
    txt.setAttribute('y', '24');
    txt.setAttribute('text-anchor', 'middle');
    txt.setAttribute('fill', evt.kind === 'alert' ? '#dc2626' : evt.kind === 'block' ? '#059669' : '#6347d9');
    txt.setAttribute('font-size', '13');
    txt.setAttribute('font-weight', '700');
    txt.setAttribute('class', 'gossip-packet');
    txt.textContent = evt.kind === 'alert' ? `🛡 攻击拦截：${evt.label}`
      : evt.kind === 'block' ? `⛏ inv → getdata: 新区块 #${evt.height} (${evt.from})`
        : `📡 inv → getdata: ${evt.from} 广播交易`;
    waveLayer.appendChild(txt);
    setTimeout(() => { circle.remove(); txt.remove(); }, 1700);
  }

  // ==================== Pure SVG Charts ====================
  function drawIssuanceChart(econ) {
    const rows = econ.schedule || [];
    const w = 520, h = 190, padL = 42, padR = 16, padT = 18, padB = 34;
    const maxReward = Math.max(1, ...rows.map((r) => Number(r.rewardCoins)));
    const bw = (w - padL - padR) / Math.max(1, rows.length);
    const bars = rows.map((r, i) => {
      const val = Number(r.rewardCoins);
      const bh = ((h - padT - padB) * val) / maxReward;
      const x = padL + i * bw + bw * 0.16;
      const y = h - padB - bh;
      const fill = r.active ? '#f59e0b' : '#7c3aed';
      return `
        <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(bw * 0.68).toFixed(1)}" height="${bh.toFixed(1)}" rx="5" fill="${fill}" opacity="${r.active ? '1' : '0.82'}"/>
        <text x="${(x + bw * 0.34).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" font-size="11" fill="#1f1b38" font-weight="700">${val}</text>
        <text x="${(x + bw * 0.34).toFixed(1)}" y="${h - 12}" text-anchor="middle" font-size="11" fill="#64607d">周期${r.epoch}</text>
      `;
    }).join('');
    $('issuanceChartWrap').innerHTML = `<svg viewBox="0 0 ${w} ${h}" width="100%" height="185"><line x1="${padL}" y1="${h - padB}" x2="${w - padR}" y2="${h - padB}" stroke="#cbd5e1" stroke-width="1.5"/>${bars}</svg>`;
  }

  function drawDifficultyChart(history) {
    const pts = history.length > 0 ? history : [{ height: 0, bits: 17 }];
    const w = 520, h = 190, padL = 42, padR = 16, padT = 18, padB = 34;
    const minB = Math.max(10, Math.min(...pts.map((p) => p.bits)) - 2);
    const maxB = Math.max(minB + 4, Math.max(...pts.map((p) => p.bits)) + 2);
    const coords = pts.map((p, i) => {
      const x = padL + (pts.length === 1 ? (w - padL - padR) / 2 : (i / (pts.length - 1)) * (w - padL - padR));
      const y = h - padB - ((p.bits - minB) / (maxB - minB)) * (h - padT - padB);
      return { x, y, p };
    });
    const pathD = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    const dots = coords.map((c) => `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="4" fill="#6347d9"/><text x="${c.x.toFixed(1)}" y="${(c.y - 8).toFixed(1)}" text-anchor="middle" font-size="10" fill="#4c33b8">${c.p.bits}</text>`).join('');
    $('difficultyChartWrap').innerHTML = `<svg viewBox="0 0 ${w} ${h}" width="100%" height="185"><line x1="${padL}" y1="${h - padB}" x2="${w - padR}" y2="${h - padB}" stroke="#cbd5e1" stroke-width="1.5"/><path d="${pathD}" fill="none" stroke="#7c3aed" stroke-width="2.5"/>${dots}<text x="${w / 2}" y="${h - 10}" text-anchor="middle" font-size="11" fill="#64607d">区块高度演进（最新 #${pts[pts.length - 1].height}）</text></svg>`;
  }

  // ==================== Teacher Controls ====================
  $('btnApplyDiff').addEventListener('click', async () => {
    try {
      const bits = Number($('ctrlDiff').value);
      await api('/api/instructor/difficulty', { method: 'POST', body: JSON.stringify({ difficultyBits: bits }) });
      showToast(`已调整全网难度为 ${bits} bits`, 'success');
    } catch (err) { showToast(err.message, 'error'); }
  });

  $('btnApplyHalving').addEventListener('click', async () => {
    try {
      const interval = Number($('ctrlHalving').value);
      await api('/api/instructor/halving', { method: 'POST', body: JSON.stringify({ halvingInterval: interval }) });
      showToast(`已调整减半周期为每 ${interval} 块`, 'success');
    } catch (err) { showToast(err.message, 'error'); }
  });

  $('btnAirdropAll').addEventListener('click', async () => {
    try {
      const coins = Number($('ctrlAirdropCoins').value || 5);
      const resp = await api('/api/instructor/airdrop', { method: 'POST', body: JSON.stringify({ coins }) });
      showToast(`已向 ${resp.count} 位学生空投 ${coins} 教学币`, 'success');
    } catch (err) { showToast(err.message, 'error'); }
  });

  $('btnToggleAiNodes').addEventListener('click', async () => {
    if (!state) return;
    try {
      const nextPaused = !state.config.aiNodesPaused;
      await api('/api/instructor/ai-nodes', { method: 'POST', body: JSON.stringify({ paused: nextPaused }) });
      showToast(nextPaused ? '已暂停 3 个 AI 伴随节点' : '已恢复 3 个 AI 伴随节点', 'info');
    } catch (err) { showToast(err.message, 'error'); }
  });

  $('btnInjectDouble').addEventListener('click', () => injectAttack('double-spend'));
  $('btnInjectTamper').addEventListener('click', () => injectAttack('tamper'));
  $('btnInjectCoinbase').addEventListener('click', () => injectAttack('coinbase'));

  async function injectAttack(kind) {
    try {
      await api('/api/instructor/inject-attack', { method: 'POST', body: JSON.stringify({ kind }) });
      showToast('已在大屏与全网推送攻击拦截演示事件', 'success');
    } catch (err) { showToast(err.message, 'error'); }
  }

  // Export CSV / JSON
  $('btnExportCsv').addEventListener('click', () => {
    window.location.href = `/api/instructor/export?format=csv&pin=${encodeURIComponent(currentPin)}`;
  });
  $('btnExportJson').addEventListener('click', () => {
    window.location.href = `/api/instructor/export?format=json&pin=${encodeURIComponent(currentPin)}`;
  });

  // In-page Reset Modal
  $('btnResetChain').addEventListener('click', () => $('resetModal').classList.add('open'));
  $('btnCancelReset').addEventListener('click', () => $('resetModal').classList.remove('open'));
  $('resetModal').addEventListener('click', (e) => { if (e.target === $('resetModal')) $('resetModal').classList.remove('open'); });
  $('btnConfirmReset').addEventListener('click', async () => {
    $('resetModal').classList.remove('open');
    try {
      await api('/api/instructor/reset', { method: 'POST', body: JSON.stringify({}) });
      showToast('已重置整条课堂区块链', 'warning');
    } catch (err) { showToast(err.message, 'error'); }
  });

  // Auto-unlock if PIN already saved in this tab session
  if (currentPin) tryUnlock(currentPin);
})();
