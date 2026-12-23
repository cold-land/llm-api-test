// 官方归类强制思考的模型：思考不可关闭（兜底，目录 reasoning 优先）
const FORCED_THINKING = new Set([
  "glm-5.4", "glm-5.3", "glm-5.3-flash", "glm-5.3-flashx",
  "glm-4.7", "glm-4.7-flash", "glm-4.7-flashx", "glm-4.5v",
]);

const MOD_LABEL = { text: "文", image: "图", audio: "音", video: "视", pdf: "PDF" };

// 指标口径：zh 用于界面对照表，en 用于 CSV 表头与复制
const METRIC_FIELDS = [
  { key: "timestamp", zh: "时间", en: "timestamp" },
  { key: "model", zh: "模型", en: "model" },
  { key: "status", zh: "状态", en: "status" },
  { key: "error", zh: "错误", en: "error" },
  { key: "total_time", zh: "总时长", en: "total_time" },
  { key: "ttfb", zh: "首包", en: "ttfb" },
  { key: "first_token", zh: "首字", en: "first_token" },
  { key: "reasoning_time", zh: "思考耗时", en: "reasoning_time" },
  { key: "prompt_tokens", zh: "输入", en: "prompt_tokens" },
  { key: "completion_tokens", zh: "输出", en: "completion_tokens" },
  { key: "total_tokens", zh: "合计", en: "total_tokens" },
  { key: "reasoning_tokens", zh: "思考", en: "reasoning_tokens" },
  { key: "cached_tokens", zh: "缓存", en: "cached_tokens" },
  { key: "throughput", zh: "吞吐", en: "throughput" },
  { key: "context_messages", zh: "上下文", en: "context_messages" },
  { key: "request_id", zh: "请求 ID", en: "request_id" },
];

