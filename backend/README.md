# 微生物资源智能挖掘双引擎平台 · 同步后端

零第三方依赖的轻量 Node.js 服务，为前端平台提供**服务端数据持久化、备份恢复、基线校验、报告归档**能力。前端仍可完全离线运行；后端只是可选的"数据落脚点"。

## 1. 启动

要求 Node.js ≥ 18。

```bash
cd backend
npm start
# 或
node server.js
```

默认监听 `http://127.0.0.1:8787`，浏览器打开该地址即可直接使用平台（后端同时托管 `../optimized.html`）。

可用环境变量：

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | `8787` | 监听端口 |
| `HOST` | `127.0.0.1` | 监听地址 |
| `AUTH_TOKEN` | （空 = 开放模式） | 访问令牌；设置后除健康检查外的所有 `/api/*` 接口要求认证 |

例：`PORT=9000 node server.js`

## 1.1 访问令牌认证（多人/内网场景）

默认不设 `AUTH_TOKEN` 时为**开放模式**，仅建议本机使用。当后端可能被多人或内网其他设备访问时，请开启令牌认证：

```bash
# Windows PowerShell
$env:AUTH_TOKEN = "你的强随机令牌"; node server.js
# Windows CMD
set AUTH_TOKEN=你的强随机令牌 && node server.js
# Linux / macOS
AUTH_TOKEN=你的强随机令牌 node server.js
```

开启后的行为：

- 除 `/api/health` 外的所有 `/api/*` 接口要求携带 `X-Auth-Token: <令牌>` 请求头，或 `Authorization: Bearer <令牌>`；缺失或不正确返回 **401** 与中文错误说明。
- 令牌比较使用**恒定时间比较**，防时序侧信道。
- 平台首页（静态页面）不拦截——认证只保护数据。
- 前端使用方式：在平台"服务器同步"面板的**访问令牌**输入框填入同样令牌即可（令牌保存在浏览器 localStorage，不进导出 JSON、不上传）。
- `/api/health` 返回 `authRequired` 字段，前端据此提示"后端已开启认证但本机未填令牌"。

注意：这是单令牌共享认证，适合小团队/实验室内部使用；它不提供用户级身份区分，也不是 HTTPS 的替代品。

## 2. 数据目录

```
backend/data/
├── server-db.json       # 服务端主数据（含 revision、payload、审计链）
├── backups/             # 数据备份（上传前/恢复前自动创建，最多保留 10 份）
├── reports/             # 上传的报告（md/html）
└── uploads/             # 预留目录
```

写入采用"临时文件 + 原子重命名"，避免中途崩溃损坏数据。主数据损坏时会自动隔离为 `server-db.corrupt-<时间戳>.json` 并重建空库，不静默丢数据。

## 3. API 参考

所有响应均为 JSON。错误响应形如 `{ "ok": false, "error": "..." }`。

**认证**：设置 `AUTH_TOKEN` 后，除 `/api/health` 外的所有 `/api/*` 接口都要求 `X-Auth-Token`（或 `Authorization: Bearer`）头，否则返回 401。详见 1.1 节。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 健康检查：版本、revision、是否有数据、备份/报告数 |
| GET | `/api/data` | 拉取全量数据：`{ revision, payload, payloadHash }` |
| PUT | `/api/data` | 上传全量数据，body 见下 |
| GET | `/api/backups` | 备份列表 |
| POST | `/api/backups` | 创建备份，可选 body `{ "label": "说明" }` |
| GET | `/api/backups/:id` | 下载某份备份 |
| DELETE | `/api/backups/:id` | 删除某份备份 |
| POST | `/api/backups/:id/restore` | 把某份备份恢复为当前数据 |
| POST | `/api/verify-baseline` | 校验 source.html / plan.docx 的 SHA-256 |
| GET | `/api/reports` | 报告列表 |
| POST | `/api/reports` | 上传报告，body `{ content, format: "md"\|"html" }` |
| GET | `/api/reports/:id` | 下载报告 |
| GET | `/api/audit` | 服务端审计轨迹（最近 200 条） |
| GET | `/` | 平台页面 |

### 3.1 上传数据 `PUT /api/data`

```json
{
  "baseRevision": 3,
  "payload": "{...前端全量 JSON 字符串...}"
}
```

- `baseRevision` 为可选乐观锁：若提供且不等于服务端当前 revision，返回 `409` 并给出 `currentRevision`，需先拉取最新数据再上传。
- `payload` 必须是合法 JSON 字符串，且含 `candidates` 数组（≤10000 条）。
- 上传前服务端会自动留一份"上传前自动备份"。

成功响应：

```json
{ "ok": true, "revision": 4, "hash": "...", "updatedAt": "..." }
```

### 3.2 基线校验 `POST /api/verify-baseline`

body：

```json
{ "kind": "source", "data": "<文件内容的 base64>" }
```

`kind` 为 `source` 或 `plan`。返回：

```json
{ "ok": true, "expected": "...", "actual": "...", "match": true, "size": 12345 }
```

基准值：

- source.html：`4fd3228f49d02d249240aa946c1343d5c37f9e7c110dec2fd49c5f47e616c026`
- plan.docx：`8ae52913079afbc6210370fda2979cd99ae1e7ad58265a4c4f33ae349e0e2c21`

## 4. 与前端配合

打开平台后，进入**总览 → 服务器同步**卡片：

1. 服务器地址保持默认 `http://127.0.0.1:8787`（若改了端口需同步修改）。
2. 点"测试连接"，显示 `revision` 和数据状态。
3. 需要归档时点"上传到服务器"；换设备/清缓存后点"从服务器下载"。
4. 后端未启动时，平台功能照常可用，只是同步面板会提示连接失败。

上传采用乐观锁，多人同时编辑时后提交者会收到冲突提示，避免静默覆盖。

## 5. 已知限制

- 无用户认证，仅限**本机或可信内网**使用；不要直接暴露到公网。
- 单请求体上限 32 MiB；备份最多 10 份，报告最多保留最近 50 份对应的数据。
- 审计哈希链用于发现意外改动，不是数字签名，不能防御有意的本地篡改。
- 前端平台的算法（B0/B1/B2/B3）仍在浏览器本地运行，后端只负责数据存取，不执行计算。
