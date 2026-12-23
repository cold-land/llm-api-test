# LLM API Test · v0.3.8 · Cloudflare Workers 版

OpenAI 兼容协议的 API 调用/测试工具：深色单页静态前端 + 纯 JS Worker 后端，部署在 Cloudflare Workers Static Assets 上。支持流式/非流式对话、多模态图片输入、代码语法高亮、音视频与 PDF 输出预览、耗时与 tokens 统计、指标中英对照与 CSV 复制/导出、多服务商目录检索、上游实时模型列表核验。

## 目录结构

```
llm-api-test/
├── web/                        # 静态前端（assets.directory 指向这里）
│   ├── index.html              # 页面骨架与挂载点
│   ├── style.css               # 深色主题与 Markdown 排版
│   ├── app.js                  # 前端交互逻辑
│   ├── vendor/                 # 本地第三方库与字体（离线可用，不走 CDN）
│   └── data/
│       └── catalog.snapshot.json  # 内置目录快照（无 KV 时读取，随仓库不定期更新）
├── worker/                     # 后端纯 JS（ES Module）
│   ├── index.js                # 入口：分发 /api/*，其余交 env.ASSETS 兜底
│   ├── catalog.js              # 目录过滤、置顶名单、回环端点剔除、KV/快照读取/刷新
│   ├── providers.js            # /api/providers、/api/providers/refresh
│   ├── chat.js                 # /api/chat 对话代理（流式透传 / 非流式归一，透传 max_tokens）
│   └── models.js               # /api/models 上游实时模型列表转发
├── wrangler.toml               # Workers 配置（入口、静态目录、可选 KV 绑定）
├── CHANGELOG.md                # 版本变更记录
├── LICENSE                     # MIT 协议
├── README.md
└── .gitignore
```

## 后端接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/providers` | 返回当前目录快照与状态（state/count/updatedAt/message/providers） |
| POST | `/api/providers/refresh` | 手动在线拉取 models.dev 目录；成功回传在线目录与时间戳，有 KV 时写回缓存，失败保留旧快照 |
| POST | `/api/chat` | 转发 `{base}/chat/completions`，流式透传，非流式归一成 SSE 帧 |
| POST | `/api/models` | 转发 `{base}/models`，上游状态码与返回体原样透传 |

前端所有接口走相对路径 `/api/...`，与后端同域，无跨域问题。

## 目录缓存机制

- **数据源**：`https://models.dev/api.json`，过滤出 OpenAI 兼容的官方直连与正经聚合（如 OpenRouter），剔除套餐端点与个人中转/网关噪声；本地回环端点（`127.0.0.1`、`localhost`、`0.0.0.0`、`::1` 等）一并剔除——云端 Worker 访问不到用户本机 loopback，这类端点对云端部署无效。
- **服务端存储顺序**：优先读可选 KV 绑定 `CATALOG_CACHE`；KV 未绑定、未命中或损坏时回退内置快照 `web/data/catalog.snapshot.json`。
- **浏览器本地缓存**：前端把拿到的目录存入 localStorage（7 天 TTL）；目录接口不可用时回退本地缓存，「刷新」成功后写回本地。该缓存只在当前浏览器生效，不跨设备共享。
- **有 KV**：页面「刷新」在线拉取成功后写回 KV，跨访问者共享持久化缓存；拉取失败沿用旧快照，目录仍可用。
- **无 KV（默认可跑）**：服务端只读仓库内置快照；在线结果会留在当前浏览器本地，换浏览器或清缓存后读回仓库快照。目录快照更新靠维护者不定期重新拉取、更新仓库快照并 push，其他人 pull（或重新部署）即拿到新快照。
- 快照保留 7 天 TTL 提示，不做后台自动刷新（Workers 无驻留进程）。

## 部署到 Cloudflare

项目零构建：前端是静态文件，后端是纯 JS ES Module，不需要打包步骤。**KV 是可选项**，不绑定也能直接部署运行。

### 最简部署（不建 KV）

1. 把仓库推到 GitHub。
2. Cloudflare 新建 Workers 项目，连接该仓库分支；构建命令留空，输出目录即仓库根。Cloudflare 按 `wrangler.toml` 自动部署，后续 push 触发自动更新。
3. （可选）绑定自定义域名：Workers → Routes/Custom domains。

### 可选：接入 KV 持久化目录缓存

1. 在 Cloudflare 创建 KV 命名空间（控制台 Workers & Pages → KV，或 Wrangler）：
   ```bash
   npx wrangler kv namespace create CATALOG_CACHE
   ```