function csvEsc(v) {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function metricsCsvRow(metrics) {
  return METRIC_FIELDS.map((f) => csvEsc(metrics?.[f.key] ?? "-")).join(",");
}

function modelBadgesHtml(m) {
  if (!m) return "";
  const tags = (m.modalities || []).map((x) => `<span class="tag-mod" title="${x}">${MOD_LABEL[x] || x}</span>`).join("");
  const reason = m.reasoning ? `<span class="tag-mod tag-reason" title="支持思考">✦</span>` : "";
  return tags + reason;
}

const $ = (id) => document.getElementById(id);
const chatEl = $("chat");

// 统一轻提示状态行：只保留最后一条；kind ∈ ok / warn / err / info；空文案则隐藏
function setStatus(kind, text) {
  const el = $("statusLine");
  if (!el) return;
  if (!text) { el.hidden = true; el.textContent = ""; el.className = "status-line"; return; }
  el.hidden = false;
  el.className = "status-line" + (kind ? " " + kind : "");
  el.textContent = text;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

const AUDIO_EXT = /\.(mp3|wav|ogg|oga|m4a|flac|opus|aac)(\?|#|$)/i;
const VIDEO_EXT = /\.(mp4|webm|mov|mkv|ogv|m4v)(\?|#|$)/i;
const PDF_EXT = /\.pdf(\?|#|$)/i;

function kindFromUrl(url) {
  if (AUDIO_EXT.test(url)) return "audio";
  if (VIDEO_EXT.test(url)) return "video";
  if (PDF_EXT.test(url)) return "pdf";
  return null;
}

// 从 delta/message 对象归一化结构化媒体字段（OpenAI 兼容：audio/video/file 及其 _url 形式）
function collectMediaFromDelta(delta, out) {
  if (!delta || typeof delta !== "object") return;
  const push = (kind, src) => { if (src && !out.some((x) => x.src === src)) out.push({ kind, src }); };
  const handle = (field, kind) => {
    const v = delta[field];
    if (typeof v === "string") push(kind, v);
    else if (v && typeof v === "object") {
      if (v.url) push(kind, v.url);
      else if (v.data) {
        const fmt = v.format || v.encoding || (kind === "audio" ? "wav" : "mp4");
        push(kind, `data:${kind}/${fmt};base64,${v.data}`);
      }
    }
  };
  handle("audio", "audio"); handle("audio_url", "audio");
  handle("video", "video"); handle("video_url", "video");
  const file = delta.file ?? delta.file_url;
  if (typeof file === "string") { const k = kindFromUrl(file); if (k) push(k, file); }
  else if (file && typeof file === "object" && file.url) { const k = kindFromUrl(file.url); if (k) push(k, file.url); }
}

// 从文本/Markdown 扫描媒体链接
function collectMediaFromText(text, out) {
  if (!text) return;
  const re = /https?:\/\/[^\s)>\]"'`]+/g;
  let m;
  while ((m = re.exec(text))) {
    const url = m[0].replace(/[.,，。；;]+$/, "");
    const kind = kindFromUrl(url);
    if (kind && !out.some((x) => x.src === url)) out.push({ kind, src: url });
  }
}

function renderMedia(container, media) {
  container.innerHTML = "";
  (media || []).forEach((item) => {
    if (item.kind === "audio") {
      const a = document.createElement("audio");
      a.controls = true; a.src = item.src; container.appendChild(a);
    } else if (item.kind === "video") {
      const v = document.createElement("video");
      v.controls = true; v.src = item.src; container.appendChild(v);
    } else if (item.kind === "pdf") {
      const wrap = document.createElement("div");
      wrap.className = "media-pdf";
      const btn = document.createElement("button");
      btn.type = "button"; btn.textContent = "预览 PDF";
      const frame = document.createElement("iframe");
      frame.hidden = true; frame.src = item.src; frame.title = "PDF 预览";
      const link = document.createElement("a");
      link.href = item.src; link.target = "_blank"; link.rel = "noopener noreferrer"; link.textContent = "在新窗口打开 PDF";
      btn.addEventListener("click", () => {
        frame.hidden = !frame.hidden;
        btn.textContent = frame.hidden ? "预览 PDF" : "收起预览";
      });
      wrap.appendChild(btn); wrap.appendChild(link); wrap.appendChild(frame);
      container.appendChild(wrap);
    }
  });
}

// 抽离公式与代码块占位：代码内的 $ 不参与公式识别，公式源码先暂存，marked 只处理剩余文本
function extractMath(text) {
  const blocks = [];
  const codeStore = [];
  text = text.replace(/```[\s\S]*?```/g, (m) => { codeStore.push(m); return `@@CODE${codeStore.length - 1}@@`; });
  text = text.replace(/`[^`\n]*`/g, (m) => { codeStore.push(m); return `@@CODE${codeStore.length - 1}@@`; });
  const grab = (re, display) => {
    text = text.replace(re, (m, src) => {
      blocks.push({ src: src.trim(), display });
      return `@@MATH${blocks.length - 1}@@`;
    });
  };
  grab(/\$\$([\s\S]+?)\$\$/g, true);
  grab(/\\\[([\s\S]+?)\\\]/g, true);
  grab(/(?<!\$)\$([^\$\n]+?)\$(?!\$)/g, false);
  grab(/\\\(([^\\\n]+?)\\\)/g, false);
  text = text.replace(/@@CODE(\d+)@@/g, (m, i) => codeStore[+i]);
  return { text, blocks };
}

function renderMathBlock(src, display) {
  if (typeof katex === "undefined") return `<code>${escapeHtml(src)}</code>`;
  try {
    return katex.renderToString(src, { displayMode: display, throwOnError: false, output: "html" });
  } catch {
    return `<code>${escapeHtml(src)}</code>`;
  }
}

// Markdown + 数学公式渲染；库缺失时回退纯文本
function renderMarkdownInto(el, text) {
  if (!text) { el.textContent = ""; return; }
  if (typeof marked === "undefined" || typeof DOMPurify === "undefined") {
    el.textContent = text;
    return;
  }
  const extracted = extractMath(text);
  let html = marked.parse(extracted.text, { gfm: true, breaks: true, async: false });
  html = DOMPurify.sanitize(html, { ADD_ATTR: ["target", "rel"] });
  extracted.blocks.forEach((b, i) => {
    html = html.split(`@@MATH${i}@@`).join(renderMathBlock(b.src, b.display));
  });
  el.innerHTML = html;
  el.querySelectorAll("a[href]").forEach((a) => {
    a.target = "_blank";
    a.rel = "noopener noreferrer";
  });
  if (typeof hljs !== "undefined") {
    el.querySelectorAll("pre code").forEach((block) => {
      try { hljs.highlightElement(block); } catch {}
    });
  }
}

const state = {
  messages: [],
  sending: false,
  controller: null,
  cooldownUntil: 0,
  cooldownTimer: null,
  pendingImages: [],
  totalTokens: 0,
  providers: [],
  catalog: { state: "loading", count: 0, updatedAt: "", message: "" },
  provider: null,        // 当前服务商对象
  keys: {},              // 按服务商 id 记忆的 Key
  advStore: {},          // 按服务商 id 记忆的高级请求配置（头/参数/原始 JSON）
  modelId: "",           // 选中模型 id（发送用）
  modelReasoning: false,
  modalMode: "provider", // provider | model
  liveModels: null,      // 上游实时模型 id 列表；null=未拉取/失败回退目录，[]=成功但为空
  liveNote: "",          // 实时拉取状态文案
  liveNoteKind: "info",  // 实时拉取状态类别 ok / warn / err / info
  debugRecords: [],      // 调试报文记录（会话内存，不写 localStorage，刷新即清空）
  debugPanel: { open: false, index: -1, width: 380, tab: "rec", view: "agg", reqView: "agg" }, // tab: rec | batch；view/reqView: agg | raw
  batch: { running: false, aborted: false, items: [], done: 0, total: 0, controller: null },
  asideWidth: 320,       // 左栏宽度（持久化到偏好）
};

// ===== 目录加载（浏览器 localStorage 缓存 + 后端快照）=====
const CATALOG_LS_KEY = "llm-api-test-catalog";
const CATALOG_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function readLocalCatalog() {
  try {
    const s = JSON.parse(localStorage.getItem(CATALOG_LS_KEY) || "null");
    if (s && Array.isArray(s.providers) && s.providers.length) return s;
  } catch {}
  return null;
}

function writeLocalCatalog(providers, updatedAt, source) {
  try {
    localStorage.setItem(CATALOG_LS_KEY, JSON.stringify({
      updatedAt: updatedAt || "",
      providers,
      source: source || "local",
      savedAt: Date.now(),
    }));
  } catch {}
}

function localCatalogFresh(s) {
  if (!s) return false;
  const saved = Number(s.savedAt) || 0;
  if (saved && Date.now() - saved > CATALOG_TTL_MS) return false;
  return true;
}

async function fetchCatalog() {
  let data = null;
  let errMsg = "";
  try {
    const resp = await fetch("/api/providers");
    if (resp.ok) data = await resp.json();
    else errMsg = `目录接口返回 HTTP ${resp.status}`;
  } catch (e) {
    errMsg = "无法连接服务：" + (e?.message || String(e));
  }

  if (data && Array.isArray(data.providers) && data.providers.length) {
    state.providers = data.providers;
    state.catalog = {
      state: data.state || "online",
      count: data.count ?? data.providers.length,
      updatedAt: data.updatedAt || "",
      message: data.message || "",
    };
    writeLocalCatalog(data.providers, data.updatedAt, data.state || "online");
  } else {
    const local = readLocalCatalog();
    if (localCatalogFresh(local)) {
      state.providers = local.providers;
      state.catalog = { state: "cached", count: local.providers.length, updatedAt: local.updatedAt || "", message: "本地缓存" };
    } else {
      state.providers = [];
      state.catalog = { state: "error", count: 0, updatedAt: "", message: errMsg || "目录暂不可用" };
    }
  }
  renderCatalogStatus();
  renderProviderDrop("");
}

// 轮询直到目录不再处于 loading
async function waitCatalog() {
  for (let i = 0; i < 25; i++) {
    await fetchCatalog();
    if (state.catalog.state !== "loading") return;
    await new Promise((r) => setTimeout(r, 600));
  }
}

function renderCatalogStatus() {
  const c = state.catalog;
  let kind, text;
  if (c.state === "loading") { kind = "info"; text = "正在更新服务商目录…"; }
  else if (c.state === "online") { kind = "ok"; text = `已加载 ${c.count} 家 · 更新于 ${c.updatedAt || "-"}`; }
  else if (c.state === "cached") { kind = "warn"; text = `本地缓存 · ${c.count} 家 · 更新于 ${c.updatedAt || "-"}`; }
  else { kind = "err"; text = c.message || "目录暂不可用"; }
  setStatus(kind, text);
}

// ===== 同款自定义下拉浮层 =====
function ddItem({ name, sub, badges, active, offline, onClick }) {
  const div = document.createElement("div");
  div.className = "dd-item" + (active ? " active" : "") + (offline ? " offline" : "");
  const main = document.createElement("div");
  main.className = "main";
  const n = document.createElement("div"); n.className = "name"; n.textContent = name;
  const s = document.createElement("div"); s.className = "sub"; s.textContent = sub || "";
  main.appendChild(n); main.appendChild(s);
  div.appendChild(main);
  if (badges) {
    const b = document.createElement("div"); b.className = "badges"; b.innerHTML = badges; div.appendChild(b);
  }
  div.addEventListener("click", () => { onClick(); closeDrops(); });
  return div;
}

function providerCandidates(kw) {
  const k = kw.trim().toLowerCase();
  const match = (p) => !k || p.name.toLowerCase().includes(k) || p.id.toLowerCase().includes(k);
  const featured = state.providers.filter((p) => p.featured && match(p));
  const others = state.providers.filter((p) => !p.featured && match(p));
  return [...featured, ...others];
}

function renderProviderDrop(q) {
  const box = $("providerDrop");
  box.innerHTML = "";
  const list = providerCandidates(q);
  list.forEach((p) => box.appendChild(ddItem({
    name: p.name, sub: `${p.id} · ${(p.models || []).length} 个模型`,
    active: state.provider?.id === p.id,
    onClick: () => selectProvider(p),
  })));
  box.appendChild(ddItem({
    name: "自定义（手动填写）", sub: "手填 Base URL 与模型",
    active: state.provider?.id === "custom",
    onClick: () => selectProvider({ id: "custom", name: "自定义（手动填写）", baseUrl: "", models: [] }),
  }));
  if (!list.length) {
    const e = document.createElement("div"); e.className = "dd-empty"; e.textContent = "无匹配服务商"; box.appendChild(e);
  }
}

function modelNote(m) {
  if (!m.available) return "实时未列出";
  if (!m.match) return "目录未收录";
  return "";
}

function renderModelDrop(q) {
  const box = $("modelDrop");
  box.innerHTML = "";
  const models = buildMergedModels();
  const k = q.trim().toLowerCase();
  const match = (m) => !k || m.id.toLowerCase().includes(k) || (m.name || "").toLowerCase().includes(k);
  const filtered = models.filter(match);
  filtered.forEach((m) => {
    const badges = modelBadgesHtml(m);
    const note = modelNote(m);
    box.appendChild(ddItem({
      name: m.name || m.id, sub: note ? `${m.id} · ${note}` : m.id, badges,
      active: state.modelId === m.id, offline: !m.available,
      onClick: () => selectModel(m),
    }));
  });
  if (!filtered.length) {
    const e = document.createElement("div"); e.className = "dd-empty"; e.textContent = "无匹配模型，可直接手动输入"; box.appendChild(e);
  }
}

function closeDrops() { $("providerDrop").hidden = true; $("modelDrop").hidden = true; }

function findProvider(id) {
  return state.providers.find((p) => p.id === id);
}

// ===== 服务商选择 =====
function openProviderModal() {
  state.modalMode = "provider";
  $("modalTitle").textContent = "选择服务商";
  $("modalSearch").value = "";
  renderProviderList("");
  $("mask").hidden = false;
  $("modalSearch").focus();
}

function renderProviderList(q) {
  const list = $("modalList");
  list.innerHTML = "";
  const kw = q.trim().toLowerCase();
  const match = (p) => !kw || p.name.toLowerCase().includes(kw) || p.id.toLowerCase().includes(kw);
  const featured = state.providers.filter((p) => p.featured && match(p));
  const others = state.providers.filter((p) => !p.featured && match(p));

  if (featured.length) {
    const t = document.createElement("div");
    t.className = "group-title"; t.textContent = "常用";
    list.appendChild(t);
    featured.forEach((p) => list.appendChild(providerItem(p)));
  }
  if (others.length) {
    const t = document.createElement("div");
    t.className = "group-title"; t.textContent = "全部";
    list.appendChild(t);
    others.forEach((p) => list.appendChild(providerItem(p)));
  }
  // 自定义
  const custom = providerItem({ id: "custom", name: "自定义（手动填写）", baseUrl: "", models: [], featured: false }, true);
  list.appendChild(custom);

  if (!featured.length && !others.length) {
    const e = document.createElement("div");
    e.className = "empty-list"; e.textContent = "无匹配服务商";
    list.appendChild(e);
  }
}

function providerItem(p, isCustom) {
  const div = document.createElement("div");
  div.className = "item" + (state.provider && state.provider.id === p.id ? " active" : "");
  div.innerHTML = `
    <div class="main">
      <div class="name"></div>
      <div class="sub"></div>
    </div>`;
  div.querySelector(".name").textContent = p.name;
  div.querySelector(".sub").textContent = isCustom ? "手填 Base URL 与模型" : `${p.id} · ${(p.models || []).length} 个模型`;
  div.addEventListener("click", () => { selectProvider(p); closeModal(); });
  return div;
}

// 切换前把当前服务商的 Key 存入其槽位（不勾选则不记）
function rememberCurrentKey() {
  const id = state.provider?.id;
  if (!id) return;
  const k = $("key").value.trim();
  if ($("rememberKey").checked && k) state.keys[id] = k;
  else delete state.keys[id];
}

function selectProvider(p) {
  rememberCurrentKey();
  rememberCurrentAdv();
  clearBatch();
  state.provider = p;
  $("providerInput").value = p.name;
  $("base").value = p.baseUrl || "";
  // 切换服务商，清空模型与实时列表
  state.modelId = "";
  $("model").value = "";
  state.liveModels = null;
  state.liveNote = "";
  clearPingNote();
  // 回填该服务商已记的 Key，没有则清空
  $("key").value = state.keys[p.id] || "";
  renderAdvForm(state.advStore[p.id]);
  renderModelDrop("");
  renderModelBadges();
  refreshThinkingUI();
  savePrefs();
}

// ===== 模型选择 =====
function openModelModal() {
  if (!state.provider || state.provider.id === "custom") {
    // 自定义服务商：模型直接手填，聚焦输入框
    $("model").focus();
    return;
  }
  state.modalMode = "model";
  $("modalTitle").textContent = `选择模型 · ${state.provider.name}`;
  $("modalSearch").value = "";
  renderModelList("");
  $("mask").hidden = false;
  $("modalSearch").focus();
}

function modelGroup(id) {
  const idx = id.indexOf("/");
  return idx > 0 ? id.slice(0, idx) : "";
}

function renderModelList(q) {
  const list = $("modalList");
  list.innerHTML = "";
  const models = buildMergedModels();
  const kw = q.trim().toLowerCase();
  const match = (m) => !kw || m.id.toLowerCase().includes(kw) || (m.name || "").toLowerCase().includes(kw);
  const filtered = models.filter(match);

  // 按前缀分组
  const groups = new Map();
  filtered.forEach((m) => {
    const g = modelGroup(m.id) || "模型";
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(m);
  });

  if (!filtered.length) {
    const e = document.createElement("div");
    e.className = "empty-list"; e.textContent = "无匹配模型，可直接手动输入";
    list.appendChild(e);
    return;
  }
  for (const [g, ms] of groups) {
    const t = document.createElement("div");
    t.className = "group-title"; t.textContent = g;
    list.appendChild(t);
    ms.forEach((m) => list.appendChild(modelItem(m)));
  }
}

function modelItem(m) {
  const div = document.createElement("div");
  div.className = "item" + (state.modelId === m.id ? " active" : "") + (!m.available ? " offline" : "");
  const note = modelNote(m);
  div.innerHTML = `
    <div class="main">
      <div class="name"></div>
      <div class="sub"></div>
    </div>
    <div class="badges">${modelBadgesHtml(m)}</div>`;
  div.querySelector(".name").textContent = m.name || m.id;
  div.querySelector(".sub").textContent = note ? `${m.id} · ${note}` : m.id;
  div.addEventListener("click", () => { selectModel(m); closeModal(); });
  return div;
}

function selectModel(m) {
  state.modelId = m.id;
  state.modelReasoning = !!m.reasoning;
  $("model").value = m.name || m.id;
  clearPingNote();
  renderModelBadges();
  refreshThinkingUI();
  savePrefs();
}

function closeModal() { $("mask").hidden = true; }

// ===== 思考状态 =====
function normModelId(s) {
  return String(s || "").trim().toLowerCase().replace(/\s+/g, "");
}

// 目录 A（models.dev，带元数据）与实时 B（上游 /models）合并：
// A∩B 正常挂元数据；A−B 置灰仍可选；B−A 正常但无元数据；B 未拉取(null)时全部按目录处理、不判灰。
function buildMergedModels() {
  const catalog = state.provider?.models || [];
  const live = Array.isArray(state.liveModels) ? state.liveModels : null;
  const liveSet = live ? new Set(live.map(normModelId)) : null;
  const out = [];
  const used = new Set();
  catalog.forEach((m) => {
    const nid = normModelId(m.id);
    used.add(nid);
    const available = liveSet ? liveSet.has(nid) : true;
    out.push({
      id: m.id, name: m.name || m.id,
      modalities: m.modalities, reasoning: m.reasoning,
      match: true, available,
    });
  });
  if (liveSet) {
    live.forEach((id) => {
      const nid = normModelId(id);
      if (used.has(nid)) return;
      out.push({ id, name: id, modalities: undefined, reasoning: false, match: false, available: true });
    });
  }
  out.sort((a, b) => (a.available === b.available ? a.id.localeCompare(b.id) : a.available ? -1 : 1));
  return out;
}

function currentModelObj() {
  return buildMergedModels().find((m) => m.id === state.modelId) || null;
}

function renderModelBadges() {
  const box = $("modelBadges");
  const html = modelBadgesHtml(currentModelObj());
  box.innerHTML = html;
  box.hidden = !html;
  renderModelNote();
}

function renderModelNote() {
  if (!state.liveNote) return; // 无实时备注不动状态行，避免清空上一条有效提示
  setStatus(state.liveNoteKind, state.liveNote);
}

async function fetchLiveModels() {
  const base = $("base").value.trim();
  if (!base) { setStatus("err", "缺 Base URL"); return; }
  const key = $("key").value.trim();
  if (!key) { setStatus("err", "缺 API Key"); return; }
  const btn = $("refreshModels");
  if (btn) btn.disabled = true;
  state.liveNoteKind = "info";
  state.liveNote = "正在拉取…";
  renderModelNote();
  try {
    const resp = await fetch("/api/models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, base }),
    });
    if (!resp.ok) {
      state.liveModels = null;
      state.liveNoteKind = "err";
      state.liveNote = `实时拉取失败（HTTP ${resp.status}），已用目录`;
    } else {
      const data = await resp.json();
      const list = Array.isArray(data?.data) ? data.data
        : Array.isArray(data?.models) ? data.models
        : Array.isArray(data) ? data : [];
      const ids = list.map((x) => (typeof x === "string" ? x : x?.id)).filter(Boolean).map(String);
      state.liveModels = ids;
      state.liveNoteKind = "ok";
      state.liveNote = `实时 ${ids.length} 个模型`;
    }
  } catch (e) {
    state.liveModels = null;
    state.liveNoteKind = "err";
    state.liveNote = "实时拉取失败（网络），已用目录";
  }
  if (btn) btn.disabled = false;
  renderModelNote();
  renderModelDrop("");
  renderModelBadges();
  if (!$("mask").hidden) renderModelList($("modalSearch").value);
}

// ===== Ping 探活：一句最小请求探测当前模型是否可用，不写历史、不带上下文 =====
const PING_TIMEOUT_MS = 8000;

function parsePingAnswer(raw) {
  for (const line of String(raw || "").split("\n")) {
    const t = line.trim();
    if (!t.startsWith("data:")) continue;
    const data = t.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    try {
      const chunk = JSON.parse(data);
      const delta = chunk.choices?.[0]?.delta || chunk.choices?.[0]?.message;
      if (delta?.content) return String(delta.content).trim();
    } catch {}
  }
  return "";
}

async function readPingAnswer(resp) {
  return parsePingAnswer(await resp.text());
}

function setPingNote(kind, text) {
  const k = kind === "err" ? "err" : kind === "ok" ? "ok" : "info";
  setStatus(k, text);
}

function clearPingNote() {
  // 状态行为全局单条提示，不在切换模型时主动清空，避免覆盖其它最新提示
}

// 探测单个模型：最小请求，返回 { ok, secs, detail, status, raw }；不写调试记录
async function probeOnce(modelId, key, base, externalSignal) {
  let ctrl = null;
  let signal = externalSignal;
  if (!signal) { ctrl = new AbortController(); signal = ctrl.signal; }
  const timer = setTimeout(() => ctrl?.abort(), PING_TIMEOUT_MS);
  const start = performance.now();
  const payload = {
    key, base, model: modelId,
    messages: [{ role: "user", content: "Reply with a single word: ok" }],
    stream: false,
    max_tokens: 16,
    thinking: { type: "disabled" },
  };
  try {
    const resp = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      body: JSON.stringify(payload),
    });
    const secs = ((performance.now() - start) / 1000).toFixed(2);
    const raw = await resp.text();
    if (!resp.ok) {
      const detail = friendlyErrorText(resp.status, raw) || `HTTP ${resp.status}`;
      const head = detail.includes("：") ? detail.split("：")[0] : detail;
      return { ok: false, secs, detail, head, status: String(resp.status), raw };
    }
    const answer = parsePingAnswer(raw);
    const detail = answer ? `${secs}s · ${answer.slice(0, 20)}` : `${secs}s`;
    return { ok: true, secs, detail, head: detail, status: "200", raw };
  } catch (e) {
    const aborted = e?.name === "AbortError";
    const reason = aborted ? `超时（${PING_TIMEOUT_MS / 1000}s）` : ("网络错误：" + (e?.message || String(e)));
    return { ok: false, secs: ((performance.now() - start) / 1000).toFixed(2), detail: reason, status: aborted ? "aborted" : "error", raw: "" };
  } finally {
    clearTimeout(timer);
  }
}

async function pingModel() {
  const base = $("base").value.trim();
  const key = $("key").value.trim();
  const model = (state.modelId || $("model").value).trim();
  if (!base) { setPingNote("err", "缺 Base URL"); return; }
  if (!key) { setPingNote("err", "缺 API Key"); return; }
  if (!model) { setPingNote("err", "缺模型编码"); return; }

  const btn = $("pingModel");
  btn.disabled = true;
  setPingNote("", "探测中…");

  const pingPayload = {
    key, base, model,
    messages: [{ role: "user", content: "Reply with a single word: ok" }],
    stream: false,
    max_tokens: 16,
    thinking: { type: "disabled" },
  };
  const recordPing = (status, raw) => {
    pushDebugRecord({
      kind: "ping",
      label: `Ping · ${model} · ${status}`,
      request: { method: "POST", url: "/api/chat", payload: pingPayload },
      response: { status, raw: raw || "", contentType: "" },
      linkedMsg: null,
    });
  };

  const r = await probeOnce(model, key, base);
  if (r.ok) {
    setPingNote("ok", `可用 · ${r.detail}`);
    recordPing("200", r.raw);
  } else {
    setPingNote("err", r.detail);
    recordPing(r.status, r.raw);
  }
  btn.disabled = false;
}

// ===== 批量 Ping：串行探测当前服务商在线对话模型；结果进右侧面板「批量 Ping」标签，不写调试记录 =====
function batchQueue() {
  return buildMergedModels().filter((m) => m.available && isChatModel(m));
}

function openBatchTab() {
  state.debugPanel.open = true;
  state.debugPanel.tab = "batch";
  renderDebugPanel();
}

function batchStartLabel() {
  const b = state.batch;
  if (b.running) return "停止";
  return b.items.length ? "重新探测" : "开始探测";
}

function renderBatchHead() {
  const b = state.batch;
  const prog = $("batchProgress");
  const start = $("batchStart");
  if (prog) prog.textContent = `${b.done} / ${b.total}`;
  if (start) { start.textContent = batchStartLabel(); start.disabled = false; }
}

function renderBatchList(container) {
  const b = state.batch;
  container.innerHTML = "";
  if (!b.items.length) {
    const e = document.createElement("div");
    e.className = "dbg-empty";
    e.textContent = "暂无探测结果。点上方「开始探测」逐个测试当前服务商的在线对话模型。";
    container.appendChild(e);
    return;
  }
  const order = { ok: 0, busy: 1, pending: 1, err: 2 };
  const sorted = [...b.items].sort((x, y) => {
    const o = order[x.status] - order[y.status];
    if (o !== 0) return o;
    if (x.status === "ok" && y.status === "ok") return Number(x.secs) - Number(y.secs);
    return x.name.localeCompare(y.name);
  });
  const list = document.createElement("div");
  list.className = "batch-list";
  container.appendChild(list);
  sorted.forEach((it) => {
    const row = document.createElement("div");
    row.className = "batch-item " + it.status + (state.modelId === it.id ? " active" : "");
    const main = document.createElement("div");
    main.className = "main";
    const name = document.createElement("div");
    name.className = "name";
    name.textContent = it.name;
    const badges = document.createElement("div");
    badges.className = "badges";
    badges.innerHTML = modelBadgesHtml(it);
    main.appendChild(name);
    main.appendChild(badges);
    const res = document.createElement("div");
    res.className = "result";
    const short = it.status === "pending" ? "待探测" : it.status === "busy" ? "探测中…" : (it.head || it.detail);
    res.textContent = short;
    if (it.detail && it.detail !== short) res.title = it.detail;
    row.appendChild(main);
    row.appendChild(res);
    row.addEventListener("click", () => {
      if (it.status === "busy") return;
      selectModel(it);
    });
    list.appendChild(row);
  });
}

function setBatchBtnRunning(running) {
  const btn = $("batchPing");
  if (!btn) return;
  btn.classList.toggle("running", running);
  btn.title = running ? "批量探测进行中（点此查看）" : "打开批量 Ping 面板，逐个探测当前服务商的在线模型";
}

async function runBatchPing() {
  const base = $("base").value.trim();
  const key = $("key").value.trim();
  if (!base) { setStatus("err", "缺 Base URL"); return; }
  if (!key) { setStatus("err", "缺 API Key"); return; }
  const queue = batchQueue();
  if (!queue.length) { setStatus("err", "没有可探测的在线对话模型"); return; }

  const b = state.batch;
  b.running = true; b.aborted = false;
  b.items = queue.map((m) => ({
    id: m.id, name: m.name || m.id, modalities: m.modalities, reasoning: m.reasoning,
    status: "pending", secs: null, detail: "", head: "",
  }));
  b.done = 0; b.total = b.items.length;
  b.controller = null;
  openBatchTab();
  setBatchBtnRunning(true);

  for (const it of b.items) {
    if (b.aborted) break;
    it.status = "busy";
    renderDebugPanel();
    const ctrl = new AbortController();
    b.controller = ctrl;
    const r = await probeOnce(it.id, key, base, ctrl.signal);
    if (b.aborted) break; // 中止 / 切换服务商后，不再回写已取消的探测结果
    it.status = r.ok ? "ok" : "err";
    it.secs = r.secs;
    it.detail = r.detail;
    it.head = r.head || r.detail;
    b.done++;
    renderDebugPanel();
  }
  b.controller = null;
  b.running = false;
  setBatchBtnRunning(false);
  renderDebugPanel();
  if (b.aborted) setStatus("info", "批量探测已停止");
}

function stopBatch() {
  const b = state.batch;
  if (!b.running) return;
  b.aborted = true;
  b.controller?.abort();
}

function clearBatch() {
  stopBatch();
  state.batch.running = false;
  state.batch.aborted = false;
  state.batch.items = [];
  state.batch.done = 0;
  state.batch.total = 0;
  state.batch.controller = null;
  setBatchBtnRunning(false);
  renderDebugPanel();
}

function currentModelLabel() {
  const m = currentModelObj();
  return m?.name || state.modelId || "模型";
}

// 仅含音频/视频等、无文本能力的模型不属于对话接口，当前不支持测试；信息缺失或手填模型放行
function isChatModel(m) {
  if (!m || !Array.isArray(m.modalities) || !m.modalities.length) return true;
  return m.modalities.includes("text");
}

function refreshThinkingUI() {
  const forced = FORCED_THINKING.has(state.modelId);
  const cb = $("thinking");
  cb.disabled = forced;
  $("thinkingTag").hidden = !forced;
  // 默认关闭深度思考；仅强制思考模型置灰并保持开启，其余由用户手动勾选
  if (forced) cb.checked = true;
}

// ===== 高级请求配置（按服务商记忆）=====
function numAdvVal(id) {
  const v = $(id).value.trim();
  if (v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function collectAdvFromDOM() {
  const headers = Array.from(document.querySelectorAll("#advHeaders .adv-hdr-row"))
    .map((r) => ({
      name: r.querySelector(".adv-h-name").value.trim(),
      value: r.querySelector(".adv-h-value").value,
    }))
    .filter((h) => h.name);
  const params = {};
  const tp = numAdvVal("advTopP"); if (tp != null) params.top_p = tp;
  const mt = numAdvVal("advMaxTokens"); if (mt != null) params.max_tokens = mt;
  const fp = numAdvVal("advFreq"); if (fp != null) params.frequency_penalty = fp;
  const pp = numAdvVal("advPres"); if (pp != null) params.presence_penalty = pp;
  const stopRaw = $("advStop").value.trim();
  if (stopRaw) params.stop = stopRaw.includes(",") ? stopRaw.split(",").map((s) => s.trim()).filter(Boolean) : stopRaw;
  const sd = numAdvVal("advSeed"); if (sd != null) params.seed = sd;
  return { headers, params, rawText: $("advRaw").value };
}

function renderAdvForm(cfg) {
  cfg = cfg || { headers: [], params: {}, rawText: "" };
  const box = $("advHeaders");
  box.innerHTML = "";
  (cfg.headers || []).forEach((h) => addHeaderRow(h.name, h.value));
  const setNum = (id, v) => { $(id).value = v == null ? "" : v; };
  setNum("advTopP", cfg.params?.top_p);
  setNum("advMaxTokens", cfg.params?.max_tokens);
  setNum("advFreq", cfg.params?.frequency_penalty);
  setNum("advPres", cfg.params?.presence_penalty);
  const stop = cfg.params?.stop;
  $("advStop").value = Array.isArray(stop) ? stop.join(", ") : (stop || "");
  setNum("advSeed", cfg.params?.seed);
  $("advRaw").value = cfg.rawText || "";
}

function addHeaderRow(name, value) {
  const row = document.createElement("div");
  row.className = "adv-hdr-row";
  const n = document.createElement("input");
  n.type = "text"; n.className = "adv-h-name"; n.placeholder = "头名称"; n.value = name || ""; n.autocomplete = "off";
  const v = document.createElement("input");
  v.type = "text"; v.className = "adv-h-value"; v.placeholder = "值"; v.value = value || ""; v.autocomplete = "off";
  const del = document.createElement("button");
  del.className = "icon-btn icon-sm adv-h-del"; del.type = "button"; del.title = "删除"; del.setAttribute("aria-label", "删除请求头");
  del.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  del.addEventListener("click", () => { row.remove(); savePrefs(); });
  row.appendChild(n); row.appendChild(v); row.appendChild(del);
  $("advHeaders").appendChild(row);
}

// 组装请求：合并自定义头与额外 body 字段（表单优先，原始 JSON 只补未填字段）
function buildExtraPayload() {
  const cfg = collectAdvFromDOM();
  const extraHeaders = cfg.headers;
  const RESERVED = new Set(["model", "messages", "stream", "thinking", "temperature", "key", "base", "max_tokens"]);
  let rawObj = {};
  const rawText = (cfg.rawText || "").trim();
  if (rawText) { try { rawObj = JSON.parse(rawText); } catch { rawObj = {}; } }
  const extraBody = {};
  if (rawObj && typeof rawObj === "object") {
    for (const [k, v] of Object.entries(rawObj)) {
      if (!RESERVED.has(k)) extraBody[k] = v;
    }
  }
  Object.assign(extraBody, cfg.params);
  return { extraHeaders, extraBody };
}

function rememberCurrentAdv() {
  const id = state.provider?.id;
  if (!id) return;
  state.advStore[id] = collectAdvFromDOM();
}

// ===== 持久化 =====
function savePrefs() {
  rememberCurrentKey();
  rememberCurrentAdv();
  const pref = {
    provider: state.provider?.id || "",
    base: $("base").value,
    model: state.modelId,
    modelLabel: $("model").value,
    thinking: $("thinking").checked,
    remember: $("rememberKey").checked,
    stream: $("streamToggle").checked,
    keys: state.keys,
    advStore: state.advStore,
    asideWidth: state.asideWidth,
  };
  localStorage.setItem("llm-api-test-prefs", JSON.stringify(pref));
}

function loadPrefs() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem("llm-api-test-prefs") || "{}"); } catch {}
  state.keys = (p.keys && typeof p.keys === "object") ? p.keys : {};
  state.advStore = (p.advStore && typeof p.advStore === "object") ? p.advStore : {};
  const aw = Number(p.asideWidth);
  if (aw >= 280 && aw <= 480) state.asideWidth = aw;
  // 兼容旧版：顶层单个 Key 迁移到自定义槽位
  if (p.key && !Object.keys(state.keys).length) state.keys["custom"] = p.key;
  if (p.provider) {
    const prov = findProvider(p.provider);
    if (prov) selectProvider(prov);
    else if (p.provider === "custom") selectProvider({ id: "custom", name: "自定义（手动填写）", baseUrl: "", models: [] });
  }
  if (p.base) $("base").value = p.base;
  if (p.model) {
    state.modelId = p.model;
    $("model").value = p.modelLabel || p.model;
  }
  if (p.remember) $("rememberKey").checked = true;
  $("streamToggle").checked = p.stream !== false;
  if (!p.provider) renderAdvForm(state.advStore[p.provider]);
  renderModelBadges();
  refreshThinkingUI();
}

// ===== 渲染 =====
function addMessage(msg) {
  const div = document.createElement("div");
  div.className = "msg " + msg.role;
  const who = document.createElement("div");
  who.className = "who";
  who.textContent = msg.role === "user" ? "我" : currentModelLabel();
  if (msg.role === "assistant") {
    const badges = modelBadgesHtml(currentModelObj());
    if (badges) {
      const b = document.createElement("span");
      b.className = "who-badges";
      b.innerHTML = badges;
      who.appendChild(b);
    }
  }
  div.appendChild(who);
  if (msg.images && msg.images.length) {
    const th = document.createElement("div");
    th.className = "thumbs";
    msg.images.forEach((u) => {
      const img = document.createElement("img");
      img.src = u; th.appendChild(img);
    });
    div.appendChild(th);
  }
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  if (msg.role === "assistant") applyAssistantView(msg, bubble);
  else bubble.textContent = msg.content || "";
  div.appendChild(bubble);

  if (msg.role === "assistant") {
    const media = document.createElement("div");
    media.className = "media";
    renderMedia(media, msg.media);
    div.appendChild(media);
  }

  if (msg.role === "user") {
    div._msg = msg;
    const actions = document.createElement("div");
    actions.className = "msg-actions";
    const btnEdit = document.createElement("button");
    btnEdit.type = "button"; btnEdit.textContent = "编辑";
    btnEdit.addEventListener("click", () => editAndResend(div, msg));
    const btnResend = document.createElement("button");
    btnResend.type = "button"; btnResend.textContent = "重发";
    btnResend.addEventListener("click", () => resendMessage(div, msg));
    const btnDebug = document.createElement("button");
    btnDebug.type = "button"; btnDebug.textContent = "报文";
    btnDebug.addEventListener("click", () => openDebugForMsg(msg));
    actions.appendChild(btnEdit); actions.appendChild(btnResend); actions.appendChild(btnDebug);
    div.appendChild(actions);
  } else {
    div._msg = msg;
    attachAssistantActions(who, msg, bubble);
  }

  chatEl.appendChild(div);
  $("emptyTip")?.remove();
  chatEl.scrollTop = chatEl.scrollHeight;
  return bubble;
}

function applyAssistantView(msg, bubble) {
  if (msg.view === "source") {
    bubble.classList.add("source");
    bubble.textContent = msg.content || "";
  } else {
    bubble.classList.remove("source");
    renderMarkdownInto(bubble, msg.content || "");
  }
}

function attachAssistantActions(who, msg, bubble) {
  const actions = document.createElement("div");
  actions.className = "who-actions";
  const btnToggle = document.createElement("button");
  btnToggle.type = "button";
  const btnCopy = document.createElement("button");
  btnCopy.type = "button"; btnCopy.textContent = "复制源码";
  const renderToggleLabel = () => {
    btnToggle.textContent = msg.view === "source" ? "返回渲染" : "查看源码";
  };
  renderToggleLabel();
  btnToggle.addEventListener("click", () => {
    msg.view = msg.view === "source" ? "render" : "source";
    applyAssistantView(msg, bubble);
    renderToggleLabel();
  });
  btnCopy.addEventListener("click", async () => {
    await copyText(msg.content || "");
    btnCopy.textContent = "已复制";
    setTimeout(() => { btnCopy.textContent = "复制源码"; }, 1200);
  });
  const btnDebug = document.createElement("button");
  btnDebug.type = "button"; btnDebug.textContent = "报文";
  btnDebug.addEventListener("click", () => openDebugForMsg(msg));
  actions.appendChild(btnToggle); actions.appendChild(btnCopy); actions.appendChild(btnDebug);
  who.appendChild(actions);
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const ta = document.createElement("textarea");
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); } catch {}
    ta.remove(); return false;
  }
}

// ===== 调试报文面板 =====
function maskKey(k) {
  const s = String(k || "");
  if (!s) return "";
  if (s.length <= 4) return "****";
  return "*".repeat(Math.min(s.length - 4, 16)) + s.slice(-4);
}

// 展示/复制用的脱敏请求副本：仅遮挡 Key，其余原样保留
function redactPayload(payload) {
  let copy = {};
  try { copy = JSON.parse(JSON.stringify(payload || {})); }
  catch { copy = { ...(payload || {}) }; }
  if (copy.key != null) copy.key = maskKey(copy.key);
  return copy;
}

function msgContentPreview(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((p) => {
      if (typeof p === "string") return p;
      if (p && p.type === "text") return p.text || "";
      if (p && p.type === "image_url") return "[图片]";
      return JSON.stringify(p);
    }).join(" ");
  }
  return content == null ? "" : String(content);
}

function msgContentRaw(content) {
  if (typeof content === "string") return content;
  return JSON.stringify(content, null, 2);
}

let debugSeq = 0;
function pushDebugRecord(rec) {
  rec.id = ++debugSeq;
  rec.time = Date.now();
  state.debugRecords.push(rec);
  state.debugPanel.index = state.debugRecords.length - 1;
  renderDebugPanel();
  return rec;
}

function openDebugPanel() { state.debugPanel.open = true; renderDebugPanel(); }
function closeDebugPanel() { state.debugPanel.open = false; renderDebugPanel(); }
function debugShow(index) {
  if (!state.debugRecords.length) return;
  state.debugPanel.index = Math.max(0, Math.min(state.debugRecords.length - 1, index));
  renderDebugPanel();
}
function debugStep(delta) { debugShow(state.debugPanel.index + delta); }

function openDebugForMsg(msg) {
  const rec = msg.debugRecord || state.debugRecords.find((r) => r.linkedMsg === msg);
  if (rec) state.debugPanel.index = state.debugRecords.indexOf(rec);
  openDebugPanel();
}

function buildRequestBlock(rec) {
  const block = document.createElement("div");
  block.className = "dbg-block";
  const head = document.createElement("div");
  head.className = "dbg-block-head";
  const title = document.createElement("span"); title.textContent = "请求";
  const tag = document.createElement("span"); tag.className = "dbg-tag";
  tag.textContent = `${rec.request.method} ${rec.request.url}`;
  const spacer = document.createElement("span"); spacer.className = "spacer";

  const redacted = redactPayload(rec.request.payload);

  const segAgg = document.createElement("button");
  segAgg.type = "button"; segAgg.textContent = "聚合";
  const segRaw = document.createElement("button");
  segRaw.type = "button"; segRaw.textContent = "原始";
  const syncReq = () => {
    segAgg.classList.toggle("active", state.debugPanel.reqView === "agg");
    segRaw.classList.toggle("active", state.debugPanel.reqView === "raw");
  };
  segAgg.addEventListener("click", () => { state.debugPanel.reqView = "agg"; renderDebugPanel(); });
  segRaw.addEventListener("click", () => { state.debugPanel.reqView = "raw"; renderDebugPanel(); });

  const btnCopy = document.createElement("button");
  btnCopy.type = "button"; btnCopy.textContent = "复制 JSON";
  head.appendChild(title); head.appendChild(tag); head.appendChild(spacer);
  head.appendChild(segAgg); head.appendChild(segRaw); head.appendChild(btnCopy);
  block.appendChild(head);

  const paramRows = [
    ["model", redacted.model],
    ["base", redacted.base],
    ["key", redacted.key],
    ["temperature", redacted.temperature],
    ["stream", redacted.stream],
    ["thinking", redacted.thinking != null ? JSON.stringify(redacted.thinking) : ""],
    ["max_tokens", redacted.max_tokens],
  ].filter(([, v]) => v !== undefined && v !== "");

  const bodyWrap = document.createElement("div");
  bodyWrap.className = "dbg-block-body";

  if (state.debugPanel.reqView === "raw") {
    const pre = document.createElement("pre");
    pre.className = "dbg-pre sse";
    pre.textContent = JSON.stringify(redacted, null, 2);
    bodyWrap.appendChild(pre);
  } else {
    if (paramRows.length) {
      const params = document.createElement("details");
      params.className = "dbg-params-fold";
      const ps = document.createElement("summary"); ps.textContent = "请求参数";
      const pbox = document.createElement("div"); pbox.className = "dbg-params";
      paramRows.forEach(([k, v]) => {
        const row = document.createElement("div"); row.className = "prow";
        const kEl = document.createElement("span"); kEl.className = "k"; kEl.textContent = k;
        const vEl = document.createElement("span"); vEl.className = "v"; vEl.textContent = String(v);
        row.appendChild(kEl); row.appendChild(vEl); pbox.appendChild(row);
      });
      params.appendChild(ps); params.appendChild(pbox);
      bodyWrap.appendChild(params);
    }

    const msgs = Array.isArray(redacted.messages) ? redacted.messages : [];
    const list = document.createElement("div");
    list.className = "dbg-msg-list";
    msgs.forEach((m, mi) => {
      const details = document.createElement("details");
      details.className = "dbg-msg" + (mi === msgs.length - 1 ? " highlight" : "");
      if (mi === msgs.length - 1) details.open = true;
      const summary = document.createElement("summary");
      const role = document.createElement("span"); role.className = "dbg-role"; role.textContent = m.role || "?";
      const idx = document.createElement("span"); idx.className = "dbg-idx"; idx.textContent = `#${mi + 1}`;
      const preview = document.createElement("span"); preview.className = "dbg-preview";
      preview.textContent = msgContentPreview(m.content);
      summary.appendChild(role); summary.appendChild(idx); summary.appendChild(preview);
      const raw = document.createElement("div"); raw.className = "dbg-raw";
      const pre = document.createElement("pre"); pre.className = "dbg-pre"; pre.style.maxHeight = "220px";
      pre.textContent = msgContentRaw(m.content);
      raw.appendChild(pre);
      details.appendChild(summary); details.appendChild(raw);
      list.appendChild(details);
    });
    bodyWrap.appendChild(list);
    requestAnimationFrame(() => { bodyWrap.scrollTop = bodyWrap.scrollHeight; });
  }
  block.appendChild(bodyWrap);

  btnCopy.addEventListener("click", async () => {
    await copyText(JSON.stringify(redacted, null, 2));
    btnCopy.textContent = "已复制";
    setTimeout(() => { btnCopy.textContent = "复制 JSON"; }, 1200);
  });
  syncReq();
  return block;
}

// 从原始响应（SSE 帧或非流式裸 JSON）聚合出正文 / 思考 / tokens
function parseDebugResponse(raw) {
  const out = { answer: "", thinking: "", usage: null, frames: [] };
  const consume = (chunk) => {
    if (!chunk || typeof chunk !== "object") return;
    const choice = chunk.choices?.[0];
    const delta = choice?.delta || choice?.message || {};
    if (typeof delta.content === "string") out.answer += delta.content;
    const r = delta.reasoning_content ?? delta.reasoning;
    if (typeof r === "string") out.thinking += r;
    if (chunk.usage) out.usage = chunk.usage;
  };
  const lines = String(raw || "").split("\n");
  let sawData = false;
  for (const line of lines) {
    const t = line.trim();
    if (!t.startsWith("data:")) continue;
    sawData = true;
    const data = t.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    out.frames.push(line);
    try { consume(JSON.parse(data)); } catch {}
  }
  if (!sawData) {
    try { consume(JSON.parse(raw)); } catch {}
  }
  return out;
}

function usageRows(usage) {
  if (!usage || typeof usage !== "object") return [];
  const detail = usage.completion_tokens_details || {};
  const promptDetail = usage.prompt_tokens_details || {};
  const rows = [
    ["输入", usage.prompt_tokens],
    ["输出", usage.completion_tokens],
    ["合计", usage.total_tokens],
    ["思考", detail.reasoning_tokens ?? usage.reasoning_tokens],
    ["缓存", promptDetail.cached_tokens ?? usage.cached_tokens],
  ];
  return rows.filter(([, v]) => v != null && v !== "");
}

function makeSeg(title, text) {
  const seg = document.createElement("div");
  seg.className = "dbg-seg";
  const st = document.createElement("div"); st.className = "dbg-seg-title"; st.textContent = title;
  const pre = document.createElement("pre"); pre.className = "dbg-pre"; pre.textContent = text;
  seg.appendChild(st); seg.appendChild(pre);
  return seg;
}

function buildResponseBlock(rec) {
  const block = document.createElement("div");
  block.className = "dbg-block";
  const head = document.createElement("div");
  head.className = "dbg-block-head";
  const title = document.createElement("span"); title.textContent = "响应";
  const tag = document.createElement("span"); tag.className = "dbg-tag";
  tag.textContent = String(rec.response.status ?? "-");
  const spacer = document.createElement("span"); spacer.className = "spacer";

  const parsed = parseDebugResponse(rec.response.raw);
  const aggregated = parsed.answer || parsed.thinking || parsed.usage;

  const segAgg = document.createElement("button");
  segAgg.type = "button"; segAgg.textContent = "聚合";
  const segRaw = document.createElement("button");
  segRaw.type = "button"; segRaw.textContent = "原始";
  const syncSeg = () => {
    segAgg.classList.toggle("active", state.debugPanel.view === "agg");
    segRaw.classList.toggle("active", state.debugPanel.view === "raw");
  };
  segAgg.addEventListener("click", () => { state.debugPanel.view = "agg"; renderDebugPanel(); });
  segRaw.addEventListener("click", () => { state.debugPanel.view = "raw"; renderDebugPanel(); });

  const btnCopy = document.createElement("button");
  btnCopy.type = "button"; btnCopy.textContent = "复制原文";
  head.appendChild(title); head.appendChild(tag); head.appendChild(spacer);
  head.appendChild(segAgg); head.appendChild(segRaw); head.appendChild(btnCopy);
  block.appendChild(head);
  const bodyWrap = document.createElement("div");
  bodyWrap.className = "dbg-block-body";
  block.appendChild(bodyWrap);

  const useRaw = state.debugPanel.view === "raw" || !aggregated;

  if (useRaw) {
    const pre = document.createElement("pre");
    pre.className = "dbg-pre sse";
    pre.textContent = rec.response.raw || "(空响应)";
    bodyWrap.appendChild(pre);
  } else {
    if (parsed.answer) bodyWrap.appendChild(makeSeg("正文", parsed.answer));
    if (parsed.thinking) {
      const seg = makeSeg("思考", parsed.thinking);
      seg.classList.add("dbg-seg-thinking");
      bodyWrap.appendChild(seg);
    }
    const rows = usageRows(parsed.usage);
    if (rows.length) {
      const fold = document.createElement("details");
      fold.className = "dbg-usage-fold";
      const fs = document.createElement("summary"); fs.textContent = "Tokens";
      const box = document.createElement("div"); box.className = "dbg-usage";
      rows.forEach(([k, v]) => {
        const row = document.createElement("div"); row.className = "urow";
        const kEl = document.createElement("span"); kEl.className = "k"; kEl.textContent = k;
        const vEl = document.createElement("span"); vEl.className = "v"; vEl.textContent = String(v);
        row.appendChild(kEl); row.appendChild(vEl); box.appendChild(row);
      });
      fold.appendChild(fs); fold.appendChild(box);
      bodyWrap.appendChild(fold);
    }
    const details = document.createElement("details");
    details.className = "dbg-raw-frames";
    const summary = document.createElement("summary"); summary.textContent = "原始 SSE 帧";
    const pre = document.createElement("pre");
    pre.className = "dbg-pre sse";
    pre.textContent = rec.response.raw || "(空响应)";
    details.appendChild(summary); details.appendChild(pre);
    bodyWrap.appendChild(details);
  }

  btnCopy.addEventListener("click", async () => {
    await copyText(rec.response.raw || "");
    btnCopy.textContent = "已复制";
    setTimeout(() => { btnCopy.textContent = "复制原文"; }, 1200);
  });
  syncSeg();
  return block;
}

function renderDebugPanel() {
  const panel = $("debugPanel");
  const body = $("debugBody");
  if (!panel) return;
  const toggleDebug = $("toggleDebug");
  if (toggleDebug) toggleDebug.classList.toggle("active", state.debugPanel.open);

  if (!state.debugPanel.open) { panel.hidden = true; return; }
  panel.hidden = false;
  panel.style.width = state.debugPanel.width + "px";

  const tab = state.debugPanel.tab || "rec";
  const tabRec = $("tabRec");
  const tabBatch = $("tabBatch");
  const nav = $("debugNav");
  const batchHead = $("batchHead");
  if (tabRec) tabRec.classList.toggle("active", tab === "rec");
  if (tabBatch) tabBatch.classList.toggle("active", tab === "batch");
  if (nav) nav.hidden = tab !== "rec";
  if (batchHead) batchHead.hidden = tab !== "batch";

  if (tab === "batch") {
    renderBatchHead();
    renderBatchList(body);
    return;
  }

  const cnt = $("debugCount");
  const prev = $("debugPrev");
  const next = $("debugNext");
  const records = state.debugRecords;
  if (!records.length) {
    cnt.textContent = "0/0";
    prev.disabled = true; next.disabled = true;
    body.innerHTML = "";
    const empty = document.createElement("div");
    empty.className = "dbg-empty";
    empty.textContent = "暂无报文记录。发送对话或 Ping 后，可在这里查看发出的请求与收到的原始响应。";
    body.appendChild(empty);
    return;
  }

  const idx = Math.max(0, Math.min(records.length - 1, state.debugPanel.index));
  state.debugPanel.index = idx;
  cnt.textContent = `${idx + 1}/${records.length}`;
  prev.disabled = idx <= 0;
  next.disabled = idx >= records.length - 1;
  const rec = records[idx];

  body.innerHTML = "";
  const titleBar = document.createElement("div");
  titleBar.className = "dbg-rec-title";
  titleBar.textContent = rec.label || "";
  body.appendChild(titleBar);
  body.appendChild(buildRequestBlock(rec));
  body.appendChild(buildResponseBlock(rec));
}

function initDebugDrag() {
  const drag = $("debugDrag");
  const panel = $("debugPanel");
  if (!drag || !panel) return;
  let startX = 0, startW = 0, dragging = false;
  drag.addEventListener("mousedown", (e) => {
    dragging = true; startX = e.clientX; startW = panel.offsetWidth;
    drag.classList.add("dragging"); e.preventDefault();
  });
  window.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    const w = Math.max(280, Math.min(640, startW - (e.clientX - startX)));
    panel.style.width = w + "px"; state.debugPanel.width = w;
  });
  window.addEventListener("mouseup", () => {
    dragging = false; drag.classList.remove("dragging");
  });
}

