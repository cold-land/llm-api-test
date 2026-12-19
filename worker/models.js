// 上游实时模型列表代理：转发 GET {base}/models，Key 可空（部分端点不鉴权）。
// 上游状态码与返回体原样透传，由前端解析 {data:[]} / {models:[]} / 纯数组 / 字符串数组。

const MAX_MODELS_BODY = 2 << 20; // 2MB

function jsonError(status, msg) {
  return new Response(
    JSON.stringify({ upstream_status: status, error: msg }),
    { status, headers: { "Content-Type": "application/json; charset=utf-8" } }
  );
}

function normalizeBase(base) {
  return String(base || "").trim().replace(/\/+$/, "");
}

function isValidBase(base) {
  return base.startsWith("http://") || base.startsWith("https://");
}

async function handleModels(request) {
  let req;
  try {
    req = await request.json();
  } catch (err) {
    return jsonError(400, "请求体不是合法 JSON: " + err.message);
  }

  const base = normalizeBase(req.base);
  if (!base) return jsonError(400, "请填写接口 Base URL");
  if (!isValidBase(base)) return jsonError(400, "Base URL 必须以 http:// 或 https:// 开头");

  const key = String(req.key || "").trim();
  const headers = { Accept: "application/json" };
  if (key) headers.Authorization = "Bearer " + key;

  let upstream;
  try {
    upstream = await fetch(base + "/models", { method: "GET", headers });
  } catch (err) {
    return jsonError(502, "网络请求失败: " + err.message);
  }

  let data = await upstream.text();
  if (data.length > MAX_MODELS_BODY) data = data.slice(0, MAX_MODELS_BODY);

  return new Response(data, {
    status: upstream.status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

export { handleModels };
