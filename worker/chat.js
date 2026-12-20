// 对话代理：转发 OpenAI 兼容 /chat/completions，流式逐块透传，非流式归一为 SSE 帧。
// 不复刻本地串行锁：Workers 多实例不做全局串行，测试工具允许并发。

const MAX_ERROR_BODY = 1 << 20; // 1MB，错误响应体上限

function jsonError(status, msg) {
  return new Response(
    JSON.stringify({ upstream_status: status, error: msg }),
    { status, headers: { "Content-Type": "application/json; charset=utf-8" } }
  );
}

// 清理粘贴带入的多余空白、引号与 Bearer 前缀，避免双重前缀导致 401。
function normalizeKey(k) {
  k = String(k || "").trim();
  k = k.replace(/^["']|["']$/g, "");
  const lower = k.toLowerCase();
  if (lower.startsWith("bearer ")) {
    k = k.slice(7).trim();
    k = k.replace(/^["']|["']$/g, "");
  }
  return k.trim();
}

function normalizeBase(base) {
  return String(base || "").trim().replace(/\/+$/, "");
}

function isValidBase(base) {
  return base.startsWith("http://") || base.startsWith("https://");
}

// 从上游响应头提取请求 ID，映射到响应 X-Request-Id（取不到则不设置）。
function pickRequestId(headers) {
  const candidates = ["x-request-id", "x-openai-request-id", "x-tt-logid"];
  for (const h of candidates) {
    const rid = headers.get(h);
    if (rid) return rid;
  }
  return null;
}

async function handleChat(request) {
  let req;
  try {
    req = await request.json();
  } catch (err) {
    return jsonError(400, "请求体不是合法 JSON: " + err.message);
  }

  const key = normalizeKey(req.key);
  if (!key) return jsonError(400, "请先填写 API Key");

  const model = String(req.model || "").trim();
  if (!model) return jsonError(400, "请选择或填写模型编码");

  const base = normalizeBase(req.base);
  if (!base) return jsonError(400, "请填写接口 Base URL");
  if (!isValidBase(base)) return jsonError(400, "Base URL 必须以 http:// 或 https:// 开头");

  const messages = Array.isArray(req.messages) ? req.messages : [];
  const stream = req.stream !== false;
  const body = { model, messages, stream };
  if (stream) body.stream_options = { include_usage: true };
  if (typeof req.temperature === "number" && req.temperature > 0) {
    body.temperature = req.temperature;
  }
  if (req.thinking != null) body.thinking = req.thinking;

  // 合并前端额外 body 字段（表单/原始 JSON），不覆盖核心字段
  const RESERVED_BODY = new Set(["model", "messages", "stream", "thinking", "temperature", "key", "base"]);
  const extraBody = (req.extraBody && typeof req.extraBody === "object") ? req.extraBody : {};
  for (const [k, v] of Object.entries(extraBody)) {
    if (RESERVED_BODY.has(k)) continue;
    if (!(k in body)) body[k] = v;
  }

  // 自定义请求头：屏蔽受限 / 安全相关头，避免覆盖鉴权与传输控制
  const BLOCKED_HDR = new Set([
    "host", "content-length", "authorization", "content-type", "accept",
    "connection", "transfer-encoding", "accept-encoding", "cookie", "referer",
    "origin", "upgrade", "via", "sec-websocket", "sec-fetch-mode",
    "sec-fetch-site", "sec-fetch-dest", "sec-ch-ua",
  ]);
  const upstreamHeaders = {
    Authorization: "Bearer " + key,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  for (const h of (Array.isArray(req.extraHeaders) ? req.extraHeaders : [])) {
    const n = String(h?.name || "").trim();
    if (!n) continue;
    if (BLOCKED_HDR.has(n.toLowerCase())) continue;
    upstreamHeaders[n] = String(h?.value ?? "");
  }

  let upstream;
  try {
    upstream = await fetch(base + "/chat/completions", {
      method: "POST",
      headers: upstreamHeaders,
      body: JSON.stringify(body),
    });
  } catch (err) {
    return jsonError(502, "网络请求失败: " + err.message);
  }

  if (!upstream.ok) {
    let data = await upstream.text();
    if (data.length > MAX_ERROR_BODY) data = data.slice(0, MAX_ERROR_BODY);
    return jsonError(upstream.status, data || upstream.statusText);
  }

  // 响应头：Content-Type 透传，兜底 SSE；Cache-Control 禁缓存；请求 ID 透传。
  const headers = new Headers();
  const ct = upstream.headers.get("Content-Type");
  headers.set("Content-Type", ct || "text/event-stream; charset=utf-8");
  headers.set("Cache-Control", "no-cache");
  const rid = pickRequestId(upstream.headers);
  if (rid) headers.set("X-Request-Id", rid);

  // 流式：直接把上游响应体作为 SSE 流透传，由运行时回压。
  if (stream) {
    return new Response(upstream.body, { status: upstream.status, headers });
  }

  // 非流式：把整条 message 原样归一成一条 delta chunk，包成 SSE 帧，复用前端流式解析链路。
  let up;
  try {
    up = await upstream.json();
  } catch (err) {
    return jsonError(502, "解析非流式响应失败: " + err.message);
  }

  const msg = up.choices?.[0]?.message ?? {};
  const chunk = { model: up.model, choices: [{ delta: msg }] };
  if (up.usage) chunk.usage = up.usage;
  const payload = JSON.stringify(chunk);
  const sse = `data: ${payload}\n\ndata: [DONE]\n\n`;
  return new Response(sse, { status: 200, headers });
}

export { handleChat, normalizeKey };