function applyAsideWidth() {
  const aside = $("sidebar");
  if (aside) aside.style.width = state.asideWidth + "px";
}

function initAsideDrag() {
  const drag = $("asideDrag");
  const aside = $("sidebar");
  if (!drag || !aside) return;
  let startX = 0, startW = 0, dragging = false;
  drag.addEventListener("mousedown", (e) => {
    dragging = true; startX = e.clientX; startW = aside.offsetWidth;
    drag.classList.add("dragging"); e.preventDefault();
  });
  window.addEventListener("mousemove", (e) => {
    if (!dragging) return;
    const w = Math.max(280, Math.min(480, startW + (e.clientX - startX)));
    aside.style.width = w + "px"; state.asideWidth = w;
  });
  window.addEventListener("mouseup", () => {
    dragging = false; drag.classList.remove("dragging");
    savePrefs();
  });
}

// 把用户消息带回输入框，撤掉原消息及其后紧邻的错误回复，可修改后重发
function editAndResend(div, msg) {
  $("input").value = msg.content || "";
  state.pendingImages = [...(msg.images || [])];
  renderPending();
  removePair(div, msg);
  $("input").focus();
}

// 不回填输入框，原样再发一次
function resendMessage(div, msg) {
  removePair(div, msg);
  sendMessage(msg.content || "", [...(msg.images || [])]);
}

