import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { dialoguesId, dialoguesRu } from "../src/data/dialogues.ts";
import { getCharacterVoice, resolveCharacterId } from "../src/utils/characters.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const OUT_ROOT = resolve(ROOT, "public", "audio", "dialogues");
const GEMINI_INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";
const DEFAULT_TTS_MODELS = ["gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"];
const MAX_RETRY_AFTER_MS = 90_000;

function parseArgs(argv) {
  const args = {
    dryRun: false,
    force: false,
    multiSpeaker: false,
    model: null,
    style: null,
    keepWav: null,
    delayMs: 4200,
    only: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") {
      args.dryRun = true;
    } else if (a === "--force") {
      args.force = true;
    } else if (a === "--multi-speaker") {
      args.multiSpeaker = true;
    } else if (a === "--model" && argv[i + 1]) {
      args.model = argv[++i];
    } else if (a.startsWith("--model=")) {
      args.model = a.slice(8);
    } else if (a === "--style" && argv[i + 1]) {
      args.style = argv[++i];
    } else if (a.startsWith("--style=")) {
      args.style = a.slice(8);
    } else if (a === "--keep-wav" && argv[i + 1]) {
      args.keepWav = argv[++i];
    } else if (a.startsWith("--keep-wav=")) {
      args.keepWav = a.slice(11);
    } else if (a === "--delay" && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (Number.isFinite(parsed) && parsed >= 0) args.delayMs = parsed;
    } else if (a.startsWith("--delay=")) {
      const parsed = Number(a.slice(8));
      if (Number.isFinite(parsed) && parsed >= 0) args.delayMs = parsed;
    } else if (a === "--only" && argv[i + 1]) {
      args.only = argv[++i];
    } else if (a.startsWith("--only=")) {
      args.only = a.slice(7);
    }
  }
  return args;
}

function getCandidateModels(preferredModel) {
  if (!preferredModel) return DEFAULT_TTS_MODELS;
  return [preferredModel, ...DEFAULT_TTS_MODELS.filter((m) => m !== preferredModel)];
}

function loadApiKey() {
  if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()) {
    return process.env.GEMINI_API_KEY.trim();
  }
  for (const filename of [".env.local", ".env"]) {
    const p = resolve(ROOT, filename);
    if (!existsSync(p)) continue;
    const raw = readFileSync(p, "utf-8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      if (key !== "GEMINI_API_KEY") continue;
      let val = trimmed.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (val) return val.trim();
    }
  }
  return "";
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

function getWavDurationSeconds(wavBytes) {
  if (wavBytes.length >= 44) {
    const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
    const byteRate = view.getUint32(28, true);
    if (byteRate > 0) {
      // Find 'data' chunk size if present
      let offset = 12;
      while (offset + 8 <= wavBytes.length) {
        const id = String.fromCharCode(
          wavBytes[offset],
          wavBytes[offset + 1],
          wavBytes[offset + 2],
          wavBytes[offset + 3],
        );
        const size = view.getUint32(offset + 4, true);
        if (id === "data") {
          return Math.min(size, wavBytes.length - offset - 8) / byteRate;
        }
        offset += 8 + size;
      }
      return (wavBytes.length - 44) / byteRate;
    }
  }
  return Math.max(0, (wavBytes.length - 44) / (24000 * 2));
}

