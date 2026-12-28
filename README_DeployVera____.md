# DeployVera 免费容器云部署说明

> **课程**：《智能物流信息技术》— ₿ 比特币区块链沉浸式互动式教学  
> **机构**：重庆交通大学 · 经济与管理学院  
> **免责声明**：纯教学底层原理模拟沙盘（无真实货币价值）

---

## 为什么无需改写为 PHP？

根据 **DeployVera 官方文档与套餐说明**：
- **Container Free 免费套餐**（`$0/月`，无需信用卡、长期免费、**永不休眠**）提供独立的 **Docker / Railpack 容器环境**：`0.5 vCPU`、`512 MB RAM`、`2 GB SSD`、**1 个常驻应用**、**HTTPS 自动证书**、**100 万次请求/月**。
- **原生支持 Node.js**、`Dockerfile` 与 **Server-Sent Events (SSE)** 长连接（无需降级为 PHP + 短轮询）。
- 本压缩包 **`bitcoin-deployvera.zip`** 已在原局域网版基础上完成以下云端适配：
  1. 新增 `GET /health` 容器健康检查接口；
  2. 新增 `DATA_DIR` 环境变量支持（默认 `/app/data`），方便挂载持久化卷；
  3. 教师大屏 `/instructor` 的 **零依赖二维码** 自动识别公网 HTTPS 域名（不会误显示容器内网 IP）；
  4. 增加 `SIGTERM` 优雅停机保存链上状态；
  5. 优化 `Dockerfile`（`node:22-slim` + `HEALTHCHECK`）及 `.dockerignore` / `.gitignore`。

---

## 部署步骤（约 3 分钟）

### 第 1 步：上传代码到 GitHub 或 GitLab 仓库
DeployVera 通过连接 **GitHub 或 GitLab 仓库** 构建并发布容器：
1. 解压 `bitcoin-deployvera.zip`。
2. 在 GitHub/GitLab 新建一个仓库（例如 `bitcoin-classroom`，Public 或 Private 均可）。
3. 将解压目录中的**全部文件**推送到仓库根目录（确保 `Dockerfile`、`server.js`、`package.json`、`public/` 在仓库顶层）：
   ```bash
   git init
   git add .
   git commit -m "Deploy Bitcoin classroom simulation to DeployVera"
   git branch -M main
   git remote add origin https://github.com/<你的用户名>/bitcoin-classroom.git
   git push -u origin main
   ```

### 第 2 步：在 DeployVera 控制台创建应用
1. 登录 `https://deployvera.com/clientarea` 并进入你的 **Container Free** 服务。
2. 新建应用（New Application）：
   - **Repository / Branch**：选择刚才推送的 `bitcoin-classroom` 仓库与 `main` 分支
   - **Build method（构建方式）**：选择 **`Dockerfile`**（推荐）；如果选自动检测（Nixpacks / Railpack），启动命令填 `node server.js`
   - **Port（端口）**：`3000`
   - **Access mode（访问模式）**：`Public`（公网 HTTPS）
3. 在 **Environment Variables（环境变量）** 中添加：
   - `PORT` = `3000`
   - `TEACHER_PIN` = `你自定义的教师 PIN 码`（若不设置，默认 **`2026`**）
   - `DATA_DIR` = `/app/data`
4. **（强烈建议）挂载持久化卷**：  
   由于容器可写层在重新部署时会被清空，请在面板中挂载一个持久化卷到 **`/app/data`**，即可确保课间重部署也不丢失 `chain_state.json` 链上账本与攻击拦截日志。
5. 点击 **Deploy** 开始构建并启动。

### 第 3 步：验证上线
- 访问系统分配的公网 HTTPS 域名：
  - 学生端：`https://<你的应用域名>/`
  - 教师大屏：`https://<你的应用域名>/instructor`（输入 `TEACHER_PIN` 解锁）
  - 健康检查：`https://<你的应用域名>/health`（应返回 `{"ok":true,...}`）
- 教师大屏上的二维码会自动使用你的公网 HTTPS 域名，20 名学生用手机微信/浏览器扫码即可同时接入同一条链！