function removePair(div, msg) {
  const idx = state.messages.indexOf(msg);
  let assistantMsg = null;
  if (idx >= 0) {
    if (state.messages[idx + 1] && state.messages[idx + 1].role === "assistant") {
      assistantMsg = state.messages[idx + 1];
      state.messages.splice(idx, 2);
    } else {
      state.messages.splice(idx, 1);
    }
  }
  // 清理关联的调试报文记录
  const linked = [msg, assistantMsg].filter(Boolean);
  state.debugRecords = state.debugRecords.filter((r) => !linked.includes(r.linkedMsg));
  if (state.debugPanel.index >= state.debugRecords.length) {
    state.debugPanel.index = state.debugRecords.length - 1;
  }
  const next = div.nextElementSibling;
  div.remove();
  if (next && next.classList.contains("assistant")) next.remove();
  renderDebugPanel();
}

function addAssistantPlaceholder() {
  const div = document.createElement("div");
  div.className = "msg assistant";
  const m = currentModelObj();
  const who = document.createElement("div");
  who.className = "who";
  const label = document.createElement("span");
  label.textContent = currentModelLabel();
  who.appendChild(label);
  const badges = modelBadgesHtml(m);
  if (badges) {
    const b = document.createElement("span");
    b.className = "who-badges";
    b.innerHTML = badges;
    who.appendChild(b);
  }
  div.appendChild(who);
  const thinkingEl = document.createElement("details");
  thinkingEl.className = "thinking";
  thinkingEl.style.display = "none";
  thinkingEl.innerHTML = "<summary>思考过程</summary><div class='body'></div>";
  div.appendChild(thinkingEl);
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  const loading = document.createElement("div");
  loading.className = "loading";
  loading.innerHTML = "<span class='spinner'></span><span>正在等待回复…</span>";
  bubble.appendChild(loading);
  div.appendChild(bubble);
  const media = document.createElement("div");
  media.className = "media";
  div.appendChild(media);
  const meta = document.createElement("div");
  meta.className = "meta";
  div.appendChild(meta);
  const assistantMsg = { role: "assistant", content: "", view: "render", metrics: null, media: [] };
  div._msg = assistantMsg;
  chatEl.appendChild(div);
  $("emptyTip")?.remove();
  chatEl.scrollTop = chatEl.scrollHeight;
  return { div, who, bubble, media, thinkingEl, meta, msg: assistantMsg };
}

