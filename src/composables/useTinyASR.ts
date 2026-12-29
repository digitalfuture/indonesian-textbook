import { ref, type Ref } from "vue";

export type TinyASRLang = "id" | "ru";
export type TinyASRState = "idle" | "loading" | "recording" | "finalizing" | "error";
export type TinyASRErrorCode =
  | "unsupported"
  | "mic_denied"
  | "mic_silent"
  | "load_failed"
  | null;

interface TinyASRWord {
  text: string;
  join?: boolean;
  start?: number;
}

interface TinyASREvent {
  type: "commit" | "replace" | "partial";
  words?: TinyASRWord[];
  open?: TinyASRWord[];
  tail?: TinyASRWord[];
}

interface ModelPackInfo {
  file: string;
  lang: TinyASRLang;
  approxBytes: number;
  approxMb: string;
}

const TINYASR_WASM_BASE = "https://dkaraush.github.io/tinyasr/web/";
const TINYASR_MODELS_BASE = "https://dkaraush.github.io/tinyasr/models/";
const TINYASR_CACHE_NAME = "tinyasr-models-v1";

const MODEL_BY_LANG: Record<TinyASRLang, ModelPackInfo> = {
  id: {
    file: "id-ms.tzf",
    lang: "id",
    approxBytes: 31_307_751,
    approxMb: "31.3",
  },
  ru: {
    file: "en-ru-uk.tzf",
    lang: "ru",
    approxBytes: 33_400_935,
    approxMb: "33.4",
  },
};

const SILERO_VAD_APPROX_BYTES = 1_936_861;

// Single-threaded TinyASR WASM worker (no SharedArrayBuffer / no COOP-COEP needed,
// so Firebase Google Sign-In popup stays completely unaffected).
const WORKER_SCRIPT = `
let MEM = null;
let x = null;
const models = {};
const BEAM = 1;
let S = 0;
let M = 0;
let vad = null;

const mem = () => new Uint8Array(MEM.buffer);
function str(p) {
  if (!p) return null;
  const m = mem();
  let e = p;
  while (m[e]) e++;
  return new TextDecoder().decode(m.slice(p, e));
}
function put(b) {
  const p = x.tinyasr_alloc(b.length);
  mem().set(b, p);
  return [p, b.length];
}
function cstr(s) {
  return put(new TextEncoder().encode(s + "\\0"));
}
function free(pair) {
  x.tinyasr_dealloc(pair[0], pair[1]);
}
function withPcm(a, f) {
  const p = x.tinyasr_alloc(a.length * 4);
  new Float32Array(MEM.buffer, p, a.length).set(a);
  try {
    return f(p);
  } finally {
    x.tinyasr_dealloc(p, a.length * 4);
  }
}
function load(file, buf) {
  if (models[file]) return;
  const a = put(new Uint8Array(buf));
  const v = put(vad);
  const err = x.tinyasr_alloc(256);
  mem()[err] = 0;
  const m = x.tinyasr_load(a[0], a[1], v[0], v[1], err, 256);
  free(a);
  free(v);
  const e = str(err);
  x.tinyasr_dealloc(err, 256);
  if (!m) throw new Error(e || "could not load " + file);
  models[file] = m;
}
function createSession(lang) {
  const l = cstr(lang || "");
  const err = x.tinyasr_alloc(512);
  mem()[err] = 0;
  const p = x.tinyasr_session_new(M, l[0], x.tinyasr_clock(), BEAM, 0, err, 512);
  const e = str(err);
  free(l);
  x.tinyasr_dealloc(err, 512);
  if (!p) throw new Error(e || "could not start recognition");
  return p;
}
function stopCurrent() {
  if (!S) return;
  const raw = str(x.tinyasr_session_finish(S));
  postMessage({ type: "events", ev: raw ? JSON.parse(raw) : [] });
  x.tinyasr_session_free(S);
  S = 0;
}

onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === "init") {
      vad = new Uint8Array(m.vad);
      const now = () => performance.now() / 1000;
      const ex = new WebAssembly.Instance(new WebAssembly.Module(m.wasm), { env: { now } }).exports;
      MEM = ex.memory;
      x = ex;
      postMessage({ type: "ready" });
    } else if (m.type === "model") {
      load(m.file, m.buf);
      postMessage({ type: "loaded", file: m.file });
    } else if (m.type === "start") {
      stopCurrent();
      M = models[m.file];
      if (!M) throw new Error("model not loaded: " + m.file);
      S = createSession(m.lang);
      postMessage({ type: "started" });
    } else if (m.type === "audio") {
      if (S) {
        const raw = str(withPcm(m.x, (p) => x.tinyasr_session_push(S, p, m.x.length)));
        postMessage({ type: "events", ev: raw ? JSON.parse(raw) : [] });
      }
    } else if (m.type === "stop") {
      stopCurrent();
      postMessage({ type: "stopped" });
    }
  } catch (err) {
    postMessage({ type: "error", text: String((err && err.stack) || err) });
  }
};
`;

