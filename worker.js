const SITE = "https://diamantleader.github.io";
const MODEL = "claude-haiku-5-5";
const MAX_PROMPT = 6000;
const MAX_TOKENS = 4000;

function cors(origin) {
  return {
    "Access-Control-Allow-Origin": origin === SITE ? SITE : "null",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Content-Type": "application/json"
  };
}
function reply(obj, status, origin) {
  return new Response(JSON.stringify(obj), { status: status, headers: cors(origin) });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors(origin) });
    }
    if (request.method !== "POST") return reply({ error: "Méthode non autorisée" }, 405, origin);
    if (origin !== SITE) return reply({ error: "Accès refusé" }, 403, origin);
    if (!env.ANTHROPIC_API_KEY) return reply({ error: "Clé de l'IA non configurée" }, 500, origin);

    let prompt = "";
    try {
      const body = await request.json();
      prompt = String(body.prompt || "").trim();
    } catch (e) {
      return reply({ error: "Demande illisible" }, 400, origin);
    }
    if (!prompt) return reply({ error: "Demande vide" }, 400, origin);
    if (prompt.length > MAX_PROMPT) return reply({ error: "Demande trop longue" }, 400, origin);

    try {
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": env.ANTHROPIC_API_KEY,
          "anthropic-version": "2023-06-01"
        },
        body: JSON.stringify({
          model: MODEL,
          max_tokens: MAX_TOKENS,
          messages: [{ role: "user", content: prompt }]
        })
      });
      const data = await r.json();
      if (!r.ok) return reply({ error: "L'IA est indisponible pour le moment" }, 502, origin);
      const text = (data.content || [])
        .filter(function (b) { return b.type === "text"; })
        .map(function (b) { return b.text; })
        .join("\n");
      if (!text) return reply({ error: "Réponse vide" }, 502, origin);
      return reply({ text: text }, 200, origin);
    } catch (e) {
      return reply({ error: "Erreur de connexion à l'IA" }, 502, origin);
    }
  }
};
};
