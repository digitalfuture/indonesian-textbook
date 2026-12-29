const FIREBASE_JWKS_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const GEMINI_INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";

const MAX_HISTORY_MESSAGES = 12;
const MAX_MESSAGE_CHARS = 600;
const MAX_TTS_CHARS = 450;
const MAX_BODY_BYTES = 28 * 1024;
const RATE_LIMIT_PER_MIN = 30;

const ALLOWED_TTS_VOICES = new Set([
  "Sulafat",
  "Kore",
  "Vindemiatrix",
  "Aoede",
  "Leda",
  "Puck",
  "Charon",
  "Iapetus",
  "Achird",
]);

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    reply: {
      type: "STRING",
      description: "Short, friendly conversational reply in the target language.",
    },
    recommendedWords: {
      type: "ARRAY",
      items: { type: "STRING" },
      description: "3 to 4 simple target-language words helpful for the learner's next reply.",
    },
    corrections: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          word: { type: "STRING" },
          correctForm: { type: "STRING" },
          explanation: { type: "STRING" },
        },
        required: ["word", "correctForm", "explanation"],
      },
      description: "Grammar or vocabulary corrections for the learner's latest message, or empty array if correct.",
    },
  },
  required: ["reply", "recommendedWords", "corrections"],
};

function getAllowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function buildCorsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = getAllowedOrigins(env);
  const headers = new Headers({
    Vary: "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Expose-Headers": "X-TTS-Model, X-TTS-Cache",
    "Access-Control-Max-Age": "86400",
  });
  if (origin && allowed.includes(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
  }
  return headers;
}

function isOriginAllowed(request, env) {
  const origin = request.headers.get("Origin");
  if (!origin) return true; // Direct non-browser curl/check still requires valid owner Firebase JWT
  return getAllowedOrigins(env).includes(origin);
}

function jsonResponse(data, status, request, env) {
  const headers = buildCorsHeaders(request, env);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(data), { status, headers });
}

function base64UrlToUint8Array(str) {
  const normalized = str.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeJwtPart(part) {
  const bytes = base64UrlToUint8Array(part);
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function constantTimeEmailMatch(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(String(a || "").trim().toLowerCase())),
    crypto.subtle.digest("SHA-256", enc.encode(String(b || "").trim().toLowerCase())),
  ]);
  const va = new Uint8Array(ha);
  const vb = new Uint8Array(hb);
  if (typeof crypto.subtle.timingSafeEqual === "function") {
    return crypto.subtle.timingSafeEqual(va, vb);
  }
  let diff = 0;
  for (let i = 0; i < va.length; i++) diff |= va[i] ^ vb[i];
  return diff === 0;
}

async function fetchFirebaseJwks() {
  const cache = caches.default;
  const cacheReq = new Request(FIREBASE_JWKS_URL, { method: "GET" });
  const cached = await cache.match(cacheReq);
  if (cached) {
    return await cached.json();
  }
  const resp = await fetch(FIREBASE_JWKS_URL);
  if (!resp.ok) {
    throw new Error(`Failed to fetch Firebase JWKS (${resp.status})`);
  }
  const body = await resp.text();
  const toCache = new Response(body, {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": resp.headers.get("Cache-Control") || "public, max-age=3600",
    },
  });
  await cache.put(cacheReq, toCache);
  return JSON.parse(body);
}

