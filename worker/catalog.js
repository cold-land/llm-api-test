// 服务商/模型目录：models.dev 拉取、过滤规则、KV 缓存与静态兜底回退。
// 平台无关纯函数 + Workers 绑定（env.CATALOG_CACHE / env.ASSETS），不依赖 Node 专属模块。

const CATALOG_URL = "https://models.dev/api.json";
const CATALOG_KEY = "catalog";
const FALLBACK_PATH = "/data/catalog.snapshot.json";
const SNAPSHOT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// 兼容 OpenAI /chat/completions 协议的 SDK 包
const COMPATIBLE_NPM = new Set([
  "@ai-sdk/openai-compatible",
  "@ai-sdk/openai",
  "@openrouter/ai-sdk-provider",
]);

// 套餐端点 / 个人中转 / 网关噪声关键词（openrouter 例外保留）
const NOISE_RE = /(plan|router|gateway|proxy|relay|forward|hub|mix)/i;

// 本地回环地址：云端 Worker 访问不到用户电脑上的 loopback，这类端点对云端部署无效，剔除。
const LOOPBACK_HOSTS = new Set(["localhost", "0.0.0.0", "::1", "[::1]"]);
const LOOPBACK_IP_RE = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;

function isLoopbackBase(base) {
  const b = String(base || "").trim().toLowerCase();
  if (!b) return false;
  let host = b;
  try {
    host = new URL(b).hostname; // 可解析则取 hostname；解析失败退化为整串兜底
  } catch {
    // 保留整串继续匹配
  }
  host = host.replace(/^\[|\]$/g, "");
  if (LOOPBACK_HOSTS.has(host) || LOOPBACK_IP_RE.test(host)) return true;
  if (/(^|[^a-z])localhost([^a-z]|$)/.test(b)) return true;
  return /(^|[^a-z])127\.\d{1,3}\.\d{1,3}\.\d{1,3}/.test(b);
}

// 从一批 providers 中剔除回环端点。
function stripLoopback(providers) {
  return (providers || []).filter((p) => !isLoopbackBase(p.baseUrl));
}

// 默认常用名单（置顶）
const DEFAULT_FEATURED = [
  "zhipuai", "zai", "openai", "deepseek", "alibaba-cn", "alibaba",
  "moonshotai-cn", "moonshotai", "siliconflow-cn", "siliconflow",
  "volcengine", "nvidia", "openrouter", "modelscope", "fireworks-ai", "sambanova",
];

const FEATURED_SET = new Set(DEFAULT_FEATURED);

function applyFeatured(providers) {
  for (const p of providers) p.featured = FEATURED_SET.has(p.id);
}

// 过滤 models.dev 原始结构，产出统一目录结构。
function filterCatalog(raw) {
  const providers = [];
  for (const [id, p] of Object.entries(raw || {})) {
    if (!COMPATIBLE_NPM.has(p.npm)) continue;
    // OpenRouter 是正经聚合，单独保留；其余套餐/中转/网关噪声剔除
    if (id !== "openrouter" && NOISE_RE.test(id)) continue;

    let base = String(p.api || "").trim();
    if (id === "openai" && base === "") base = "https://api.openai.com/v1";
    if (!base) continue;
    if (isLoopbackBase(base)) continue;
    base = base.replace(/\/+$/, "");

    const models = [];
    for (const [mid, m] of Object.entries(p.models || {})) {
      let modalities = m.modalities?.input;
      if (!modalities || !modalities.length) modalities = ["text"];
      models.push({
        id: mid,
        name: String(m.name || "").trim(),
        reasoning: !!m.reasoning,
        modalities,
      });
    }
    if (!models.length) continue;

    providers.push({
      id,
      name: String(p.name || "").trim(),
      baseUrl: base,
      featured: false,
      models,
    });
  }
  applyFeatured(providers);
  return providers;
}

// 在线拉取 models.dev 并过滤。
async function fetchRemoteCatalog() {
  const resp = await fetch(CATALOG_URL, { headers: { Accept: "application/json" } });
  if (!resp.ok) throw new Error("models.dev 返回状态 " + resp.status);
  const raw = await resp.json();
  const providers = filterCatalog(raw);
  if (!providers.length) throw new Error("目录解析结果为空");
  return providers;
}

// 读取快照：优先 KV，其次静态兜底文件；都没有则返回空目录。
async function readSnapshot(env) {
  if (env.CATALOG_CACHE) {
    const cached = await env.CATALOG_CACHE.get(CATALOG_KEY);
    if (cached) {
      try {
        const s = JSON.parse(cached);
        if (Array.isArray(s.providers) && s.providers.length) {
          return { ...s, providers: stripLoopback(s.providers), source: "kv" };
        }
      } catch {
        // 缓存损坏，落到兜底
      }
    }
  }

  if (env.ASSETS) {
    try {
      // ASSETS.fetch 需完整 URL（host 任意，仅匹配 pathname），纯路径字符串会构造 URL 失败。
      const res = await env.ASSETS.fetch(new Request("https://assets.local" + FALLBACK_PATH));
      if (res.ok) {
        const s = await res.json();
        if (Array.isArray(s.providers) && s.providers.length) {
          return { ...s, providers: stripLoopback(s.providers), source: "fallback" };
        }
      }
    } catch {
      // 兜底读取失败，返回空目录
    }
  }

  return { providers: [], updatedAt: "", source: "empty" };
}

// 手动刷新：在线拉取成功写回 KV；失败抛错，由调用方保留旧快照。
async function refreshCatalog(env) {
  const providers = await fetchRemoteCatalog();
  const snap = { updatedAt: new Date().toISOString(), providers };
  if (env.CATALOG_CACHE) {
    await env.CATALOG_CACHE.put(CATALOG_KEY, JSON.stringify(snap));
  }
  return { ...snap, source: "kv" };
}

// 判断快照是否已超过 TTL（仅供提示，不自动在线刷新）。
function isStale(updatedAt) {
  if (!updatedAt) return true;
  const t = new Date(updatedAt).getTime();
  if (Number.isNaN(t)) return true;
  return Date.now() - t > SNAPSHOT_TTL_MS;
}

// ISO 时间格式化为 "YYYY-MM-DD HH:mm"，与旧版界面对齐。
function fmtUpdatedAt(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export {
  CATALOG_KEY,
  SNAPSHOT_TTL_MS,
  filterCatalog,
  fetchRemoteCatalog,
  readSnapshot,
  refreshCatalog,
  isStale,
  fmtUpdatedAt,
  isLoopbackBase,
  stripLoopback,
};
