// AI-tjeneren til lockinn.no.
// Nettsiden sender hit det brukeren ber om hjelp med. Denne Workeren legger på
// API-nøkkelen (som bare finnes her, som en hemmelighet i Cloudflare) og spør Claude.
import Anthropic from "@anthropic-ai/sdk";

const MODEL = "claude-haiku-5-5";
const ORIGINS = ["https://lockinn.no", "https://www.lockinn.no"];
const MAX_PROMPT = 120_000; // tegn
const MAX_IMAGES = 3;
const MAX_IMAGE_B64 = 5_000_000; // ca. 3,7 MB per bilde
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const MAX_PDF_B64 = 21_000_000; // ca. 15 MB PDF

const SYSTEM =
  "Du er AI-assistenten i studieappen Lockinn, som hjelper elever og studenter med skole, trening og lesing. " +
  "Svar på norsk bokmål med mindre brukeren skriver på et annet språk. Følg formatet oppgaven ber om.";
const SYSTEM_JSON = SYSTEM + " Svar bare med ett gyldig JSON-objekt, uten kodeblokk og uten tekst før eller etter.";

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    const allowed = ORIGINS.includes(origin) || (env.DEV_ORIGIN && origin === env.DEV_ORIGIN);
    const cors = {
      "Access-Control-Allow-Origin": allowed ? origin : ORIGINS[0],
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "content-type, authorization",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    };
    const reply = (body, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { ...cors, "content-type": "application/json; charset=utf-8" } });

    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (req.method === "GET") return reply({ ok: true, service: "lockinn-ai" });
    if (req.method !== "POST") return reply({ error: "Bare POST", code: "method" }, 405);
    if (!allowed) return reply({ error: "Ikke tillatt herfra", code: "forbidden" }, 403);

    // Høyst LIMIT forespørsler per minutt fra samme nettverk
    if (env.LIMIT) {
      const ip = req.headers.get("CF-Connecting-IP") || "ukjent";
      const { success } = await env.LIMIT.limit({ key: ip });
      if (!success) return reply({ error: "For mange forespørsler", code: "rate_limited" }, 429);
    }

    let body;
    try {
      body = await req.json();
    } catch {
      return reply({ error: "Ugyldig forespørsel", code: "bad_request" }, 400);
    }
    const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt) return reply({ error: "Tom forespørsel", code: "bad_request" }, 400);
    if (prompt.length > MAX_PROMPT) return reply({ error: "Teksten er for lang", code: "too_long" }, 413);

    const images = Array.isArray(body.images) ? body.images : [];
    if (images.length > MAX_IMAGES) return reply({ error: "For mange bilder", code: "too_many_images" }, 413);
    for (const im of images) {
      const pdf = im?.media_type === "application/pdf";
      if (!im || !(pdf || IMAGE_TYPES.includes(im.media_type)) || typeof im.data !== "string" || im.data.length > (pdf ? MAX_PDF_B64 : MAX_IMAGE_B64))
        return reply({ error: "Bildet kan ikke brukes", code: "bad_image" }, 400);
    }

    // Med innlogging (Supabase): krever innlogget bruker og teller dagskvoten
    if (env.SUPABASE_URL && env.SUPABASE_ANON_KEY) {
      const auth = req.headers.get("Authorization") || "";
      const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
      const login = () => reply({ error: "Logg inn for å bruke AI", code: "login_required" }, 401);
      if (!token) return login();
      let r;
      try {
        r = await fetch(env.SUPABASE_URL.replace(/\/+$/, "") + "/rest/v1/rpc/ai_take", {
          method: "POST",
          headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: "Bearer " + token, "content-type": "application/json" },
          body: JSON.stringify({ daily_limit: Number(env.AI_DAILY_LIMIT) || 40 }),
        });
      } catch {
        return reply({ error: "Fikk ikke sjekket innloggingen", code: "upstream" }, 502);
      }
      if (r.status === 401 || r.status === 403) return login();
      if (!r.ok) {
        console.error("Supabase-feil", r.status);
        return reply({ error: "Fikk ikke sjekket innloggingen", code: "upstream" }, 502);
      }
      const q = await r.json().catch(() => null);
      if (!q?.ok) {
        if (q?.reason === "daily_limit")
          return reply({ error: "Dagens AI-kvote er brukt opp", code: "daily_limit", limit: q.limit }, 429);
        return login();
      }
    }

    if (!env.ANTHROPIC_API_KEY) return reply({ error: "AI er ikke satt opp ennå", code: "not_configured" }, 503);
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1, ...(env.TEST_BASE_URL ? { baseURL: env.TEST_BASE_URL } : {}) });

    try {
      const msg = await client.messages.create({
        model: MODEL,
        max_tokens: 8000,
        system: body.json ? SYSTEM_JSON : SYSTEM,
        output_config: { effort: "low" },
        messages: [
          {
            role: "user",
            content: [
              ...images.map((im) =>
                im.media_type === "application/pdf"
                  ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: im.data } }
                  : { type: "image", source: { type: "base64", media_type: im.media_type, data: im.data } }
              ),
              { type: "text", text: prompt },
            ],
          },
        ],
      });
      if (msg.stop_reason === "refusal")
        return reply({ error: "Claude kan ikke hjelpe med akkurat dette", code: "refused" }, 422);
      const text = msg.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("");
      return reply({ text, truncated: msg.stop_reason === "max_tokens" });
    } catch (err) {
      if (err instanceof Anthropic.EnforcedSpendLimitReachedError)
        return reply({ error: "Månedens AI-kvote er brukt opp", code: "quota" }, 503);
      if (err instanceof Anthropic.RateLimitError) return reply({ error: "Travelt akkurat nå", code: "rate_limited" }, 429);
      if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError)
        return reply({ error: "AI-nøkkelen virker ikke", code: "not_configured" }, 503);
      if (err instanceof Anthropic.BadRequestError && images.length)
        return reply({ error: "Filen kunne ikke leses", code: "bad_image" }, 400);
      if (err instanceof Anthropic.APIConnectionError) return reply({ error: "Fikk ikke kontakt med Claude", code: "upstream" }, 502);
      if (err instanceof Anthropic.APIError) {
        if (err.status === 402 || err.type === "billing_error")
          return reply({ error: "AI-kreditten er brukt opp", code: "quota" }, 503);
        console.error("Claude-feil", err.status, err.type);
        return reply({ error: "Claude svarte med en feil", code: "upstream" }, 502);
      }
      console.error(err);
      return reply({ error: "Noe gikk galt", code: "server" }, 500);
    }
  },
};