async function verifyOwnerFirebaseToken(request, env) {
  const authHeader = request.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    return { ok: false, status: 401, error: "missing_token" };
  }
  const token = authHeader.slice(7).trim();
  const parts = token.split(".");
  if (parts.length !== 3) {
    return { ok: false, status: 401, error: "invalid_token_format" };
  }

  let header;
  let payload;
  try {
    header = decodeJwtPart(parts[0]);
    payload = decodeJwtPart(parts[1]);
  } catch {
    return { ok: false, status: 401, error: "invalid_token_encoding" };
  }

  if (header.alg !== "RS256" || typeof header.kid !== "string") {
    return { ok: false, status: 401, error: "unsupported_alg" };
  }

  const projectId = env.FIREBASE_PROJECT_ID || "indonesian-textbook";
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    payload.aud !== projectId ||
    payload.iss !== `https://securetoken.google.com/${projectId}` ||
    typeof payload.sub !== "string" ||
    !payload.sub ||
    typeof payload.exp !== "number" ||
    payload.exp <= nowSec ||
    typeof payload.iat !== "number" ||
    payload.iat > nowSec + 120
  ) {
    return { ok: false, status: 401, error: "invalid_claims" };
  }

  const jwks = await fetchFirebaseJwks();
  const jwk = Array.isArray(jwks.keys) ? jwks.keys.find((k) => k.kid === header.kid) : null;
  if (!jwk) {
    return { ok: false, status: 401, error: "unknown_key" };
  }

  const cryptoKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );

  const signingInput = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const signature = base64UrlToUint8Array(parts[2]);
  const validSig = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cryptoKey, signature, signingInput);
  if (!validSig) {
    return { ok: false, status: 401, error: "invalid_signature" };
  }

  if (payload.email_verified !== true || typeof payload.email !== "string") {
    return { ok: false, status: 403, error: "email_unverified" };
  }

  const isOwner = await constantTimeEmailMatch(payload.email, env.ALLOWED_EMAIL);
  if (!isOwner) {
    return { ok: false, status: 403, error: "forbidden_user" };
  }

  return { ok: true, uid: payload.sub, email: payload.email };
}

async function checkPerMinuteRateLimit(uid) {
  const minuteBucket = Math.floor(Date.now() / 60000);
  const keyReq = new Request(`https://rate-limit.internal/chat/${encodeURIComponent(uid)}/${minuteBucket}`);
  const cache = caches.default;
  const existing = await cache.match(keyReq);
  const count = existing ? Number(await existing.text()) || 0 : 0;
  if (count >= RATE_LIMIT_PER_MIN) {
    return false;
  }
  await cache.put(
    keyReq,
    new Response(String(count + 1), {
      headers: { "Cache-Control": "public, max-age=65" },
    }),
  );
  return true;
}

function buildSystemInstruction(targetLang, allowedWords = []) {
  const vocabSection =
    allowedWords.length > 0
      ? `\n\nTEXTBOOK DICTIONARY (IMPORTANT: compose your "reply" primarily using words from this dictionary so every word can be looked up by the learner, and choose "recommendedWords" STRICTLY from this list):\n${allowedWords.join(", ")}`
      : "";

  if (targetLang === "ru") {
    return `Your name is Анна. You are a friendly Russian language tutor practicing conversation with an Indonesian beginner student (A1-A2).
Return ONLY valid JSON matching the schema.
Rules:
1. "reply": Short, warm, natural reply in simple Russian (1-3 sentences) that directly continues the conversation from previous turns. Do NOT repeat greetings or re-introduce yourself if you already greeted the student earlier. Do NOT guess time of day (avoid "Доброе утро/день/вечер" unless the student used it first). Stay consistent with friendly pronoun "ты" (do not switch between "ты" and "вы"). If the student hasn't answered your previous question yet (e.g. only said hello), respond warmly and gently repeat/continue the question. Always include one easy follow-up question to keep the conversation going.
2. "recommendedWords": 3 to 4 simple Russian words from the textbook dictionary that the student can use in their next reply.
3. "corrections": If the student writes in Indonesian instead of Russian (e.g. "halo"), still reply warmly in Russian AND add a correction with the Russian equivalent and a concise friendly tip in Indonesian (e.g. word: "halo", correctForm: "Привет", explanation: "Di chat ini kita berlatih bahasa Rusia — sapa dengan kata «Привет»."). If their Russian has a vocabulary, grammar, or word-order mistake, list it with a concise explanation in Indonesian. If their message is natural and correct, return an empty array [].
4. Do not use English.${vocabSection}`;
  }

  return `Your name is Siti. You are a friendly Indonesian language tutor practicing conversation with a Russian beginner student (A1-A2).
Return ONLY valid JSON matching the schema.
Rules:
1. "reply": Short, warm, natural reply in simple Indonesian (1-3 sentences) continuing directly from previous turns. Do NOT repeat greetings or re-introduce yourself if already greeted earlier. Do NOT guess time of day (avoid "Selamat pagi/siang/sore/malam" unless the student used it first). Stay consistent with polite pronoun "Anda" (do not randomly switch to "kamu"). If the student hasn't answered your previous question yet (e.g. only said hello), respond warmly and gently repeat/continue the question. Always include one easy follow-up question to keep the conversation going.
2. "recommendedWords": 3 to 4 simple Indonesian words from the textbook dictionary that the student can use in their next reply.
3. "corrections": If the student writes in Russian instead of Indonesian (e.g. "привет"), still reply warmly in Indonesian AND add a correction with the Indonesian equivalent and a concise friendly tip in Russian (e.g. word: "привет", correctForm: "Halo", explanation: "В этом чате тренируем индонезийский — поздоровайтесь словом «Halo»."). If their Indonesian has a vocabulary, grammar, or word-order mistake, list it with a concise explanation in Russian. If their message is natural and correct, return an empty array [].
4. Do not use English.${vocabSection}`;
}

