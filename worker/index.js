// Worker 入口：分发 /api/* 到对应处理函数，其余请求交静态资产（env.ASSETS）兜底。
import { handleProviders, handleRefresh } from "./providers.js";
import { handleChat } from "./chat.js";
import { handleModels } from "./models.js";

function jsonError(status, msg) {
  return new Response(JSON.stringify({ error: msg }), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      const path = url.pathname;

      switch (path) {
        case "/api/providers":
          if (request.method === "GET") return handleProviders(env);
          break;
        case "/api/providers/refresh":
          if (request.method === "POST") return handleRefresh(env);
          break;
        case "/api/chat":
          if (request.method === "POST") return handleChat(request);
          break;
        case "/api/models":
          if (request.method === "POST") return handleModels(request);
          break;
      }

      // 非 API 请求：静态站点（含 SPA 回退）。
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return new Response("Not Found", { status: 404 });
    } catch (err) {
      // 全局兜底：任何未预期异常返回 JSON 错误，避免裸 1101 白屏。
      return jsonError(500, err?.message || "Internal error");
    }
  },
};
