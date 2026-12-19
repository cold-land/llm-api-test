// 目录查询与手动刷新接口。
import { readSnapshot, refreshCatalog, fmtUpdatedAt, isStale } from "./catalog.js";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

// GET /api/providers —— 返回当前目录快照与状态。
async function handleProviders(env) {
  const snap = await readSnapshot(env);

  let state, message;
  if (snap.source === "kv") {
    state = "online";
    message = isStale(snap.updatedAt) ? "已加载（缓存偏旧，可点刷新）" : "已加载";
  } else if (snap.providers.length) {
    state = "cached";
    message = "本地缓存";
  } else {
    state = "loading";
    message = "暂无目录，等待在线更新";
  }

  return jsonResponse({
    state,
    count: snap.providers.length,
    updatedAt: fmtUpdatedAt(snap.updatedAt),
    message,
    providers: snap.providers,
  });
}

// POST /api/providers/refresh —— 手动在线拉取目录并写回 KV；成功回传在线目录，失败保留旧快照。
async function handleRefresh(env) {
  try {
    const snap = await refreshCatalog(env);
    return jsonResponse({
      ok: true,
      state: "online",
      count: snap.providers.length,
      updatedAt: fmtUpdatedAt(snap.updatedAt),
      providers: snap.providers,
    });
  } catch (err) {
    return jsonResponse({ ok: false, message: err?.message || "目录刷新失败" }, 502);
  }
}

export { handleProviders, handleRefresh };