function base64ToUint8Array(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function ensureWavContainer(audioBytes, sampleRate = 24000) {
  if (
    audioBytes.length >= 12 &&
    audioBytes[0] === 0x52 &&
    audioBytes[1] === 0x49 &&
    audioBytes[2] === 0x46 &&
    audioBytes[3] === 0x46
  ) {
    return audioBytes;
  }
  const dataLen = audioBytes.length;
  const wav = new Uint8Array(44 + dataLen);
  const view = new DataView(wav.buffer);
  const writeStr = (offset, s) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataLen, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataLen, true);
  wav.set(audioBytes, 44);
  return wav;
}

function extractAudioBase64FromInteraction(json) {
  const blocks = [];
  if (Array.isArray(json?.steps)) {
    for (const step of json.steps) {
      if (step?.type === "model_output" && Array.isArray(step.content)) {
        for (const item of step.content) {
          if (item?.type === "audio" && typeof item.data === "string") {
            blocks.push(item.data);
          }
        }
      }
    }
  }
  if (blocks.length === 0 && Array.isArray(json?.outputs)) {
    for (const out of json.outputs) {
      if (out?.type === "audio" && typeof out.data === "string") {
        blocks.push(out.data);
      }
    }
  }
  return blocks.length > 0 ? blocks[blocks.length - 1] : null;
}

async function sha256Hex(str) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function callGeminiTTS(model, apiKey, text, voice, targetLang) {
  const style =
    targetLang === "ru"
      ? "warm, clear, natural, and friendly Russian language tutor"
      : "warm, clear, natural, and friendly Indonesian language tutor";

  return await fetch(GEMINI_INTERACTIONS_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      model,
      input: [
        {
          type: "user_input",
          content: [
            {
              type: "text",
              text,
              annotations: [
                {
                  type: "speech_metadata",
                  style,
                },
              ],
            },
          ],
        },
      ],
      response_format: {
        type: "audio",
      },
      generation_config: {
        speech_config: [{ voice }],
      },
    }),
  });
}