function extractAudioBase64(json) {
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

function runFfmpeg(args, stdinBuffer = null) {
  return new Promise((resolvePromise, reject) => {
    const ff = spawn("ffmpeg", args, {
      stdio: [stdinBuffer ? "pipe" : "ignore", "ignore", "pipe"],
    });
    let stderr = "";
    ff.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    ff.on("error", (err) => reject(err));
    ff.on("close", (code) => {
      if (code === 0) resolvePromise(stderr);
      else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.trim()}`));
    });
    if (stdinBuffer) {
      ff.stdin.on("error", () => {
        // handled by close/stderr
      });
      ff.stdin.end(Buffer.from(stdinBuffer));
    }
  });
}

function encodeWavToMp3(wavBytes, tmpPath) {
  return runFfmpeg(
    [
      "-y",
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "wav",
      "-i",
      "pipe:0",
      "-codec:a",
      "libmp3lame",
      "-b:a",
      "64k",
      "-ac",
      "1",
      "-ar",
      "24000",
      tmpPath,
    ],
    wavBytes,
  );
}

function parseSilences(stderr, totalDuration) {
  const silences = [];
  let currentStart = null;
  for (const line of stderr.split(/\r?\n/)) {
    const startMatch = line.match(/silence_start:\s*([0-9.]+)/);
    if (startMatch) {
      currentStart = Number(startMatch[1]);
      continue;
    }
    const endMatch = line.match(
      /silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)/,
    );
    if (endMatch) {
      const end = Number(endMatch[1]);
      const duration = Number(endMatch[2]);
      const start = currentStart !== null ? currentStart : Math.max(0, end - duration);
      currentStart = null;
      silences.push({ start, end, duration });
    }
  }
  if (currentStart !== null) {
    silences.push({
      start: currentStart,
      end: totalDuration,
      duration: Math.max(0, totalDuration - currentStart),
    });
  }
  return silences;
}

async function detectSplitPoints(fullWavPath, totalDuration, lines) {
  const expectedLines = lines.length;
  const needed = expectedLines - 1;
  const charCounts = lines.map((l) => Math.max(1, l.text.length));
  const totalChars = charCounts.reduce((a, b) => a + b, 0);
  const expectedDurs = charCounts.map((c) => (c / totalChars) * totalDuration);

  const attempts = [
    { noise: "-35dB", d: 0.25 },
    { noise: "-32dB", d: 0.20 },
  ];

  let lastCount = 0;
  for (const cfg of attempts) {
    const stderr = await runFfmpeg([
      "-hide_banner",
      "-i",
      fullWavPath,
      "-af",
      `silencedetect=noise=${cfg.noise}:d=${cfg.d}`,
      "-f",
      "null",
      "-",
    ]);
    const silences = parseSilences(stderr, totalDuration)
      .filter((s) => s.start > 0.35 && s.end < totalDuration - 0.35)
      .sort((a, b) => a.start - b.start);
    lastCount = silences.length;
    if (silences.length < needed) continue;

    // DP alignment: pick `needed` ordered silences minimizing proportional duration error
    // with a slight preference for longer pauses (likely turn boundaries).
    const M = silences.length;
    const mid = silences.map((s) => (s.start + s.end) / 2);
    const segCost = (lineIdx, startT, endT) => {
      const actual = endT - startT;
      if (actual < 0.7) return 1e9;
      const diff = actual - expectedDurs[lineIdx];
      return (diff * diff) / Math.max(1, expectedDurs[lineIdx]);
    };

    const INF = 1e18;
    const dp = Array.from({ length: needed }, () => Array(M).fill(INF));
    const prev = Array.from({ length: needed }, () => Array(M).fill(-1));

    for (let j = 0; j < M; j++) {
      dp[0][j] = segCost(0, 0, mid[j]) - 0.15 * silences[j].duration;
    }

    for (let k = 1; k < needed; k++) {
      for (let j = k; j < M; j++) {
        for (let p = k - 1; p < j; p++) {
          const cand = dp[k - 1][p] + segCost(k, mid[p], mid[j]) - 0.15 * silences[j].duration;
          if (cand < dp[k][j]) {
            dp[k][j] = cand;
            prev[k][j] = p;
          }
        }
      }
    }

    let bestEnd = -1;
    let bestTotal = INF;
    for (let j = needed - 1; j < M; j++) {
      const total = dp[needed - 1][j] + segCost(expectedLines - 1, mid[j], totalDuration);
      if (total < bestTotal) {
        bestTotal = total;
        bestEnd = j;
      }
    }

    if (bestEnd === -1 || bestTotal >= 1e8) continue;

    const chosenIdx = Array(needed);
    let cur = bestEnd;
    for (let k = needed - 1; k >= 0; k--) {
      chosenIdx[k] = cur;
      cur = prev[k][cur];
    }
    const selected = chosenIdx.map((idx) => silences[idx]);
    const cutPoints = [0, ...selected.map((s) => (s.start + s.end) / 2), totalDuration];
    return { cutPoints, selected, cfg };
  }

  throw new Error(
    `Could not find ${needed} aligned interior silences (found ${lastCount}, total ${totalDuration.toFixed(2)}s)`,
  );
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function callGeminiTTSWithFallback(apiKey, label, models, bodyBuilder) {
  const backoffs = [15000, 30000, 60000];
  let lastErr = null;

  for (let modelIdx = 0; modelIdx < models.length; modelIdx++) {
    const model = models[modelIdx];
    for (let attempt = 0; attempt <= backoffs.length; attempt++) {
      try {
        const resp = await fetch(GEMINI_INTERACTIONS_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify(bodyBuilder(model)),
        });

        if (resp.ok) {
          const json = await resp.json();
          const b64 = extractAudioBase64(json);
          if (!b64) {
            throw new Error(`Empty audio payload from ${model}`);
          }
          const rawBytes = new Uint8Array(Buffer.from(b64, "base64"));
          return { wav: ensureWavContainer(rawBytes), model };
        }

        const retryable = resp.status === 429 || resp.status === 503;
        const bodySnippet = (await resp.text().catch(() => "")).slice(0, 220);
        lastErr = new Error(`HTTP ${resp.status} from ${model}: ${bodySnippet}`);

        if (retryable) {
          const retryAfterHeader = resp.headers.get("retry-after");
          const retryAfterMs =
            retryAfterHeader && Number.isFinite(Number(retryAfterHeader))
              ? Number(retryAfterHeader) * 1000
              : null;

          if (retryAfterMs !== null && retryAfterMs > MAX_RETRY_AFTER_MS) {
            console.warn(
              `  [quota] daily quota exhausted on ${model} (Retry-After ${Math.round(retryAfterMs / 1000)}s), switching model...`,
            );
            break;
          }

          if (attempt < backoffs.length) {
            const waitMs = retryAfterMs !== null ? retryAfterMs : backoffs[attempt];
            console.warn(
              `  [retry] ${label} got HTTP ${resp.status} (${model}), waiting ${Math.round(waitMs / 1000)}s...`,
            );
            await sleep(waitMs);
            continue;
          }
        }

        if (resp.status === 404 || retryable) {
          break;
        }
        throw lastErr;
      } catch (err) {
        lastErr = err;
        if (attempt < backoffs.length) {
          console.warn(
            `  [retry] ${label} error (${err.message}), waiting ${Math.round(backoffs[attempt] / 1000)}s...`,
          );
          await sleep(backoffs[attempt]);
          continue;
        }
      }
    }
  }

  throw lastErr || new Error(`Failed to synthesize ${label}`);
}

async function synthesizeLine(apiKey, entry, models, styleOverride = null) {
  const style =
    styleOverride ||
    (entry.targetLang === "ru"
      ? "warm, clear, natural conversational Russian at moderate learner-friendly pace"
      : "warm, clear, natural conversational Indonesian at moderate learner-friendly pace");

  return callGeminiTTSWithFallback(apiKey, entry.relPath, models, (model) => ({
    model,
    input: [
      {
        type: "user_input",
        content: [
          {
            type: "text",
            text: entry.text,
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
      speech_config: [{ voice: entry.voice }],
    },
  }));
}

async function synthesizeDialogueMultiSpeaker(
  apiKey,
  dialogueId,
  lines,
  models,
  styleOverride = null,
  keepWavPath = null,
) {
  const voiceA = lines.find((l) => l.speaker === "A")?.voice;
  const voiceB = lines.find((l) => l.speaker === "B")?.voice;
  if (!voiceA || !voiceB) {
    throw new Error(`Dialogue ${dialogueId} must have both A and B speakers for --multi-speaker`);
  }

  const { wav, model } = await callGeminiTTSWithFallback(
    apiKey,
    `${dialogueId} (multi-speaker)`,
    models,
    (m) => ({
      model: m,
      input: [
        {
          type: "user_input",
          content: lines.map((e, i) => ({
            type: "text",
            text: i < lines.length - 1 ? `${e.text} <long pause>` : e.text,
            annotations: [
              {
                type: "speech_metadata",
                speaker: e.speaker,
                style:
                  styleOverride ||
                  (e.targetLang === "ru"
                    ? "warm, clear, natural conversational Russian at moderate learner-friendly pace"
                    : "warm, clear, natural conversational Indonesian at moderate learner-friendly pace"),
              },
            ],
          })),
        },
      ],
      response_format: {
        type: "audio",
      },
      generation_config: {
        speech_config: {
          speakers: [
            { speaker: "A", voice: voiceA },
            { speaker: "B", voice: voiceB },
          ],
        },
      },
    }),
  );

  mkdirSync(resolve(OUT_ROOT, dialogueId), { recursive: true });
  const fullWavPath = resolve(OUT_ROOT, `.${dialogueId}.full.wav`);
  writeFileSync(fullWavPath, Buffer.from(wav));
  if (keepWavPath) {
    mkdirSync(dirname(keepWavPath), { recursive: true });
    writeFileSync(keepWavPath, Buffer.from(wav));
  }

  let totalBytes = 0;
  try {
    const totalDuration = getWavDurationSeconds(wav);
    const { cutPoints, selected, cfg } = await detectSplitPoints(
      fullWavPath,
      totalDuration,
      lines,
    );

    for (let i = 0; i < lines.length; i++) {
      const segDur = cutPoints[i + 1] - cutPoints[i];
      if (segDur < 0.7) {
        throw new Error(
          `Dialogue ${dialogueId} segment ${i} too short (${segDur.toFixed(2)}s); aborting split`,
        );
      }
    }

    console.log(
      `        SPLIT  ${model} total=${totalDuration.toFixed(2)}s (${cfg.noise}, d=${cfg.d}) gaps=[${selected.map((s) => `${s.duration.toFixed(2)}s`).join(", ")}]`,
    );

    for (let i = 0; i < lines.length; i++) {
      const entry = lines[i];
      const start = cutPoints[i];
      const end = cutPoints[i + 1];
      const tmpPath = `${entry.outPath}.tmp.mp3`;
      try {
        await runFfmpeg([
          "-y",
          "-hide_banner",
          "-loglevel",
          "error",
          "-ss",
          start.toFixed(3),
          "-to",
          end.toFixed(3),
          "-i",
          fullWavPath,
          "-af",
          "silenceremove=start_periods=1:start_threshold=-40dB:start_silence=0.04,areverse,silenceremove=start_periods=1:start_threshold=-40dB:start_silence=0.06,areverse",
          "-codec:a",
          "libmp3lame",
          "-b:a",
          "64k",
          "-ac",
          "1",
          "-ar",
          "24000",
          tmpPath,
        ]);
        renameSync(tmpPath, entry.outPath);
      } catch (err) {
        if (existsSync(tmpPath)) {
          try {
            unlinkSync(tmpPath);
          } catch {
            // ignore
          }
        }
        throw err;
      }
      const sz = readFileSync(entry.outPath).byteLength;
      totalBytes += sz;
      console.log(
        `        [${i + 1}/${lines.length}] ${entry.relPath} | ${start.toFixed(2)}s..${end.toFixed(2)}s (${(end - start).toFixed(2)}s) -> ${(sz / 1024).toFixed(1)} KB`,
      );
    }
  } finally {
    if (existsSync(fullWavPath)) {
      try {
        unlinkSync(fullWavPath);
      } catch {
        // ignore
      }
    }
  }

  return totalBytes;
}

function buildEntries(onlyDialogueId) {
  const entries = [];
  const groups = [
    { targetLang: "id", list: dialoguesId },
    { targetLang: "ru", list: dialoguesRu },
  ];
  for (const { targetLang, list } of groups) {
    for (const d of list) {
      if (onlyDialogueId && d.id !== onlyDialogueId) continue;
      d.lines.forEach((line, idx) => {
        const charId = resolveCharacterId(
          undefined,
          line.speakerRoleRu || line.speakerRoleId,
          d.id,
          line.speaker,
        );
        const voice = getCharacterVoice(charId);
        const fileName = `${String(idx).padStart(2, "0")}.mp3`;
        const outPath = resolve(OUT_ROOT, d.id, fileName);
        const relPath = `public/audio/dialogues/${d.id}/${fileName}`;
        entries.push({
          dialogueId: d.id,
          targetLang,
          idx,
          speaker: line.speaker,
          charId,
          voice,
          text: line.text,
          outPath,
          relPath,
        });
      });
    }
  }
  return entries;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const entries = buildEntries(args.only);
  const models = getCandidateModels(args.model);

  if (entries.length === 0) {
    console.error(`No dialogue entries found${args.only ? ` for --only=${args.only}` : ""}.`);
    process.exit(1);
  }

  const byDialogue = new Map();
  for (const e of entries) {
    if (!byDialogue.has(e.dialogueId)) byDialogue.set(e.dialogueId, []);
    byDialogue.get(e.dialogueId).push(e);
  }

  if (args.dryRun) {
    console.log(
      `Dry run (${args.multiSpeaker ? "multi-speaker" : "single-speaker"}, models: ${models.join(" -> ")}): ${entries.length} lines across ${byDialogue.size} dialogues\n`,
    );
    for (const [did, lines] of byDialogue) {
      const cast = new Map();
      for (const l of lines) cast.set(`${l.speaker}:${l.charId}`, l.voice);
      const castDesc = [...cast.entries()].map(([k, v]) => `${k} -> ${v}`).join(", ");
      console.log(`[${did}] (${lines[0].targetLang}, ${lines.length} lines) | ${castDesc}`);
      for (const l of lines) {
        const existsMark = existsSync(l.outPath) ? "EXISTS" : "NEW";
        console.log(`  ${existsMark.padEnd(6)} ${l.relPath} | ${l.charId} (${l.voice}) | ${l.text}`);
      }
    }
    return;
  }

  const apiKey = loadApiKey();
  if (!apiKey) {
    console.error(
      "GEMINI_API_KEY not found. Set GEMINI_API_KEY in environment or add GEMINI_API_KEY=... to .env (gitignored).",
    );
    process.exit(1);
  }

  let generated = 0;
  let skipped = 0;
  let totalBytes = 0;

  if (args.multiSpeaker) {
    const dialogueEntries = [...byDialogue.entries()];
    for (let dIdx = 0; dIdx < dialogueEntries.length; dIdx++) {
      const [did, lines] = dialogueEntries[dIdx];
      const missing = args.force ? lines : lines.filter((l) => !existsSync(l.outPath));
      if (missing.length === 0) {
        for (const l of lines) {
          totalBytes += readFileSync(l.outPath).byteLength;
          skipped++;
        }
        console.log(`[${dIdx + 1}/${dialogueEntries.length}] SKIP   ${did} (${lines.length}/${lines.length} complete)`);
        continue;
      }

      if (missing.length === 1 && !args.force) {
        const entry = missing[0];
        for (const l of lines) {
          if (l !== entry && existsSync(l.outPath)) {
            totalBytes += readFileSync(l.outPath).byteLength;
            skipped++;
          }
        }
        mkdirSync(dirname(entry.outPath), { recursive: true });
        console.log(
          `[${dIdx + 1}/${dialogueEntries.length}] TTS(1) ${entry.relPath} | ${entry.charId} (${entry.voice})`,
        );
        const { wav, model } = await synthesizeLine(apiKey, entry, models, args.style);
        const tmpPath = `${entry.outPath}.tmp.mp3`;
        try {
          await encodeWavToMp3(wav, tmpPath);
          renameSync(tmpPath, entry.outPath);
        } catch (err) {
          if (existsSync(tmpPath)) {
            try {
              unlinkSync(tmpPath);
            } catch {
              // ignore
            }
          }
          throw err;
        }
        const sz = readFileSync(entry.outPath).byteLength;
        totalBytes += sz;
        generated++;
        console.log(`        OK     ${model} -> ${(sz / 1024).toFixed(1)} KB`);
      } else {
        console.log(
          `[${dIdx + 1}/${dialogueEntries.length}] MULTI  ${did} (${lines.length} lines, ${missing.length} missing)`,
        );
        const bytes = await synthesizeDialogueMultiSpeaker(
          apiKey,
          did,
          lines,
          models,
          args.style,
          args.keepWav,
        );
        totalBytes += bytes;
        generated += lines.length;
      }

      if (dIdx < dialogueEntries.length - 1 && args.delayMs > 0) {
        await sleep(args.delayMs);
      }
    }
  } else {
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (!args.force && existsSync(entry.outPath)) {
        const sz = readFileSync(entry.outPath).byteLength;
        totalBytes += sz;
        skipped++;
        console.log(`[${i + 1}/${entries.length}] SKIP   ${entry.relPath} (${(sz / 1024).toFixed(1)} KB)`);
        continue;
      }

      mkdirSync(dirname(entry.outPath), { recursive: true });
      console.log(
        `[${i + 1}/${entries.length}] TTS    ${entry.relPath} | ${entry.charId} (${entry.voice})`,
      );
      const { wav, model } = await synthesizeLine(apiKey, entry, models);
      const tmpPath = `${entry.outPath}.tmp.mp3`;
      try {
        await encodeWavToMp3(wav, tmpPath);
        renameSync(tmpPath, entry.outPath);
      } catch (err) {
        if (existsSync(tmpPath)) {
          try {
            unlinkSync(tmpPath);
          } catch {
            // ignore
          }
        }
        throw err;
      }
      const sz = readFileSync(entry.outPath).byteLength;
      totalBytes += sz;
      generated++;
      console.log(`        OK     ${model} -> ${(sz / 1024).toFixed(1)} KB`);

      if (i < entries.length - 1 && args.delayMs > 0) {
        await sleep(args.delayMs);
      }
    }
  }

  console.log(
    `\nDone! Generated: ${generated}, Skipped: ${skipped}, Total size: ${(totalBytes / 1024).toFixed(1)} KB (${(totalBytes / 1024 / 1024).toFixed(2)} MB)`,
  );
}

main().catch((err) => {
  console.error("Generation failed:", err.message || err);
  process.exit(1);
});