function renderMeta(meta, msg) {
  const m = msg.metrics || {};
  meta.innerHTML = "";
  const summary = document.createElement("div");
  summary.className = "meta-summary";
  const statusCls = String(m.status).startsWith("200") ? "ok" : "err";
  summary.innerHTML = `<span class="${statusCls}">${escapeHtml(m.status ?? "-")}</span>` +
    `<span>总时长 ${escapeHtml(m.total_time ?? "-")}</span>` +
    `<span>输出 ${escapeHtml(m.completion_tokens ?? "-")}</span>`;
  const btnDetail = document.createElement("button");
  btnDetail.type = "button"; btnDetail.textContent = "详情";
  const btnCopy = document.createElement("button");
  btnCopy.type = "button"; btnCopy.textContent = "复制";
  summary.appendChild(btnDetail); summary.appendChild(btnCopy);
  meta.appendChild(summary);

  const detail = document.createElement("div");
  detail.className = "meta-detail";
  detail.hidden = true;
  const table = document.createElement("table");
  table.className = "metric-table";
  METRIC_FIELDS.forEach((f) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${escapeHtml(f.zh)}</td><td class="en">${escapeHtml(f.en)}</td><td>${escapeHtml(m[f.key] ?? "-")}</td>`;
    table.appendChild(tr);
  });
  const btnCsv = document.createElement("button");
  btnCsv.type = "button"; btnCsv.textContent = "复制 CSV";
  detail.appendChild(table); detail.appendChild(btnCsv);
  meta.appendChild(detail);

  btnDetail.addEventListener("click", () => {
    detail.hidden = !detail.hidden;
    btnDetail.textContent = detail.hidden ? "详情" : "收起";
  });
  const copyCsvLine = async () => {
    const lines = [METRIC_FIELDS.map((f) => f.en).join(","), metricsCsvRow(m)];
    await copyText(lines.join("\n"));
  };
  btnCopy.addEventListener("click", async () => {
    await copyCsvLine();
    btnCopy.textContent = "已复制";
    setTimeout(() => { btnCopy.textContent = "复制"; }, 1200);
  });
  btnCsv.addEventListener("click", async () => {
    await copyCsvLine();
    btnCsv.textContent = "已复制";
    setTimeout(() => { btnCsv.textContent = "复制 CSV"; }, 1200);
  });
}

function exportCsv() {
  const rows = state.messages.filter((x) => x.role === "assistant");
  if (!rows.length) { alert("当前没有可导出的记录"); return; }
  const header = METRIC_FIELDS.map((f) => f.en).join(",");
  const lines = [header, ...rows.map((x) => metricsCsvRow(x.metrics))];
  const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  a.href = URL.createObjectURL(blob);
  a.download = `llm-api-test-${stamp}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function updateStats() {
  const rounds = state.messages.filter((m) => m.role === "assistant").length;
  $("statLine").textContent = `${rounds} 轮 · ${state.totalTokens} tokens`;
}

function friendlyErrorText(status, raw) {
  let outer = {};
  try { outer = JSON.parse(raw); } catch {}
  let detail = typeof outer.error === "string" ? outer.error : (outer.error || raw || "");
  let code = null;
  try {
    const inner = JSON.parse(detail);
    code = inner.error?.code ?? inner.code;
    detail = inner.error?.message || inner.message || detail;
  } catch {}
  const codeMap = {
    "1302": "并发数过高（同时请求太多）",
    "1303": "请求频率过高，请放慢节奏",
    "1305": "模型当前繁忙/访问量过大，稍后再试",
    "1304": "今日调用次数已达上限",
    "1308": "用量上限已达，等待重置",
    "1310": "周/月额度已用完",
    "1113": "账户欠费或无资源包",
    "1311": "当前套餐不含该模型",
  };
  let head;
  if (code != null && codeMap[String(code)]) {
    head = `${status} · ${codeMap[String(code)]}（错误码 ${code}）`;
  } else {
    const map = {
      401: "401 · API Key 无效或已过期",
      403: "403 · 无权限 / 套餐欠费 / 该模型未开通",
      404: "404 · 模型不存在或已下线",
      429: "429 · 触发限流（免费模型通常并发=1）",
      500: "500 · 上游服务器错误",
      502: "502 · 网关错误",
      503: "503 · 服务暂不可用",
    };
    head = map[status] || (status ? status + " · 请求失败" : "请求失败");
  }
  return detail ? `${head}：${detail}` : head;
}

// ===== 锁定 UI =====
function setSendingUI(on) {
  $("send").disabled = on;
  $("stop").disabled = !on;
  $("input").placeholder = on ? "正在回复…（上一条结束后才能发送）" : "输入消息，回车发送，Shift+回车换行，可粘贴 / 拖拽图片";
  if (!on) $("send").textContent = "发送";
}

function markBusy(on) {
  localStorage.setItem("llm-api-test-busy", on ? "1" : "0");
}

function startCooldown(secs) {
  state.cooldownUntil = Date.now() + secs * 1000;
  const sendBtn = $("send");
  sendBtn.disabled = true;
  $("stop").disabled = true;
  $("input").placeholder = "请求受限，冷却中…";
  if (state.cooldownTimer) clearInterval(state.cooldownTimer);
  state.cooldownTimer = setInterval(() => {
    const left = Math.max(0, (state.cooldownUntil - Date.now()) / 1000);
    if (left <= 0) {
      clearInterval(state.cooldownTimer);
      state.cooldownTimer = null;
      sendBtn.textContent = "发送";
      if (!state.sending) setSendingUI(false);
    } else {
      sendBtn.textContent = `冷却中 ${left.toFixed(0)}s`;
    }
  }, 200);
}

window.addEventListener("storage", (e) => {
  if (e.key !== "llm-api-test-busy") return;
  const busy = e.newValue === "1";
  if (busy && !state.sending) {
    $("send").disabled = true;
    $("stop").disabled = true;
    $("input").placeholder = "另一标签页正在回复…";
  } else if (!busy && !state.sending && Date.now() >= state.cooldownUntil) {
    setSendingUI(false);
  }
});

// ===== 图片 =====
function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(file);
  });
}

