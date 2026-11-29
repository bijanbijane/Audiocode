// Temporary staging bootstrap used only to prove the isolated Worker -> D1 binding.
// Replace this entrypoint with src/index.ts through Wrangler once the staging
// deployment credential is available. It intentionally exposes no auth or write API.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/healthz") {
      try {
        const row = await env.DB.prepare("SELECT 1 AS ready").first();
        if (row?.ready !== 1) throw new Error("D1_READINESS_QUERY_FAILED");
        return Response.json(
          { service: "audiocode-backend-staging", status: "ok", database: "connected" },
          { headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } },
        );
      } catch {
        return Response.json(
          { service: "audiocode-backend-staging", status: "degraded", database: "unavailable" },
          { status: 503, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } },
        );
      }
    }
    return Response.json({ error: "NOT_FOUND" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  },
};
