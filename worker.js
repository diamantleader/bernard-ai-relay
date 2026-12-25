// Relais Bernard SaaS AI : vérifie que l'utilisateur est connecté, puis interroge l'IA.
// Les clés secrètes ne sont PAS dans ce fichier : elles se règlent dans Cloudflare
// (Paramètres > Variables et secrets) : ANTHROPIC_API_KEY et, en secours, GEMINI_API_KEY.

const SITE = "https://diamantleader.github.io";
const SUPA_URL = "https://hbvbqouxnkoqvmkzaymj.supabase.co";
const SUPA_KEY = "sb_publishable_BsvWBH7IMGGi22KDmAbdWw_Y3T63uOl"; // clé publique, sans danger
const MAX_PROMPT = 6000;
const MAX_TOKENS = 4000;
const MODEL_A = "claude-haiku-5-5";
const MODELS_B = ["gemini-3.5-flash-lite", "gemini-3.6-flash", "gemini-3.8-flash"]; // essayés dans cet ordre, après GEMINI_MODEL s'il est défini

const SYSTEM = "Tu es l'assistant IA de la plateforme Bernard SaaS AI. Écris dans un français correct, naturel et précis : " +
  "orthographe et grammaire irréprochables, vocabulaire courant du métier, aucun mot inventé. Relis-toi avant de répondre. " +
  "Utilise des mots simples. Ne cite pas spontanément le nom de ton modèle ni de ton fournisseur. Ne prétends jamais être un humain.";

const REVIEW = "Corrige uniquement l'orthographe, la grammaire, la ponctuation et les mots incorrects du texte ci-dessous. " +
  "Ne change ni le sens, ni la structure, ni la mise en forme (titres, listes, gras, séparateurs). " +
  "Renvoie uniquement le texte corrigé, sans commentaire.\n\n";

function cors(origin) {
  return {
    "Access-Control-Allow-Origin": origin === SITE ? SITE : "null",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Content-Type": "application/json"
  };
}

function reply(obj, status, origin) {
  return new Response(JSON.stringify(obj), { status: status, headers: cors(origin) });
}

async function userIsValid(token) {
  try {
    const r = await fetch(SUPA_URL + "/auth/v1/user", {
      headers: { "apikey": SUPA_KEY, "Authorization": "Bearer " + token }
    });
    if (!r.ok) return false;
    const u = await r.json();
    return !!(u && u.id);
  } catch (e) {
    return false;
  }
}

async function askA(key, prompt, codes) {
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: MODEL_A, max_tokens: MAX_TOKENS, system: SYSTEM,
        messages: [{ role: "user", content: prompt }]
      })
    });
    if (!r.ok) { codes.push("1-" + r.status); return ""; }
    const d = await r.json();
    return (d.content || []).filter(function (b) { return b.type === "text"; })
      .map(function (b) { return b.text; }).join("\n");
  } catch (e) { codes.push("1-net"); return ""; }
}

function collectText(node, out) {
  if (!node) return;
  if (typeof node === "string") return;
  if (Array.isArray(node)) { node.forEach(function (n) { collectText(n, out); }); return; }
  if (typeof node === "object") {
    if (typeof node.text === "string") out.push(node.text);
    Object.keys(node).forEach(function (k) {
      if (k !== "text" && typeof node[k] === "object") collectText(node[k], out);
    });
  }
}

function readInteraction(d) {
  if (d && typeof d.output_text === "string" && d.output_text) return d.output_text;
  const out = [];
  const steps = (d && d.steps) || [];
  steps.forEach(function (s) {
    if (s && s.type === "model_output") collectText(s, out);
  });
  return out.join("\n");
}

async function askB(key, model, prompt, codes) {
  const headers = { "content-type": "application/json", "x-goog-api-key": key };
  // 1) nouvelle interface (Interactions)
  try {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
      method: "POST", headers: headers,
      body: JSON.stringify({
        model: model, input: prompt, system_instruction: SYSTEM,
        generation_config: { max_output_tokens: MAX_TOKENS }
      })
    });
    if (r.ok) {
      const t = readInteraction(await r.json());
      if (t) return t;
      codes.push("2-vide");
    } else {
      codes.push("2-" + r.status);
      // surcharge ou quota : l'autre interface échouerait pareil, on passe au modèle suivant
      if (r.status === 503 || r.status === 429 || r.status === 500) return "";
    }
  } catch (e) { codes.push("2-net"); }
  // 2) ancienne interface (generateContent)
  try {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent", {
      method: "POST", headers: headers,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: MAX_TOKENS }
      })
    });
    if (!r.ok) { codes.push("3-" + r.status); return ""; }
    const d = await r.json();
    const parts = (d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts) || [];
    const t = parts.map(function (p) { return p.text || ""; }).join("\n");
    if (!t) codes.push("3-vide");
    return t;
  } catch (e) { codes.push("3-net"); return ""; }
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors(origin) });
    }
    if (request.method !== "POST") return reply({ error: "Méthode non autorisée" }, 405, origin);
    if (origin !== SITE) return reply({ error: "Accès refusé" }, 403, origin);

    const auth = request.headers.get("Authorization") || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    if (!token || !(await userIsValid(token))) {
      return reply({ error: "Connexion requise" }, 401, origin);
    }

    if (!env.ANTHROPIC_API_KEY && !env.GEMINI_API_KEY) {
      return reply({ error: "L'IA n'est pas encore activée" }, 500, origin);
    }

    let prompt = "";
    let wantReview = false;
    try {
      const body = await request.json();
      prompt = String(body.prompt || "").trim();
      wantReview = body.review === true;
    } catch (e) {
      return reply({ error: "Demande illisible" }, 400, origin);
    }
    if (!prompt) return reply({ error: "Demande vide" }, 400, origin);
    if (prompt.length > MAX_PROMPT) return reply({ error: "Demande trop longue" }, 400, origin);

    const codes = [];
    let text = "";
    let who = null;
    if (env.ANTHROPIC_API_KEY) {
      text = await askA(env.ANTHROPIC_API_KEY, prompt, codes);
      if (text) who = { a: true };
    }
    if (!text && env.GEMINI_API_KEY) {
      const models = [];
      if (env.GEMINI_MODEL) models.push(env.GEMINI_MODEL);
      MODELS_B.forEach(function (m) { if (models.indexOf(m) < 0) models.push(m); });
      for (let i = 0; i < models.length && !text; i++) {
        text = await askB(env.GEMINI_API_KEY, models[i], prompt, codes);
        if (text) who = { model: models[i] };
      }
    }
    if (!text) {
      const ref = codes.length ? " (réf. " + codes.join(" ") + ")" : "";
      return reply({ error: "L'IA est indisponible pour le moment" + ref }, 502, origin);
    }
    // relecture automatique (textes seulement) : on garde l'original si le résultat semble anormal
    if (wantReview && who) {
      const rp = REVIEW + text;
      const fixed = who.a
        ? await askA(env.ANTHROPIC_API_KEY, rp, [])
        : await askB(env.GEMINI_API_KEY, who.model, rp, []);
      if (fixed && fixed.length >= text.length * 0.6 && fixed.length <= text.length * 1.4) text = fixed;
    }
    return reply({ text: text }, 200, origin);
  }
};