function renderPending() {
  const box = $("pending");
  box.innerHTML = "";
  box.style.display = state.pendingImages.length ? "flex" : "none";
  state.pendingImages.forEach((u) => {
    const img = document.createElement("img");
    img.src = u;
    box.appendChild(img);
  });
}

async function addFiles(files) {
  for (const f of files) {
    if (!f.type.startsWith("image/")) continue;
    state.pendingImages.push(await readFileAsDataURL(f));
  }
  renderPending();
}

function buildContent(text, images) {
  if (!images || !images.length) return text;
  const arr = [];
  if (text) arr.push({ type: "text", text });
  images.forEach((u) => arr.push({ type: "image_url", image_url: { url: u } }));
  return arr;
}

// ===== 发送 =====
function send() {
  if (state.sending) return;
  if (Date.now() < state.cooldownUntil) return;
  const text = $("input").value.trim();
  const images = [...state.pendingImages];
  if (!text && !images.length) return;
  sendMessage(text, images);
}

async function sendMessage(text, images) {
  if (state.sending) return;
  if (Date.now() < state.cooldownUntil) return;
  const key = $("key").value.trim();
  const base = $("base").value.trim();
  const model = (state.modelId || $("model").value).trim();

  if (!key) { setStatus("err", "请先填写 API Key"); return; }
  if (!base) { setStatus("err", "请填写 Base URL"); return; }
  if (!model) { setStatus("err", "请选择或填写模型编码"); return; }
  if (!isChatModel(currentModelObj())) { setStatus("err", "该模型为音频/视频等非对话接口，当前工具不支持测试"); return; }

  const userMsg = { role: "user", content: text, images };
  state.messages.push(userMsg);
  addMessage(userMsg);
  $("input").value = "";
  state.pendingImages = [];
  renderPending();

  state.sending = true;
  markBusy(true);
  setSendingUI(true);

  const start = performance.now();
  let firstChunk = null, firstContent = null, firstReasoning = null;
  let upstreamModel = null;
  const ui = addAssistantPlaceholder();
  let answer = "";
  let thinking = "";
  let usage = null;
  let requestId = "";
  let renderTimer = null;
  let lastRender = 0;
  const mediaList = [];
  const streaming = $("streamToggle").checked;

  state.controller = new AbortController();

  const apiMessages = state.messages.map((m) => ({
    role: m.role,
    content: buildContent(m.content, m.images),
  }));

  const forced = FORCED_THINKING.has(model);
  const extra = buildExtraPayload();
  const payload = {
    key, base, model,
    messages: apiMessages,
    temperature: 1.0,
    stream: streaming,
    thinking: forced
      ? { type: "enabled" }
      : { type: $("thinking").checked ? "enabled" : "disabled" },
    extraHeaders: extra.extraHeaders,
    extraBody: extra.extraBody,
  };

  let rawSse = "";
  const attachDebugRecord = (msg, status, raw) => {
    const rec = pushDebugRecord({
      kind: "chat",
      label: `${currentModelLabel()} · ${status}`,
      request: { method: "POST", url: "/api/chat", payload },
      response: { status, raw: raw || "", contentType: "" },
      linkedMsg: msg || null,
    });
    if (msg) msg.debugRecord = rec;
    userMsg.debugRecord = rec;
    return rec;
  };

  const removeLoading = () => ui.bubble.querySelector(".loading")?.remove();
  const secsOf = (t) => t == null ? "-" : ((t - start) / 1000).toFixed(2) + "s";

  const scheduleRender = () => {
    if (!streaming) return;
    const now = performance.now();
    const flush = () => {
      lastRender = performance.now();
      renderMarkdownInto(ui.bubble, answer);
    };
    if (now - lastRender >= 200) flush();
    else if (!renderTimer) {
      renderTimer = setTimeout(() => { renderTimer = null; flush(); }, 200 - (now - lastRender));
    }
  };

  try {
    const resp = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: state.controller.signal,
    });
    requestId = resp.headers.get("x-request-id") || "";

    if (!resp.ok) {
      const raw = await resp.text();
      const errText = friendlyErrorText(resp.status, raw);
      removeLoading();
      ui.bubble.textContent = "（未收到回复，见下方错误）";
      const secs = (performance.now() - start) / 1000;
      ui.msg.metrics = {
        timestamp: new Date().toISOString(), model, status: String(resp.status),
        error: errText, total_time: secs.toFixed(2) + "s",
        context_messages: apiMessages.length, request_id: requestId || "-",
      };
      state.messages.push(ui.msg);
      attachDebugRecord(ui.msg, String(resp.status), raw);
      attachAssistantActions(ui.who, ui.msg, ui.bubble);
      renderMeta(ui.meta, ui.msg);
      updateStats();
      finish(resp.status === 429 ? 2.5 : 0);
      return;
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (!line || !line.startsWith("data:")) continue;
        rawSse += line + "\n";
        const data = line.slice(5).trim();
        if (data === "[DONE]") continue;
        let chunk;
        try { chunk = JSON.parse(data); } catch { continue; }

        if (firstChunk === null) { firstChunk = performance.now(); removeLoading(); }
        if (chunk.model) upstreamModel = chunk.model;

        const delta = chunk.choices?.[0]?.delta;
        if (delta?.reasoning_content) {
          if (firstReasoning === null) firstReasoning = performance.now();
          thinking += delta.reasoning_content;
          ui.thinkingEl.style.display = "block";
          ui.thinkingEl.querySelector(".body").textContent = thinking;
        }
        if (delta?.content) {
          if (firstContent === null) { firstContent = performance.now(); removeLoading(); }
          answer += delta.content;
          if (!ui.bubble.querySelector(".loading") && !ui.bubble.innerHTML) ui.bubble.textContent = answer;
          scheduleRender();
          chatEl.scrollTop = chatEl.scrollHeight;
        }
        if (chunk.usage) usage = chunk.usage;
        collectMediaFromDelta(delta, mediaList);
      }
    }

    if (renderTimer) { clearTimeout(renderTimer); renderTimer = null; }
    removeLoading();
    ui.msg.content = answer;
    collectMediaFromText(answer, mediaList);
    ui.msg.media = mediaList;
    renderMedia(ui.media, mediaList);
    if (!answer && !thinking) ui.bubble.textContent = "（空回复）";
    else applyAssistantView(ui.msg, ui.bubble);
    state.messages.push(ui.msg);
    attachDebugRecord(ui.msg, "200", rawSse);

    const secs = (performance.now() - start) / 1000;
    const out = usage?.completion_tokens;
    const total = usage?.total_tokens;
    const reasoningT = usage?.completion_tokens_details?.reasoning_tokens;
    const cached = usage?.prompt_tokens_details?.cached_tokens ?? usage?.cached_tokens;
    if (typeof total === "number") state.totalTokens += total;
    let throughput = "-";
    if (out && firstContent != null) {
      const genSecs = (performance.now() - firstContent) / 1000;
      if (genSecs > 0) throughput = (out / genSecs).toFixed(1) + " tokens/s";
    } else if (out && secs > 0) {
      throughput = (out / secs).toFixed(1) + " tokens/s";
    }
    ui.msg.metrics = {
      timestamp: new Date().toISOString(),
      model: upstreamModel || model,
      status: "200",
      error: "-",
      total_time: secs.toFixed(2) + "s",
      ttfb: secsOf(firstChunk),
      first_token: secsOf(firstContent),
      reasoning_time: (firstReasoning != null && firstContent != null) ? ((firstContent - firstReasoning) / 1000).toFixed(2) + "s" : "-",
      prompt_tokens: usage ? String(usage.prompt_tokens ?? "-") : "-",
      completion_tokens: out != null ? String(out) : "-",
      total_tokens: typeof total === "number" ? String(total) : "-",
      reasoning_tokens: reasoningT != null ? String(reasoningT) : "-",
      cached_tokens: cached != null ? String(cached) : "-",
      throughput,
      context_messages: apiMessages.length,
      request_id: requestId || "-",
    };
    attachAssistantActions(ui.who, ui.msg, ui.bubble);
    renderMeta(ui.meta, ui.msg);
    updateStats();
  } catch (e) {
    removeLoading();
    const secs = (performance.now() - start) / 1000;
    ui.msg.content = answer;
    collectMediaFromText(answer, mediaList);
    ui.msg.media = mediaList;
    renderMedia(ui.media, mediaList);
    if (e.name === "AbortError") {
      if (answer) applyAssistantView(ui.msg, ui.bubble);
      ui.msg.metrics = {
        timestamp: new Date().toISOString(), model, status: "aborted", error: "已手动停止",
        total_time: secs.toFixed(2) + "s", context_messages: apiMessages.length, request_id: requestId || "-",
      };
    } else {
      ui.bubble.textContent = "（网络错误）";
      ui.msg.metrics = {
        timestamp: new Date().toISOString(), model, status: "error", error: e.message || String(e),
        total_time: secs.toFixed(2) + "s", context_messages: apiMessages.length, request_id: requestId || "-",
      };
    }
    state.messages.push(ui.msg);
    const errRaw = (e?.message ? e.message + "\n" : "") + rawSse;
    attachDebugRecord(ui.msg, e.name === "AbortError" ? "aborted" : "error", errRaw);
    attachAssistantActions(ui.who, ui.msg, ui.bubble);
    renderMeta(ui.meta, ui.msg);
    updateStats();
  }
  finish();

  function finish(cooldownSecs) {
    state.sending = false;
    markBusy(false);
    state.controller = null;
    if (cooldownSecs > 0) startCooldown(cooldownSecs);
    else setSendingUI(false);
    savePrefs();
  }
}

