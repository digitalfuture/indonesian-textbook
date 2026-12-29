interface WorkerGlobal {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent) => void) | null;
}

interface TinyASRExports {
  memory: WebAssembly.Memory;
  tinyasr_alloc(size: number): number;
  tinyasr_dealloc(ptr: number, size: number): void;
  tinyasr_load(
    modelPtr: number,
    modelLen: number,
    vadPtr: number,
    vadLen: number,
    errPtr: number,
    errLen: number,
  ): number;
  tinyasr_clock(): number;
  tinyasr_session_new(
    model: number,
    langPtr: number,
    clock: number,
    beam: number,
    opts: number,
    errPtr: number,
    errLen: number,
  ): number;
  tinyasr_session_push(session: number, pcmPtr: number, pcmLen: number): number;
  tinyasr_session_finish(session: number): number;
  tinyasr_session_free(session: number): void;
}

const ctx = self as unknown as WorkerGlobal;

let MEM: WebAssembly.Memory | null = null;
let x: TinyASRExports | null = null;
const models: Record<string, number> = {};
const BEAM = 1;
let S = 0;
let M = 0;
let vad: Uint8Array | null = null;

const mem = () => new Uint8Array(MEM!.buffer);

function str(p: number): string | null {
  if (!p) return null;
  const m = mem();
  let e = p;
  while (m[e]) e++;
  return new TextDecoder().decode(m.slice(p, e));
}

function put(b: Uint8Array): [number, number] {
  const p = x!.tinyasr_alloc(b.length);
  mem().set(b, p);
  return [p, b.length];
}

function cstr(s: string): [number, number] {
  return put(new TextEncoder().encode(s + "\0"));
}

function free(pair: [number, number]) {
  x!.tinyasr_dealloc(pair[0], pair[1]);
}

function withPcm<T>(a: Float32Array, f: (p: number) => T): T {
  const p = x!.tinyasr_alloc(a.length * 4);
  new Float32Array(MEM!.buffer, p, a.length).set(a);
  try {
    return f(p);
  } finally {
    x!.tinyasr_dealloc(p, a.length * 4);
  }
}

function load(file: string, buf: ArrayBuffer) {
  if (models[file]) return;
  const a = put(new Uint8Array(buf));
  const v = put(vad!);
  const err = x!.tinyasr_alloc(256);
  mem()[err] = 0;
  const m = x!.tinyasr_load(a[0], a[1], v[0], v[1], err, 256);
  free(a);
  free(v);
  const e = str(err);
  x!.tinyasr_dealloc(err, 256);
  if (!m) throw new Error(e || "could not load " + file);
  models[file] = m;
}

function createSession(lang: string): number {
  const l = cstr(lang || "");
  const err = x!.tinyasr_alloc(512);
  mem()[err] = 0;
  const p = x!.tinyasr_session_new(M, l[0], x!.tinyasr_clock(), BEAM, 0, err, 512);
  const e = str(err);
  free(l);
  x!.tinyasr_dealloc(err, 512);
  if (!p) throw new Error(e || "could not start recognition");
  return p;
}

function stopCurrent() {
  if (!S) return;
  const raw = str(x!.tinyasr_session_finish(S));
  ctx.postMessage({ type: "events", ev: raw ? JSON.parse(raw) : [] });
  x!.tinyasr_session_free(S);
  S = 0;
}

ctx.onmessage = async (ev: MessageEvent) => {
  const m = ev.data;
  try {
    if (m.type === "init") {
      vad = new Uint8Array(m.vad as ArrayBuffer);
      const now = () => performance.now() / 1000;
      const { instance } = await WebAssembly.instantiate(m.wasm as ArrayBuffer, {
        env: { now },
      });
      const ex = instance.exports as unknown as TinyASRExports;
      MEM = ex.memory;
      x = ex;
      ctx.postMessage({ type: "ready" });
    } else if (m.type === "model") {
      load(m.file as string, m.buf as ArrayBuffer);
      ctx.postMessage({ type: "loaded", file: m.file });
    } else if (m.type === "start") {
      stopCurrent();
      M = models[m.file as string];
      if (!M) throw new Error("model not loaded: " + m.file);
      S = createSession(m.lang as string);
      ctx.postMessage({ type: "started" });
    } else if (m.type === "audio") {
      if (S) {
        const raw = str(
          withPcm(m.x as Float32Array, (p) => x!.tinyasr_session_push(S, p, m.x.length)),
        );
        ctx.postMessage({ type: "events", ev: raw ? JSON.parse(raw) : [] });
      }
    } else if (m.type === "stop") {
      stopCurrent();
      ctx.postMessage({ type: "stopped" });
    }
  } catch (err) {
    const text = err instanceof Error ? err.stack || err.message : String(err);
    ctx.postMessage({ type: "error", text });
  }
};
