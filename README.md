# 同屏 · same-screen

**零登录、单链接、即开即讲、讲完能复盘**的实时轻协作讲解空间：代码 / Markdown 协同、贴图圈画白板、激光笔、跟随视角、同步计时、服务端强制只读旁观与时间轴过程回放。

当前版本：**V2（`0.2.0`）** —— 已完成安全/无损压缩/生命周期加固与方向 A 破圈升级，并在本地 Worker + Microsoft Edge 多隔离上下文下跑通全链路，部署仅需你自己的 Cloudflare 账号。

![首页](docs/shots/v2-landing.png)

## 为什么做同屏（与成熟白板/文档的区别）

如果你需要画几百个节点的复杂架构图或长期沉淀团队知识库，直接用 Excalidraw、tldraw、Miro 或飞书。**同屏不与重型套件硬碰硬**，只切一个高频轻场景——**「临时把一件事讲清楚」**（技术面试、远程讲题/408/数学、报错截图会诊、UI/架构评审）：

1. **3 秒开讲，用完即走**：零登录、无空间权限配置，发一个 6 位房码或二维码即进房；闲置 24 小时自动压实回放碎片，闲置 7 天自动整房回收。
2. **讲解闭环一体化**：代码 / Markdown 实时预览 + 粘贴/拖入截图直接圈画 + 激光笔渐隐尾迹 + 点击头像一键跟随视角 + 同步倒计时 + 协议层防篡改只读旁观链接（`?view=1`）。
3. **原生时间轴过程回放**：不只是保存“最终静态结果”，而是基于同一份 Yjs CRDT 事件流按 `1x / 2x / 4x` 复盘整个推导与圈画过程，并附带 64 格活跃密度热力条。

## 界面实景（Edge 实测截图）

| 宽屏文档 + Markdown 实时预览分屏 | 拖入截图批注 + 激光笔 + 同步计时 |
| --- | --- |
| ![文档分屏](docs/shots/v2-doc-split.png) | ![画板批注](docs/shots/v2-board-annotate.png) |

| 过程回放 + 64 格活跃密度热力条 | 移动端（390px）画板 |
| --- | --- |
| ![过程回放](docs/shots/v2-replay-heatmap.png) | ![手机画板](docs/shots/day6-room-mobile-board.png) |

## 核心能力

| 模块 | 实现与特点 |
| --- | --- |
| **三模式建房** | 首页一键选 `代码 / 文档 / 白板`；支持粘贴完整房间链接自动提码，粘贴 `?view=1` 只读链接自动切换为「旁观」入口 |
| **代码与 Markdown 协同** | CodeMirror 6 + `Y.Text`（禁用 `basicSetup` 防抢撤销），新建房间默认空白；支持「导入代码」与拖放本地代码文件自动识别语言（单事务可撤）；支持 `Java / Python / JavaScript / Markdown / 纯文本` 全员同步切换；零依赖安全 React `MarkdownPreview`（无 `dangerouslySetInnerHTML`）+ 宽屏分屏右侧切换预览/画板 |
| **代码区融合画笔批注** | 在代码/文档界面点击「画笔批注」，可直接在代码上方使用画笔、箭头、框选、激光笔与橡皮；笔迹存在独立 `Y.Map('codeShapes')` 并随代码滚动锚定行位置，批注时滚轮穿透滚动代码，支持独立撤销、一键显隐与回放同步复现 |
| **共享笔记** | 左侧可折叠笔记栏（移动端独立「笔记」Tab，全局单实例），采用无补全 Markdown 模式，写中文不再乱弹 JS 补全 |
| **自研 Konva 批注画板** | 工具栏采用「图形 ▾」下拉菜单（8 种图形：矩形 / 圆角矩形 / 椭圆 / 菱形 / 三角形 / 直线 / 箭头 / 双向箭头，Shift 锁比例）与「颜色 ▾」下拉菜单（12 预设色 + 自定义取色器），并置顶「撤销 / 重做」按钮；支持 **`Ctrl+V` 粘贴、工具栏选图与桌面拖放图片**，导入后像 Office 一样自动进入选择态支持自由拖动、8 点缩放与切换 **直角 / 圆角 / 椭圆 / 菱形** 裁剪形状 |
| **激光笔 & 跟随视角** | 激光笔（`L` 键）纯走 Awareness + 独立顶层 `<canvas>` 60fps 渐隐，零存储、不污染撤销栈；点击顶部他人头像进入「跟随视角（Follow）」同步 Tab 与画板平移，手动操作自动退出 |
| **四区独立撤销** | 代码、代码批注、笔记、画板分别持有独立 `Y.UndoManager`（仅追踪本机 `LOCAL_ORIGIN`），各区撤销互不干扰且只撤自己的操作 |
| **房内改名 & 移动适配** | 点击自己头像通过 `IdentityPopover` 随时改昵称/颜色，仅刷 Awareness 不断开 WebSocket；移动端顶栏展示在线人数角标与成员浮层，全页 390px 零横向溢出 |
| **只读旁观（服务端防篡改）** | 分享弹层一键切换「协作链接 / 只读旁观（`?view=1`）」与二维码；服务端重写 `y-partyserver` 的 `isReadOnly(connection)` 在协议层丢弃只读写入，跨 DO 休眠生效 |
| **时间轴过程回放** | 顶栏直达 `/room/:code/replay`；`ReplayPlayer` 预解码并增量推进，兼容三模式、Markdown 预览、底图画板拖动与压实快照；时间轴上方展示 64 格活跃密度热力条，支持一键「分享回放」与 `Space / ← / →` 快捷键 |
| **导入导出** | 任意 Tab 均可离屏导出**深色网格底 + 全图元包围盒 2x 清晰 PNG**；同时支持 Markdown / 源文件 / 纯文本 / JSON 导出，并支持**导入 JSON 一键恢复历史房间**（单事务可撤） |
| **高可用与存储治理** | 入口拦截非法房码（HTTP 400）；单房 20 连接上限（满员明确提示与重试）；单消息 512 KiB 上限；开启 DO WebSocket Hibernation；主文档与日志原生 `CompressionStream('gzip')` 无损压缩 + 64 KiB 分块落盘（实测典型文档压缩率超 90%），末人离线强刷、24h 压实、7d 自动回收 |