function stop() { state.controller?.abort(); }

// ===== 事件绑定 =====
$("send").addEventListener("click", send);
$("stop").addEventListener("click", stop);
$("input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
});
$("input").addEventListener("paste", (e) => {
  const imgs = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
  if (imgs.length) { e.preventDefault(); addFiles(imgs); }
});
$("attach").addEventListener("click", () => $("fileInput").click());
$("fileInput").addEventListener("change", (e) => { addFiles([...e.target.files]); e.target.value = ""; });
$("toggleKey").addEventListener("click", () => {
  const k = $("key");
  k.type = k.type === "password" ? "text" : "password";
});
$("pickProvider").addEventListener("click", openProviderModal);
$("pickModel").addEventListener("click", openModelModal);
$("providerInput").addEventListener("focus", () => { closeDrops(); renderProviderDrop(""); $("providerDrop").hidden = false; });
$("providerInput").addEventListener("input", () => { closeDrops(); renderProviderDrop($("providerInput").value); $("providerDrop").hidden = false; });
$("model").addEventListener("focus", () => { closeDrops(); renderModelDrop(""); $("modelDrop").hidden = false; });
document.addEventListener("click", (e) => { if (!e.target.closest(".select-wrap") && !e.target.closest(".field--model")) closeDrops(); });
$("refreshCatalog").addEventListener("click", async () => {
  const btn = $("refreshCatalog");
  btn.disabled = true;
  state.catalog = { state: "loading", count: 0, updatedAt: "", message: "正在拉取最新目录…" };
  renderCatalogStatus();
  try {
    const resp = await fetch("/api/providers/refresh", { method: "POST" });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data.ok && Array.isArray(data.providers) && data.providers.length) {
      state.providers = data.providers;
      state.catalog = { state: "online", count: data.providers.length, updatedAt: data.updatedAt || "", message: "已加载" };
      writeLocalCatalog(data.providers, data.updatedAt, "online");
    } else {
      const reason = data.message || ("刷新失败 HTTP " + resp.status);
      state.catalog = {
        state: state.providers.length ? "cached" : "error",
        count: state.providers.length,
        updatedAt: state.catalog.updatedAt,
        message: reason,
      };
    }
  } catch (e) {
    const reason = "网络错误：" + (e?.message || String(e));
    state.catalog = {
      state: state.providers.length ? "cached" : "error",
      count: state.providers.length,
      updatedAt: state.catalog.updatedAt,
      message: reason,
    };
  }
  renderCatalogStatus();
  renderProviderDrop("");
  if (state.provider) { const p = findProvider(state.provider.id) || state.provider; selectProvider(p); }
  btn.disabled = false;
});
const refreshModelsBtn = $("refreshModels");
if (refreshModelsBtn) refreshModelsBtn.addEventListener("click", fetchLiveModels);
const pingBtn = $("pingModel");
if (pingBtn) pingBtn.addEventListener("click", pingModel);
const batchBtn = $("batchPing");
if (batchBtn) batchBtn.addEventListener("click", () => openBatchTab());
const tabRec = $("tabRec");
if (tabRec) tabRec.addEventListener("click", () => { state.debugPanel.tab = "rec"; renderDebugPanel(); });
const tabBatch = $("tabBatch");
if (tabBatch) tabBatch.addEventListener("click", () => { state.debugPanel.tab = "batch"; renderDebugPanel(); });
const batchStart = $("batchStart");
if (batchStart) batchStart.addEventListener("click", () => {
  if (state.batch.running) stopBatch();
  else runBatchPing();
});
const batchClear = $("batchClear");
if (batchClear) batchClear.addEventListener("click", () => clearBatch());
const debugPrev = $("debugPrev");
if (debugPrev) debugPrev.addEventListener("click", () => debugStep(-1));
const debugNext = $("debugNext");
if (debugNext) debugNext.addEventListener("click", () => debugStep(1));
const debugClose = $("debugClose");
if (debugClose) debugClose.addEventListener("click", closeDebugPanel);
const toggleDebug = $("toggleDebug");
if (toggleDebug) toggleDebug.addEventListener("click", () => {
  state.debugPanel.open = !state.debugPanel.open;
  renderDebugPanel();
});
initDebugDrag();
initAsideDrag();
applyAsideWidth();
$("modalSearch").addEventListener("input", () => {
  if (state.modalMode === "provider") renderProviderList($("modalSearch").value);
  else renderModelList($("modalSearch").value);
});
$("mask").addEventListener("click", (e) => { if (e.target === $("mask")) closeModal(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeModal(); closeDrops(); } });