const WORKLET_PROCESSOR_SCRIPT = `
class TinyASRResampler extends AudioWorkletProcessor {
  constructor() {
    super();
    this.r = sampleRate / 16000;
    this.t = 0;
    this.p = 0;
    this.q = 0;
    this.o = [];
  }
  process(inputs) {
    const c = inputs[0] && inputs[0][0];
    if (!c) return true;
    const r = this.r;
    const n = c.length;
    const x = new Float32Array(n);
    for (let j = 0; j < n; j++) {
      const a = j > 0 ? c[j - 1] : this.p;
      const b = c[j];
      const d = j + 1 < n ? c[j + 1] : c[j];
      x[j] = r >= 2 ? (a + b + d) / 3 : b;
    }
    let t = this.t;
    while (t < n - 1) {
      const k = Math.floor(t);
      const f = t - k;
      const a = k < 0 ? this.q : x[k];
      this.o.push(a + (x[k + 1] - a) * f);
      t += r;
    }
    this.t = t - n;
    this.p = c[n - 1];
    this.q = x[n - 1];
    if (this.o.length >= 640) {
      const o = Float32Array.from(this.o);
      this.o = [];
      this.port.postMessage(o, [o.buffer]);
    }
    return true;
  }
}
registerProcessor("tinyasr-resampler", TinyASRResampler);
`;

// Module-level singleton engine so route switches reuse loaded WASM & models
let worker: Worker | null = null;
let workerReadyPromise: Promise<void> | null = null;
const loadedModels = new Set<string>();
const loadingModels = new Map<string, Promise<void>>();
const cachedModelLangs = ref<Set<TinyASRLang>>(new Set());

let activeEventsHandler: ((ev: TinyASREvent[]) => void) | null = null;
let activeStoppedResolver: (() => void) | null = null;
let activeErrorHandler: ((msg: string) => void) | null = null;
const modelLoadedResolvers = new Map<string, () => void>();
const modelErrorRejecters = new Map<string, (err: Error) => void>();

function formatWords(words: TinyASRWord[]): string {
  let out = "";
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!w || !w.text) continue;
    if (w.text === "\n" || w.text === "\n\n") {
      if (out && !out.endsWith(" ")) out += " ";
      continue;
    }
    if (out && !w.join && !out.endsWith(" ")) out += " ";
    out += w.text;
  }
  return out.replace(/\s+/g, " ").trim();
}

async function gunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const magic = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  if (magic[0] !== 0x1f || magic[1] !== 0x8b) return buf;
  return await new Response(
    new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip")),
  ).arrayBuffer();
}

