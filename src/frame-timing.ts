type FrameTiming = {
  at: number;
  updateMs: number;
  worldMs: number;
  hudMs: number;
  meshSubmitMs: number;
};

type TimerExtension = { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number };
const MAX_SAMPLE_FRAMES = 2400;

// The timing build keeps a bounded record and samples one GPU query at a time.
// WebGL may omit the extension for privacy or on unsupported drivers.
export class CombatFrameTiming {
  readonly frames: FrameTiming[] = [];
  readonly gpu: { at: number; ms: number }[] = [];
  gpuStatus = 'no WebGL frames';
  private context: WebGL2RenderingContext | null = null;
  private extension: TimerExtension | null = null;
  private pending: { query: WebGLQuery; at: number } | null = null;

  beginGpu(canvas: HTMLCanvasElement | null | undefined, at: number): boolean {
    if (!canvas) return false;
    if (!this.context) {
      this.context = canvas.getContext('webgl2');
      this.extension = this.context?.getExtension('EXT_disjoint_timer_query_webgl2') ?? null;
      this.gpuStatus = this.extension ? 'available' : 'timer query unavailable';
    }
    const gl = this.context;
    const ext = this.extension;
    if (!gl || !ext || gl.isContextLost()) return false;
    if (this.pending) {
      const { query, at: queryAt } = this.pending;
      const available = gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE);
      const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
      if (available && !disjoint) {
        this.gpu.push({ at: queryAt, ms: gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6 });
      }
      if (!available && !disjoint) return false;
      gl.deleteQuery(query);
      this.pending = null;
    }
    if (this.frames.length >= MAX_SAMPLE_FRAMES || this.frames.length % 4 !== 0) return false;
    const query = gl.createQuery();
    if (!query) return false;
    gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
    this.pending = { query, at };
    return true;
  }

  endGpu(active: boolean): void {
    if (active && this.extension) this.context?.endQuery(this.extension.TIME_ELAPSED_EXT);
  }

  record(updateAt: number, renderAt: number, worldAt: number, hudAt: number, meshMs: number, meshPrepMs: number): void {
    if (this.frames.length >= MAX_SAMPLE_FRAMES) return;
    this.frames.push({
      at: updateAt,
      updateMs: renderAt - updateAt,
      worldMs: worldAt - renderAt - meshPrepMs,
      hudMs: hudAt - worldAt,
      meshSubmitMs: meshMs + meshPrepMs,
    });
  }
}