$("clearChat").addEventListener("click", () => {
  state.messages = [];
  state.totalTokens = 0;
  state.pendingImages = [];
  state.debugRecords = [];
  state.debugPanel.index = -1;
  chatEl.innerHTML = '<div class="empty" id="emptyTip">对话已清空。</div>';
  renderPending();
  updateStats();
  renderDebugPanel();
});
["base", "thinking", "rememberKey", "streamToggle"].forEach((id) => {
  $(id).addEventListener("change", savePrefs);
});
$("exportCsv").addEventListener("click", exportCsv);

// 高级请求区：添加头、参数与原始 JSON 变更即保存
$("advAddHeader").addEventListener("click", () => { addHeaderRow(); savePrefs(); });
["advTopP", "advMaxTokens", "advFreq", "advPres", "advStop", "advSeed", "advRaw"].forEach((id) => {
  $(id).addEventListener("input", savePrefs);
});
$("advHeaders").addEventListener("input", savePrefs);

// 高级请求：恢复默认（二次确认），清空当前服务商全部高级配置并删除已存记忆
const advResetBtn = $("advReset");
if (advResetBtn) {
  let resetArmed = false, resetTimer = null;
  const disarmReset = () => {
    resetArmed = false;
    advResetBtn.classList.remove("armed");
    advResetBtn.title = "恢复默认";
    if (resetTimer) { clearTimeout(resetTimer); resetTimer = null; }
  };
  advResetBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!resetArmed) {
      resetArmed = true;
      advResetBtn.classList.add("armed");
      advResetBtn.title = "再次点击确认清空高级设置";
      resetTimer = setTimeout(disarmReset, 2500);
      return;
    }
    disarmReset();
    const id = state.provider?.id;
    if (id) delete state.advStore[id];
    renderAdvForm({ headers: [], params: {}, rawText: "" });
    savePrefs();
    setStatus("ok", "高级设置已恢复默认");
  });
}
// 模型手填：同步 id 并过滤浮层
$("model").addEventListener("input", () => {
  state.modelId = $("model").value.trim();
  clearPingNote();
  renderModelDrop($("model").value);
  $("modelDrop").hidden = false;
  renderModelBadges();
  refreshThinkingUI();
});

// 拖拽上传
["dragover", "dragenter"].forEach((ev) => {
  chatEl.addEventListener(ev, (e) => { e.preventDefault(); chatEl.classList.add("dragover"); });
});
["dragleave", "drop"].forEach((ev) => {
  chatEl.addEventListener(ev, (e) => { e.preventDefault(); chatEl.classList.remove("dragover"); });
});
chatEl.addEventListener("drop", (e) => {
  const files = [...(e.dataTransfer?.files || [])];
  if (files.length) addFiles(files);
});

// ===== 初始化 =====
(async function init() {
  await waitCatalog();
  loadPrefs();
  applyAsideWidth();
  refreshThinkingUI();
  updateStats();
  localStorage.setItem("llm-api-test-busy", "0");
})();
