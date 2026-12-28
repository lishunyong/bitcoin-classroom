# 《智能物流信息技术》— ₿ 比特币区块链沉浸式互动式教学（局域网离线课堂版）

> 重庆交通大学 · 经济与管理学院 | 纯教学底层原理模拟沙盘（无真实货币价值）

本安装包为 **100% 离线、零外部 CDN、零 npm 依赖** 的 Node.js 局域网课堂版，内置：
- 3 个自主运行的 AI 伴随节点（`AI节点·小聪`、`AI节点·中本聪二号`、`AI节点·哈希君`）
- 零依赖客户端密码学（`CSPRNG` → `secp256k1` 压缩公钥 → `SHA-256` → `RIPEMD-160` → `Base58Check` + `k=1` 创世向量 + `ECDSA`）
- 实时 SSE 同步 + 轻量 SVG Gossip 泛洪拓扑动画（`inv → getdata`）
- 交互式可横向滚动 Merkle 树 + 点击叶子高亮 **SPV 轻节点路径证明**
- 3 大独立攻防实验室：`尝试双花`、`尝试篡改金额 (+5.00)`、`伪造超发 100 币`
- 教师大屏 `/instructor`：**零依赖局域网二维码**、实时挖矿排行、减半/难度 SVG 图表、调控面板、CSV/JSON 竞赛支撑证据导出（适配交大教〔2026〕68 号）
- 自动持久化至 `./data/chain_state.json`，课中意外重启不丢链上数据

---

## 一、快速启动（1 分钟完成）

### 环境要求
- 教师电脑安装 **Node.js 18+**（离线 U 盘拷贝安装包安装即可，无需联网 `npm install`）。

### Windows 一键启动
1. 解压 `bitcoin-lan-classroom.zip` 到任意文件夹。
2. 双击 **`start_windows.bat`**。
3. 若弹出 Windows 防火墙提示，勾选网络类型并点击 **允许访问**。
4. 终端会自动打印本机所有局域网 IPv4 地址（例如 `http://192.168.1.25:3000`），并自动打开教师大屏 `/instructor`（默认 PIN 码：**`2026`**）。

### macOS / Linux 启动
```bash
chmod +x start_mac_linux.sh
./start_mac_linux.sh
```

### 可选 Docker 启动
```bash
docker compose up -d
```

---

## 二、修改教师 PIN 码或端口

- **Windows（PowerShell）**：
  ```powershell
  $env:PORT="3000"; $env:TEACHER_PIN="8899"; node server.js
  ```
- **Windows（CMD）**：
  ```cmd
  set PORT=3000 && set TEACHER_PIN=8899 && node server.js
  ```
- **macOS / Linux**：
  ```bash
  PORT=3000 TEACHER_PIN=8899 ./start_mac_linux.sh
  ```

---

## 三、Windows 防火墙放行 TCP 3000 端口（如学生手机打不开）

如果学生扫码后一直转圈/超时，请在教师电脑 **以管理员身份打开 PowerShell** 执行：
```powershell
New-NetFirewallRule -DisplayName "Bitcoin LAN Classroom 3000" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow
```

---

## 四、校园 Wi-Fi 有 AP 隔离（设备互访被拦截）怎么办？

部分校园网 Wi-Fi 开启了 **AP 隔离（客户端隔离）**，会导致学生手机无法访问教师电脑的局域网 IP。推荐两种最稳妥的备选方案：
1. **教师电脑开启“移动热点”**（Windows 设置 → 网络和 Internet → 移动热点，开启 2.4GHz/5GHz 热点），让 20 名学生手机直接连教师电脑热点，再刷新 `/instructor` 切换下拉框选择热点网段 IP（通常是 `192.168.137.1:3000`）投影二维码。
2. **随身携带便携路由器**：教室内建独立纯局域网 Wi-Fi，教师电脑插网线或连 Wi-Fi，稳定无延迟。

---

## 五、20 人课堂课前 3 分钟检查清单

- [ ] 启动 `start_windows.bat` / `start_mac_linux.sh`，确认终端打印出局域网 IPv4 地址
- [ ] 在 `/instructor` 输入 PIN `2026` 解锁大屏，确认左上角显示绿点「实时同步中」
- [ ] 用教师自己手机连同一 Wi-Fi，扫码验证能正常打开学生端、输入昵称自动领取 `10.00` 教学币
- [ ] 在教师大屏确认 `3 个 AI 伴随节点` 正在自动产生内存池交易
- [ ] 建议课前把挖矿难度保持在 **`17 bits`**（普通笔记本/手机约 0.2~1.5 秒出块，节奏极佳）
- [ ] 下课前点击大屏 **「导出 CSV（Excel 兼容）」** 或 **「导出 JSON 全量证据」**，保存作为教学案例实证材料

---

## 六、数据重置与备份

- 所有链上数据实时保存于 `./data/chain_state.json`。
- 如需新班级从头开始，可在 `/instructor` 点击 **「重置整条区块链」**（弹出页内确认框，安全防误触），或停止服务后删除 `data/chain_state.json` 重启。