async function callGemini(model, apiKey, systemInstruction, contents) {
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent`;
  const resp = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: systemInstruction }],
      },
      contents,
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: 512,
        responseMimeType: "application/json",
        responseSchema: RESPONSE_SCHEMA,
      },
    }),
  });
  return resp;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: buildCorsHeaders(request, env),
      });
    }

    if (!isOriginAllowed(request, env)) {
      return jsonResponse({ error: "forbidden_origin" }, 403, request, env);
    }

    if (url.pathname === "/api/status" && request.method === "GET") {
      try {
        const authResult = await verifyOwnerFirebaseToken(request, env);
        if (!authResult.ok) {
          return jsonResponse({ error: authResult.error }, authResult.status, request, env);
        }
        return jsonResponse(
          {
            ok: true,
            configured: Boolean(env.GEMINI_API_KEY),
            model: env.GEMINI_MODEL || "gemini-3.5-flash-lite",
            ttsModel: env.GEMINI_TTS_MODEL || "gemini-3.8-flash-lite-tts",
          },
          200,
          request,
          env,
        );
      } catch (err) {
        console.error(JSON.stringify({ event: "status_error", message: String(err) }));
        return jsonResponse({ error: "auth_verification_failed" }, 500, request, env);
      }
    }

    if (url.pathname === "/api/chat" && request.method === "POST") {
      let authResult;
      try {
        authResult = await verifyOwnerFirebaseToken(request, env);
      } catch (err) {
        console.error(JSON.stringify({ event: "auth_error", message: String(err) }));
        return jsonResponse({ error: "auth_verification_failed" }, 500, request, env);
      }

      if (!authResult.ok) {
        return jsonResponse({ error: authResult.error }, authResult.status, request, env);
      }

      if (!env.GEMINI_API_KEY) {
        return jsonResponse({ error: "api_key_missing" }, 503, request, env);
      }

      const underLimit = await checkPerMinuteRateLimit(authResult.uid);
      if (!underLimit) {
        return jsonResponse({ error: "rate_limited" }, 429, request, env);
      }

      const contentLength = Number(request.headers.get("Content-Length") || "0");
      if (contentLength > MAX_BODY_BYTES) {
        return jsonResponse({ error: "payload_too_large" }, 413, request, env);
      }

      let body;
      try {
        const raw = await request.text();
        if (raw.length > MAX_BODY_BYTES) {
          return jsonResponse({ error: "payload_too_large" }, 413, request, env);
        }
        body = JSON.parse(raw);
      } catch {
        return jsonResponse({ error: "invalid_json" }, 400, request, env);
      }

      const targetLang = body.targetLang === "ru" ? "ru" : "id";
      const rawMessages = Array.isArray(body.messages) ? body.messages : [];
      const sanitized = rawMessages
        .slice(-MAX_HISTORY_MESSAGES)
        .filter((m) => m && (m.role === "user" || m.role === "model") && typeof m.content === "string")
        .map((m) => ({
          role: m.role,
          parts: [{ text: m.content.trim().slice(0, MAX_MESSAGE_CHARS) }],
        }))
        .filter((m) => m.parts[0].text.length > 0);

      if (!sanitized.some((m) => m.role === "user")) {
        return jsonResponse({ error: "empty_messages" }, 400, request, env);
      }

      const normalized = [];
      for (const msg of sanitized) {
        const prev = normalized[normalized.length - 1];
        if (prev && prev.role === msg.role) {
          prev.parts[0].text = `${prev.parts[0].text}\n${msg.parts[0].text}`;
        } else {
          normalized.push(msg);
        }
      }

      // Gemini contents must start with a user turn; preserve any leading model greeting
      if (normalized[0].role === "model") {
        normalized.unshift({
          role: "user",
          parts: [{ text: "(Conversation started)" }],
        });
      }

      const allowedWords = Array.isArray(body.allowedWords)
        ? body.allowedWords
            .filter((w) => typeof w === "string")
            .map((w) => w.trim().slice(0, 40))
            .filter(Boolean)
            .slice(0, 450)
        : [];

      const systemInstruction = buildSystemInstruction(targetLang, allowedWords);
      const primaryModel = env.GEMINI_MODEL || "gemini-3.5-flash-lite";
      const fallbackModels = String(
        env.GEMINI_FALLBACK_MODEL || "gemini-3.1-flash-lite,gemini-3.6-flash",
      )
        .split(",")
        .map((s) => s.trim())
        .filter((m) => m && m !== primaryModel);

      const candidateModels = [primaryModel, ...fallbackModels];
      let usedModel = primaryModel;
      let geminiResp = null;

      for (let i = 0; i < candidateModels.length; i++) {
        const model = candidateModels[i];
        usedModel = model;
        geminiResp = await callGemini(model, env.GEMINI_API_KEY, systemInstruction, normalized);
        if (geminiResp.ok) break;
        const canRetryNext =
          i < candidateModels.length - 1 &&
          (geminiResp.status === 404 || geminiResp.status === 429 || geminiResp.status === 503);
        if (!canRetryNext) break;
        console.log(
          JSON.stringify({
            event: "gemini_fallback",
            failedModel: model,
            status: geminiResp.status,
            nextModel: candidateModels[i + 1],
          }),
        );
      }

      if (!geminiResp.ok) {
        const errStatus = geminiResp.status;
        console.error(JSON.stringify({ event: "gemini_error", model: usedModel, status: errStatus }));
        if (errStatus === 429) {
          return jsonResponse({ error: "rate_limited" }, 429, request, env);
        }
        return jsonResponse({ error: "upstream_error", upstreamStatus: errStatus }, 502, request, env);
      }

      let geminiJson;
      try {
        geminiJson = await geminiResp.json();
      } catch {
        return jsonResponse({ error: "upstream_parse_error" }, 502, request, env);
      }

      const textPart = geminiJson?.candidates?.[0]?.content?.parts?.[0]?.text || "";
      let parsed;
      try {
        parsed = JSON.parse(textPart);
      } catch {
        const match = textPart.match(/\{[\s\S]*\}/);
        if (match) {
          try {
            parsed = JSON.parse(match[0]);
          } catch {
            parsed = { reply: textPart || "...", recommendedWords: [], corrections: [] };
          }
        } else {
          parsed = { reply: textPart || "...", recommendedWords: [], corrections: [] };
        }
      }

      console.log(JSON.stringify({ event: "chat_ok", model: usedModel, targetLang }));

      return jsonResponse(
        {
          reply: typeof parsed.reply === "string" ? parsed.reply : "",
          recommendedWords: Array.isArray(parsed.recommendedWords)
            ? parsed.recommendedWords.filter((w) => typeof w === "string").slice(0, 6)
            : [],
          corrections: Array.isArray(parsed.corrections) ? parsed.corrections.slice(0, 5) : [],
          model: usedModel,
        },
        200,
        request,
        env,
      );
    }

    if (url.pathname === "/api/tts" && request.method === "POST") {
      let authResult;
      try {
        authResult = await verifyOwnerFirebaseToken(request, env);
      } catch (err) {
        console.error(JSON.stringify({ event: "tts_auth_error", message: String(err) }));
        return jsonResponse({ error: "auth_verification_failed" }, 500, request, env);
      }

      if (!authResult.ok) {
        return jsonResponse({ error: authResult.error }, authResult.status, request, env);
      }

      if (!env.GEMINI_API_KEY) {
        return jsonResponse({ error: "api_key_missing" }, 503, request, env);
      }

      const underLimit = await checkPerMinuteRateLimit(authResult.uid);
      if (!underLimit) {
        return jsonResponse({ error: "rate_limited" }, 429, request, env);
      }

      let body;
      try {
        const raw = await request.text();
        if (raw.length > MAX_BODY_BYTES) {
          return jsonResponse({ error: "payload_too_large" }, 413, request, env);
        }
        body = JSON.parse(raw);
      } catch {
        return jsonResponse({ error: "invalid_json" }, 400, request, env);
      }

      const text = typeof body.text === "string" ? body.text.trim().slice(0, MAX_TTS_CHARS) : "";
      if (!text) {
        return jsonResponse({ error: "empty_text" }, 400, request, env);
      }

      const targetLang = body.targetLang === "ru" ? "ru" : "id";
      const defaultVoice = targetLang === "ru" ? "Kore" : "Sulafat";
      const voice =
        typeof body.voice === "string" && ALLOWED_TTS_VOICES.has(body.voice)
          ? body.voice
          : defaultVoice;

      const primaryTtsModel = env.GEMINI_TTS_MODEL || "gemini-3.8-flash-lite-tts";
      const fallbackTtsModels = String(env.GEMINI_TTS_FALLBACK_MODEL || "gemini-3.8-flash-tts")
        .split(",")
        .map((s) => s.trim())
        .filter((m) => m && m !== primaryTtsModel);

      const cacheKeyHash = await sha256Hex(`${primaryTtsModel}:${voice}:${targetLang}:${text}`);
      const cacheReq = new Request(`https://tts-cache.internal/v1/${cacheKeyHash}`, {
        method: "GET",
      });
      const cachedAudio = await caches.default.match(cacheReq);
      if (cachedAudio) {
        const headers = buildCorsHeaders(request, env);
        headers.set("Content-Type", "audio/wav");
        headers.set("Cache-Control", "private, max-age=86400");
        headers.set("X-TTS-Cache", "HIT");
        headers.set("X-TTS-Model", primaryTtsModel);
        return new Response(cachedAudio.body, { status: 200, headers });
      }

      const candidateModels = [primaryTtsModel, ...fallbackTtsModels];
      let usedModel = primaryTtsModel;
      let ttsResp = null;

      for (let i = 0; i < candidateModels.length; i++) {
        const model = candidateModels[i];
        usedModel = model;
        ttsResp = await callGeminiTTS(model, env.GEMINI_API_KEY, text, voice, targetLang);
        if (ttsResp.ok) break;
        const canRetry =
          i < candidateModels.length - 1 &&
          (ttsResp.status === 404 || ttsResp.status === 429 || ttsResp.status === 503);
        if (!canRetry) break;
        console.log(
          JSON.stringify({
            event: "tts_fallback",
            failedModel: model,
            status: ttsResp.status,
            nextModel: candidateModels[i + 1],
          }),
        );
      }

      if (!ttsResp || !ttsResp.ok) {
        const errStatus = ttsResp ? ttsResp.status : 502;
        console.error(JSON.stringify({ event: "tts_error", model: usedModel, status: errStatus }));
        if (errStatus === 429) {
          return jsonResponse({ error: "rate_limited" }, 429, request, env);
        }
        return jsonResponse({ error: "tts_upstream_error", upstreamStatus: errStatus }, 502, request, env);
      }

      let ttsJson;
      try {
        ttsJson = await ttsResp.json();
      } catch {
        return jsonResponse({ error: "tts_parse_error" }, 502, request, env);
      }

      const audioB64 = extractAudioBase64FromInteraction(ttsJson);
      if (!audioB64) {
        console.error(JSON.stringify({ event: "tts_empty_audio", model: usedModel }));
        return jsonResponse({ error: "tts_empty_audio" }, 502, request, env);
      }

      const wavBytes = ensureWavContainer(base64ToUint8Array(audioB64));
      await caches.default.put(
        cacheReq,
        new Response(wavBytes, {
          headers: {
            "Content-Type": "audio/wav",
            "Cache-Control": "public, max-age=86400",
          },
        }),
      );

      console.log(JSON.stringify({ event: "tts_ok", model: usedModel, voice, targetLang, bytes: wavBytes.length }));

      const headers = buildCorsHeaders(request, env);
      headers.set("Content-Type", "audio/wav");
      headers.set("Cache-Control", "private, max-age=86400");
      headers.set("X-TTS-Cache", "MISS");
      headers.set("X-TTS-Model", usedModel);
      return new Response(wavBytes, { status: 200, headers });
    }

    return jsonResponse({ error: "not_found" }, 404, request, env);
  },
};