2. 取消 `wrangler.toml` 中 `[[kv_namespaces]]` 三行注释，把返回的 namespace id 填进 `id`。
3. 重新部署。

### 用 Wrangler 命令行部署（可选）

```bash
npm install -D wrangler
npx wrangler deploy
```

## 本地开发（可选）

后端代码按 Workers 标准 Web API 编写，未使用 Node 专属模块。如需本地联调，可在项目目录安装 Wrangler 后运行：

```bash
npm install -D wrangler
npx wrangler dev
```

KV 在本地由 Wrangler 模拟，无需连接真实 Cloudflare。

## 功能说明

- **通用兼容**：Base URL 自由填写，鉴权统一 `Authorization: Bearer <key>`，请求 `/chat/completions`。
- **模型 A/B 合并**：目录 A（models.dev，带元数据）与实时 B（上游 `/models`）合并——两边都列出的正常挂徽章；目录有、实时未列出的置灰仍可选；实时有、目录未收录的正常显示无徽章。
- **指标统计**：每条回复显示状态、总时长、输出 tokens；详情展开中英对照表（timestamp、model、status、error、total_time、ttfb、first_token、reasoning_time、prompt_tokens、completion_tokens、total_tokens、reasoning_tokens、cached_tokens、throughput、context_messages、request_id）；支持单条复制 CSV 与整会话导出（UTF-8 带 BOM，纯指标不带对话内容）。
- **流式 / 非流式**：流式按 200ms 节流实时渲染；关闭后后端把整条非流式响应归一成一条 delta 帧回推，复用同一解析与指标链路。
- **图片输入**：点选、粘贴、拖拽转 base64，按 OpenAI 兼容 `image_url` 组装（需视觉模型支持）。
- **Markdown 与公式**：Markdown 渲染 + highlight.js 代码高亮 + KaTeX 公式；解析前抽离公式与代码块占位，输出经 DOMPurify 消毒。库与字体全部本地 `vendor/`，离线可用。
- **音视频 / PDF 输出预览**：按 OpenAI 兼容媒体字段识别（audio/video/file 及 `_url` 形式，含 URL 与 base64）；音频 `<audio>`、视频 `<video>`、PDF 折叠预览并附新窗口打开链接。非流式整条 message 原样透传，保留媒体字段。
- **思考模式**：默认关闭，手动勾选时随请求发送；强制思考模型置灰并保持开启。
- **Ping 探活**：模型旁「Ping」用一句最小请求（固定英文提示、max_tokens 16、关闭思考、不带上下文、不写历史）探测当前模型是否可用，8 秒超时；200 且有返回即判可用，结果显示在按钮旁，失败显示上游错误。
- **批量 Ping**：并排的批量按钮串行探测当前服务商的在线对话模型（非对话模型跳过），浮层面板逐个点亮、按延迟排序，点选回填；可中途停止，结果不进调试记录。
- **调试报文面板**：右侧可拖拽面板，左栏底部「调试面板」常驻开合；记录每条对话与 Ping 的请求整包与原始响应。响应默认聚合展示正文、思考内容与 tokens 用量，原始 SSE 帧折叠备查，可切换聚合 / 原始；消息按条折叠、行数自适应截断，支持翻条与复制；报文中 API Key 脱敏（仅露后四位）。记录只存会话内存，刷新即清空。
- **空 Key 预检**：拉取模型列表、发送对话、Ping 探活在前端先校验 Key 非空，空 Key 不发请求；后端仍保留 400 兜底。
- **并发**：后端不做串行限制，允许并发请求；每条对话各算一次 Worker 调用。

## 安全提醒

- 公网部署后，访问者填写的 Key 会经过本 Worker 转发：后端**不落日志、不存库、不缓存**，请保持该实现不被改动。
- 通用转发存在被当作开放代理的风险，建议页面加访问口令，或限制可填的 Base URL 白名单。
- 全站务必走 HTTPS；不要把任何密钥写入仓库或 `wrangler.toml`。

## 暂未包含（预留扩展）

- 音频 / 视频上传输入（当前仅图片输入；纯音视频专用模型发送前拦截）
- 上传 PDF 附件与其内容预览（当前仅预览回复中的 PDF 直链）
- 图像生成接口（`/images/generations`）与出图结果展示
- 多会话历史与服务端保存
- 请求失败自动重试退避（429 等限流场景留待后续研究）

## 许可证

本项目基于 [MIT 协议](LICENSE) 开源，可自由使用、修改与再分发，只需保留版权与许可声明。