## 技术栈

| 层 | 选择 |
| --- | --- |
| 前端 | React 19 · TypeScript（strict，零 `any`）· Vite 8 · Tailwind v4（CSS-first） |
| 路由与 UI 态 | React Router 8 · Zustand（仅放本地工具/颜色/线宽，共享状态不入 Zustand） |
| 编辑与画板 | CodeMirror 6 + `y-codemirror.next` · Konva + `react-konva` · 独立顶层 `<canvas>`（激光笔） |
| 协同协议 | Yjs（`code` / `notes` / `shapes` / `meta`）+ `y-protocols/awareness`（50ms 节流） |
| 边缘服务端 | Cloudflare Workers + Durable Object（`partyserver` + `y-partyserver`），启用 Hibernation |
| 部署形态 | 单个 Worker 同时提供静态资源与 WebSocket（同域免 CORS，零外置数据库） |

> PartyKit 托管平台已于 2026-10-23 关停，本项目采用其继任者 **PartyServer**，部署走 `wrangler`。

## 本地启动

```bash
npm install --legacy-peer-deps   # 前端 + Worker 一次装完
npm run dev                      # 前端 http://localhost:5173（自动代理 /parties 到 8787）
npm run worker                   # 另开终端：实时服务 http://127.0.0.1:8787
```

常用脚本：

```bash
npm run typecheck   # 三个 tsconfig 全检（src / vite 配置 / worker）
npm run build       # typecheck + vite build → dist/
npm run smoke       # 房间协议冒烟（默认连 smk234：双向同步 / 后进拉历史 / 断线重连）
npm run deploy      # 构建并部署至 Cloudflare Workers（前端与实时服务一体发布）
```

`npm run smoke` 需先启动 `npm run worker`，默认连接 `ws://127.0.0.1:8787/parties/main/smk234`（需为合法 6 位房间码），可用 `ROOM_WS=` 覆盖地址。

### 环境说明

- **包管理使用 npm**：本机 pnpm 12 在下载 `workerd` / `rolldown` 原生二进制时会触发 tokio 栈溢出，故统一使用 npm。
- **`scripts/exec-shim.cjs`**：仅用于受限沙箱环境（如 AI Agent 会话）绕过 Windows 下 Vite 探测网络盘的 `spawn EPERM`；普通终端无需配置。同理，沙箱内运行 `wrangler dev` 如遇临时目录权限报错，可将 `TEMP`/`TMP` 与 `--persist-to` 指向工作区内 `.tmp`（普通终端不需要）。

## 部署

```bash
npx wrangler login     # 浏览器授权一次
npm run deploy         # 产出 https://same-screen.<你的子域>.workers.dev
```

`wrangler.jsonc` 已配齐 Worker 入口、`Main` Durable Object 绑定（SQLite 迁移）与 `dist/` SPA 静态资源回落。国内访问建议在 Cloudflare 控制台为 Worker 绑定自定义域名。

## 目录结构