async function fetchCachedArrayBuffer(
  url: string,
  approxBytes?: number,
  onProgress?: (loaded: number, total: number) => void,
): Promise<ArrayBuffer> {
  const canCache = typeof caches !== "undefined";
  if (canCache) {
    try {
      const cache = await caches.open(TINYASR_CACHE_NAME);
      const cached = await cache.match(url);
      if (cached) {
        const buf = await cached.arrayBuffer();
        onProgress?.(buf.byteLength, buf.byteLength);
        return buf;
      }
    } catch {
      // Ignore Cache API read errors and fall back to network
    }
  }

  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} for ${url}`);
  }

  const total = Number(resp.headers.get("content-length")) || approxBytes || 0;
  let blob: Blob;
  if (resp.body) {
    const reader = resp.body.getReader();
    const parts: Uint8Array[] = [];
    let loaded = 0;
    onProgress?.(0, total);
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        parts.push(value);
        loaded += value.byteLength;
        onProgress?.(loaded, total || loaded);
      }
    }
    blob = new Blob(parts as BlobPart[], { type: "application/octet-stream" });
  } else {
    blob = await resp.blob();
    onProgress?.(blob.size, total || blob.size);
  }

  if (canCache) {
    try {
      const cache = await caches.open(TINYASR_CACHE_NAME);
      await cache.put(
        url,
        new Response(blob.slice(0), {
          headers: { "Content-Type": "application/octet-stream" },
        }),
      );
    } catch {
      // Ignore quota errors (still usable for current session)
    }
  }

  return await blob.arrayBuffer();
}

async function fetchBestWasm(): Promise<ArrayBuffer> {
  try {
    const relaxed = await fetchCachedArrayBuffer(`${TINYASR_WASM_BASE}tinyasr-relaxed.wasm`);
    if (WebAssembly.validate(relaxed)) {
      return relaxed;
    }
  } catch {
    // Fall back to baseline SIMD build
  }
  return await fetchCachedArrayBuffer(`${TINYASR_WASM_BASE}tinyasr.wasm`);
}

function attachWorkerHandlers(w: Worker) {
  w.onmessage = (ev: MessageEvent) => {
    const m = ev.data;
    if (m.type === "loaded") {
      loadedModels.add(m.file);
      const resolve = modelLoadedResolvers.get(m.file);
      modelLoadedResolvers.delete(m.file);
      modelErrorRejecters.delete(m.file);
      resolve?.();
    } else if (m.type === "events") {
      activeEventsHandler?.(m.ev || []);
    } else if (m.type === "stopped") {
      const resolve = activeStoppedResolver;
      activeStoppedResolver = null;
      resolve?.();
    } else if (m.type === "error") {
      const msg = String(m.text || "TinyASR worker error");
      console.error("[TinyASR]", msg);
      for (const [, reject] of modelErrorRejecters) {
        reject(new Error(msg));
      }
      modelLoadedResolvers.clear();
      modelErrorRejecters.clear();
      activeErrorHandler?.(msg);
      if (activeStoppedResolver) {
        const resolve = activeStoppedResolver;
        activeStoppedResolver = null;
        resolve();
      }
    }
  };
}

async function ensureEngine(): Promise<void> {
  if (worker && workerReadyPromise) {
    return workerReadyPromise;
  }

  workerReadyPromise = (async () => {
    const [wasm, vadGz] = await Promise.all([
      fetchBestWasm(),
      fetchCachedArrayBuffer(
        `${TINYASR_MODELS_BASE}silero_vad.onnx.gz`,
        SILERO_VAD_APPROX_BYTES,
      ),
    ]);
    const vad = await gunzip(vadGz);

    const blobUrl = URL.createObjectURL(new Blob([WORKER_SCRIPT], { type: "text/javascript" }));
    const w = new Worker(blobUrl);
    const release = () => URL.revokeObjectURL(blobUrl);

    await new Promise<void>((resolve, reject) => {
      const onInitMsg = (ev: MessageEvent) => {
        if (ev.data?.type === "ready") {
          release();
          w.removeEventListener("message", onInitMsg);
          w.removeEventListener("error", onInitErr);
          resolve();
        } else if (ev.data?.type === "error") {
          release();
          w.removeEventListener("message", onInitMsg);
          w.removeEventListener("error", onInitErr);
          reject(new Error(ev.data.text || "TinyASR init failed"));
        }
      };
      const onInitErr = (err: ErrorEvent) => {
        release();
        w.removeEventListener("message", onInitMsg);
        w.removeEventListener("error", onInitErr);
        reject(new Error(err.message || "TinyASR worker failed to start"));
      };
      w.addEventListener("message", onInitMsg);
      w.addEventListener("error", onInitErr);
      w.postMessage({ type: "init", wasm, vad }, [wasm, vad]);
    });

    attachWorkerHandlers(w);
    worker = w;
  })();

  try {
    await workerReadyPromise;
  } catch (err) {
    worker = null;
    workerReadyPromise = null;
    throw err;
  }
}

async function ensureLanguageModel(
  lang: TinyASRLang,
  onProgress?: (loaded: number, total: number) => void,
): Promise<void> {
  const pack = MODEL_BY_LANG[lang];
  if (loadedModels.has(pack.file)) {
    return;
  }
  const existing = loadingModels.get(pack.file);
  if (existing) {
    return existing;
  }

  const p = (async () => {
    const gz = await fetchCachedArrayBuffer(
      `${TINYASR_MODELS_BASE}${pack.file}.gz`,
      pack.approxBytes,
      onProgress,
    );
    const nextCached = new Set(cachedModelLangs.value);
    nextCached.add(lang);
    cachedModelLangs.value = nextCached;

    const buf = await gunzip(gz);
    if (!worker) throw new Error("TinyASR worker not ready");

    await new Promise<void>((resolve, reject) => {
      modelLoadedResolvers.set(pack.file, resolve);
      modelErrorRejecters.set(pack.file, reject);
      worker!.postMessage({ type: "model", file: pack.file, buf }, [buf]);
    });
  })();

  loadingModels.set(pack.file, p);
  try {
    await p;
  } finally {
    loadingModels.delete(pack.file);
  }
}

async function refreshCachedModelFlags() {
  if (typeof caches === "undefined") return;
  try {
    const cache = await caches.open(TINYASR_CACHE_NAME);
    const next = new Set<TinyASRLang>();
    for (const lang of ["id", "ru"] as TinyASRLang[]) {
      const hit = await cache.match(`${TINYASR_MODELS_BASE}${MODEL_BY_LANG[lang].file}.gz`);
      if (hit) next.add(lang);
    }
    cachedModelLangs.value = next;
  } catch {
    // Ignore cache inspection errors
  }
}

function isBrowserSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof WebAssembly !== "undefined" &&
    typeof DecompressionStream !== "undefined" &&
    typeof AudioContext !== "undefined" &&
    typeof AudioWorkletNode !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia)
  );
}

interface MicHandle {
  stream: MediaStream;
  ctx: AudioContext;
  node: AudioWorkletNode;
}

async function openMic(
  raw: boolean,
  onChunk: (chunk: Float32Array) => void,
): Promise<MicHandle> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: raw
      ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      : true,
  });
  const ctx = new AudioContext();
  const procUrl = URL.createObjectURL(
    new Blob([WORKLET_PROCESSOR_SCRIPT], { type: "text/javascript" }),
  );
  try {
    await ctx.audioWorklet.addModule(procUrl);
  } finally {
    URL.revokeObjectURL(procUrl);
  }
  const src = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, "tinyasr-resampler");
  node.port.onmessage = (ev: MessageEvent<Float32Array>) => onChunk(ev.data);
  src.connect(node);
  if (ctx.state === "suspended") {
    await ctx.resume();
  }
  return { stream, ctx, node };
}

function closeMic(handle: MicHandle | null) {
  if (!handle) return;
  try {
    handle.node.port.onmessage = null;
    handle.node.disconnect();
  } catch {
    // ignore
  }
  try {
    handle.stream.getTracks().forEach((t) => t.stop());
  } catch {
    // ignore
  }
  try {
    void handle.ctx.close();
  } catch {
    // ignore
  }
}

export function useTinyASR() {
  const state: Ref<TinyASRState> = ref("idle");
  const downloadPct = ref(0);
  const downloadLoadedMb = ref("0.0");
  const downloadTotalMb = ref("31.3");
  const errorCode: Ref<TinyASRErrorCode> = ref(null);

  let micHandle: MicHandle | null = null;
  let committedWords: TinyASRWord[] = [];
  let openWords: TinyASRWord[] = [];
  let tailWords: TinyASRWord[] = [];
  let activeCallback: ((text: string, isFinal: boolean) => void) | null = null;
  let sessionToken = 0;

  void refreshCachedModelFlags();

  function isModelCached(lang: TinyASRLang): boolean {
    return loadedModels.has(MODEL_BY_LANG[lang].file) || cachedModelLangs.value.has(lang);
  }

  function currentTranscript(): string {
    return formatWords([...committedWords, ...openWords, ...tailWords]);
  }

  function handleEvents(events: TinyASREvent[]) {
    for (const e of events) {
      if (e.type === "commit" && Array.isArray(e.words)) {
        committedWords.push(...e.words);
        openWords = [];
        tailWords = [];
      } else if (e.type === "replace" && Array.isArray(e.words)) {
        committedWords = [...e.words];
        openWords = [];
        tailWords = [];
      } else if (e.type === "partial") {
        openWords = Array.isArray(e.open) ? e.open : [];
        tailWords = Array.isArray(e.tail) ? e.tail : [];
      }
    }
    activeCallback?.(currentTranscript(), false);
  }

  function clearError() {
    if (state.value === "error") {
      state.value = "idle";
      errorCode.value = null;
    }
  }

  async function startRecording(
    lang: TinyASRLang,
    callbacks: { onTranscript: (text: string, isFinal: boolean) => void },
  ): Promise<boolean> {
    if (!isBrowserSupported()) {
      state.value = "error";
      errorCode.value = "unsupported";
      return false;
    }

    abortRecording();
    const myToken = ++sessionToken;
    const pack = MODEL_BY_LANG[lang];

    state.value = "loading";
    errorCode.value = null;
    downloadPct.value = isModelCached(lang) ? 100 : 0;
    downloadLoadedMb.value = "0.0";
    downloadTotalMb.value = pack.approxMb;
    committedWords = [];
    openWords = [];
    tailWords = [];
    activeCallback = callbacks.onTranscript;

    try {
      await ensureEngine();
      if (myToken !== sessionToken) return false;

      await ensureLanguageModel(lang, (loaded, total) => {
        if (myToken !== sessionToken) return;
        const safeTotal = total || pack.approxBytes;
        downloadLoadedMb.value = (loaded / 1e6).toFixed(1);
        downloadTotalMb.value = (safeTotal / 1e6).toFixed(1);
        downloadPct.value = Math.min(100, Math.round((loaded / safeTotal) * 100));
      });
      if (myToken !== sessionToken) return false;
    } catch (err) {
      console.error("[TinyASR] Load error:", err);
      if (myToken === sessionToken) {
        state.value = "error";
        errorCode.value = "load_failed";
      }
      return false;
    }

    activeEventsHandler = (ev) => {
      if (myToken === sessionToken) handleEvents(ev);
    };
    activeErrorHandler = () => {
      if (myToken === sessionToken) {
        closeMic(micHandle);
        micHandle = null;
        state.value = "error";
        errorCode.value = "load_failed";
      }
    };

    let peak = 0;
    let heardSamples = 0;
    let usingRaw = true;
    let switchingMic = false;

    const onChunk = (chunk: Float32Array) => {
      if (myToken !== sessionToken) return;
      for (let i = 0; i < chunk.length; i++) {
        const v = Math.abs(chunk[i]);
        if (v > peak) peak = v;
      }
      heardSamples += chunk.length;

      // Auto-fallback from raw mic to browser-processed mic after 2s of near silence
      if (heardSamples >= 2 * 16000 && peak < 0.001 && !switchingMic) {
        if (usingRaw) {
          usingRaw = false;
          switchingMic = true;
          heardSamples = 0;
          closeMic(micHandle);
          micHandle = null;
          openMic(false, onChunk)
            .then((nextHandle) => {
              switchingMic = false;
              if (myToken === sessionToken) {
                micHandle = nextHandle;
              } else {
                closeMic(nextHandle);
              }
            })
            .catch(() => {
              switchingMic = false;
              if (myToken === sessionToken) {
                state.value = "error";
                errorCode.value = "mic_denied";
              }
            });
        } else {
          closeMic(micHandle);
          micHandle = null;
          state.value = "error";
          errorCode.value = "mic_silent";
          return;
        }
      }

      if (worker) {
        worker.postMessage({ type: "audio", x: chunk }, [chunk.buffer]);
      }
    };

    try {
      const handle = await openMic(true, onChunk);
      if (myToken !== sessionToken) {
        closeMic(handle);
        return false;
      }
      micHandle = handle;
      worker?.postMessage({ type: "start", file: pack.file, lang: pack.lang });
      state.value = "recording";
      return true;
    } catch (err) {
      console.error("[TinyASR] Mic error:", err);
      if (myToken === sessionToken) {
        state.value = "error";
        errorCode.value = "mic_denied";
      }
      return false;
    }
  }

  async function stopRecording(): Promise<string> {
    if (state.value !== "recording") {
      return currentTranscript();
    }

    const myToken = sessionToken;
    closeMic(micHandle);
    micHandle = null;
    state.value = "finalizing";

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (activeStoppedResolver === done) activeStoppedResolver = null;
        resolve();
      };
      const timer = setTimeout(done, 3000);
      activeStoppedResolver = done;
      worker?.postMessage({ type: "stop" });
    });

    const finalText = currentTranscript();
    if (myToken === sessionToken) {
      activeCallback?.(finalText, true);
      activeEventsHandler = null;
      activeErrorHandler = null;
      activeCallback = null;
      state.value = "idle";
    }
    return finalText;
  }

  function abortRecording() {
    sessionToken += 1;
    closeMic(micHandle);
    micHandle = null;
    activeEventsHandler = null;
    activeErrorHandler = null;
    activeCallback = null;
    if (activeStoppedResolver) {
      const resolve = activeStoppedResolver;
      activeStoppedResolver = null;
      resolve();
    }
    if (worker) {
      try {
        worker.postMessage({ type: "stop" });
      } catch {
        // ignore
      }
    }
    committedWords = [];
    openWords = [];
    tailWords = [];
    state.value = "idle";
    errorCode.value = null;
  }

  return {
    state,
    downloadPct,
    downloadLoadedMb,
    downloadTotalMb,
    errorCode,
    isModelCached,
    startRecording,
    stopRecording,
    abortRecording,
    clearError,
  };
}
