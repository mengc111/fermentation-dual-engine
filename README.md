# 微生物资源智能挖掘双引擎平台

面向发酵工艺智能开发的微生物资源挖掘平台（v4.0 双模式）。前端为单文件离线应用，后端为可选的轻量同步服务。

## 在线访问

- GitHub Pages：https://mengc111.github.io/fermentation-dual-engine/
- 备用入口（HTML Preview）：https://htmlpreview.github.io/?https://github.com/mengc111/fermentation-dual-engine/blob/main/index.html

注：在线托管仅提供前端页面，数据保存在浏览器本地；同步后端需自行按下方说明启动。

## 目录结构

```
.
├── index.html                     # GitHub Pages 入口（与 optimized.html 内容一致）
├── optimized.html                 # 平台主页面（可直接浏览器离线打开）
├── share/index.html               # 平台分享版页面
├── backend/                       # 轻量 Node.js 同步后端（零第三方依赖）
│   ├── server.js                  # 服务入口（默认 127.0.0.1:8787）
│   ├── start-lan.js               # 局域网启动脚本
│   └── README.md                  # 后端 API 与使用说明
└── source.html                    # 基线源文件（用于后端基线校验）
```

## 快速开始

### 方式一：直接打开页面（离线可用）

用浏览器打开 `optimized.html` 即可使用平台全部本地功能，无需安装任何依赖。

页面默认浅色主题。顶部按「首页 / 开始准备 / 候选与知识 / 智能分析 / 决策与报告」分组，鼠标移到分组会展开二级入口；手机上用底部导航和「更多」抽屉切换页面。第一次使用可在首页点「一键体验完整流程」用示例数据跑完五步，或点「先看看怎么用」查看 1 分钟指南与名词解释。专业代号（B0/A/B1/B2/B3）作为小标签保留，方便对照文档。

### 方式二：启动同步后端

要求 Node.js ≥ 18：

```bash
cd backend
npm start
```

启动后访问 `http://127.0.0.1:8787`，后端会同时托管平台页面，并提供数据持久化、备份恢复、基线校验、报告归档等 API。

- 局域网多人访问：`npm run lan`
- 开启访问令牌（推荐内网/多人场景）：启动前设置环境变量 `AUTH_TOKEN=<强随机令牌>`

详细接口与说明见 [backend/README.md](backend/README.md)。

## 说明

- 前端算法（B0/B1/B2/B3）全部在浏览器本地运行；
- 后端仅负责数据存取，默认监听本机；如需公网部署请自行增加 HTTPS 与更完善的认证；
- `backend/data/` 下的运行时数据（主库、备份、报告、上传）不纳入版本控制。