```text
src/
  app/          router（路由级 lazy 拆包、/r/:id 保参跳转）、全局样式
  pages/        Landing（三模式建房/只读链识别）、Room、Replay（热力时间轴/回放分享）
  features/
    room/       mode · useRoomSession（三撤销栈/满员识别）· RoomHeader / RoomFooter / NotesPanel / SharePopover / IdentityPopover / StatusDot
    editor/     CodeEditor · importCode（本地代码导入）· extensions（按需语言块 + 零依赖 Markdown 高亮）· MarkdownPreview · theme · useSeedStarter
    canvas/     Whiteboard（8图形/选择缩放/图片裁剪/激光笔/双指平移）· CodeInkOverlay（代码区画笔批注）· ShapeNode · CanvasToolbar · imagePaste · exportPng · store · types
    presence/   usePresence（在线成员与只读标记，浅比较防高频重渲染）
    timer/      useTimer · TimerControl
    replay/     api · frameAt（ReplayPlayer + 活跃度分桶）· ReplayCode · ReplayCanvas
    export/     ExportMenu · formats · importJson · save
  lib/          id · identity · roomCode · env · ydoc（三独立 UndoManager）· provider · useMediaQuery
  components/   Button · ErrorBoundary
worker/
  index.ts      入口：前置校验 6 位合法房间码，/parties 交给 PartyServer，其余走 ASSETS
  Room.ts       Durable Object：Hibernation、20 连接/512 KiB 防护、gzip 分块落盘、?view=1 只读拦截、24h 压实 / 7d 清理、/replay 与 /stats
  codec.ts      Web 原生 CompressionStream('gzip') 无损编解码工具
docs/
  LOG.md        完整开发日志（做了什么 / 已验证 / 未验证）
  REFERENCE.md  同类项目调研与架构取舍
  shots/        实测截图
scripts/
  smoke-room.mjs / room-peek.mjs / add-shape.mjs / seed-shapes.mjs / exec-shim.cjs
```

## 架构概览

```text
浏览器 A ─┐                    ┌─ Y.Doc（服务端权威副本，gzip + 64 KiB 分块落盘）
          ├─ WebSocket ─ Room ─┤   code / notes / shapes(含压缩底图) / meta(一 key 一值)
浏览器 B ─┘  (Durable Object)  ├─ Awareness（50ms 节流）：光标 / 激光笔 / 跟随视角
旁观者 C ── (?view=1 只读) ────┼─ 增量回放日志 + 关键帧（落盘即清内存，24h 压实 / 7d 回收）
                               └─ 静态资源：dist/ 由同一个 Worker 同域提供
```

## 已知边界

1. 不做在线代码运行与音视频通话（保持轻量化，语音配合会议软件使用）。
2. 不做账号登录与云端房间目录（靠单链接与 JSON 导入导出流转；闲置 7 天自动回收）。
3. 画板定位为讲解批注而非全能矢量设计工具，支持基础图元与图片自由拖动、缩放及 4 种裁剪形状，底图最多 3 张（单图 ≤ 72 KB）。
4. 回放日志保留最近 4000 条 update 与 20 个关键帧；闲置 24 小时压实为最终快照，闲置 7 天整房清理。

## 简历参考要点

> **同屏 same-screen** — 零登录、可回放的实时轻协作讲解空间（React 19 + TypeScript + Yjs + Konva + Cloudflare Workers/DO）
>
> - **状态分层与多人协同**：基于 Yjs CRDT 同步代码/Markdown、笔记、图元与压缩底图；光标、60fps 渐隐激光笔与「跟随视角」走 50ms 节流 Awareness 不入文档；代码/笔记/画板拆分为 3 组独立 `Y.UndoManager`（仅追踪本机 origin）并移除 CodeMirror 内置 `history()`，实现跨区隔离且只撤自己的操作。
> - **边缘服务端治理与安全**：单 Cloudflare Worker 同时托管静态资源与 Durable Object 房间，开启 WebSocket Hibernation；实现入口房码校验、单房 20 连接与 512 KiB 消息防护、基于 `y-partyserver` `isReadOnly` 的 `?view=1` 协议层只读旁观；用 Web 原生 `CompressionStream('gzip')` 对主文档与回放日志无损压缩并按 64 KiB 分块落盘（压缩率 >90%），落盘即清内存并设 24h 压实 / 7d 回收闹钟。
> - **增量过程回放与前端性能**：复现同一份 Yjs 事件流实现 `1x/2x/4x` 增量回放与 64 格活跃密度热力条；通过路由/画板 `React.lazy` 与 CodeMirror 语言包按需动态加载，首屏 JS 从 1.34 MB 压至 326 kB（无 >500 kB chunk）；离屏包围盒渲染导出深色 2x PNG，并支持 JSON 导出与单事务导入续传。

设计文档：[SPEC.md](./SPEC.md) · [ARCHITECTURE.md](./ARCHITECTURE.md) · [AGENTS.md](./AGENTS.md) · [开发日志](./docs/LOG.md)
