import { getLang } from "./i18n.js";
import type { TelemetryRecord } from "./shared.js";

const N = 136,
  TAU = 2 * Math.PI;
const names = [
  "idle",
  "queued",
  "connecting",
  "thinking",
  "search",
  "read",
  "coding",
  "executing",
  "testing",
  "generating",
  "retry",
  "cancelling",
  "completed",
  "cancelled",
  "failed",
  "disconnected",
  "processing",
] as const;
export type OrbState = (typeof names)[number];
const colors = [
  "7792ab",
  "af8339",
  "4384fb",
  "7564ee",
  "108ca8",
  "11959a",
  "326fe5",
  "d77927",
  "a265e9",
  "118f73",
  "b87b23",
  "a57542",
  "09986d",
  "758391",
  "db4a5f",
  "9a7581",
  "4384fb",
];
const zh = [
  "空闲",
  "排队",
  "连接",
  "思考",
  "检索",
  "读取文件",
  "修改代码",
  "执行命令",
  "运行测试",
  "生成回答",
  "等待重试",
  "取消中",
  "已完成",
  "已取消",
  "失败",
  "连接中断",
  "处理中",
];
const en = [
  "Idle",
  "Queued",
  "Connecting",
  "Thinking",
  "Searching",
  "Reading",
  "Editing",
  "Running command",
  "Testing",
  "Generating",
  "Retry pending",
  "Cancelling",
  "Completed",
  "Cancelled",
  "Failed",
  "Disconnected",
  "Processing",
];
export function phaseBadgeLabel(state: OrbState) {
  return (getLang() === "zh" ? zh : en)[names.indexOf(state)];
}
export function phaseColor(state: OrbState) {
  return "#" + colors[names.indexOf(state)];
}
export function phaseTitle(state: OrbState, time: string) {
  return [phaseBadgeLabel(state), time].filter(Boolean).join(" · ");
}
export function resolveOrbPhase(running: boolean, row?: TelemetryRecord): OrbState {
  if (!row) return "idle";
  if (!running) return row.status === "completed" ? "completed" : row.status === "cancelled" ? "cancelled" : "failed";
  if (row.cancelling) return "cancelling";
  const actions: Record<string, OrbState> = {
    fileChange: "coding",
    commandExecution: "executing",
    agentMessage: "generating",
    webSearch: "search",
    reasoning: "thinking",
    search: "search",
    read: "read",
    queued: "queued",
    connecting: "connecting",
    testing: "testing",
    retry: "retry",
    generating: "generating",
  };
  return actions[row.phase || ""] || "processing";
}
function pos(k: number, i: number, t: number) {
  const u = i / N,
    a = TAU * u,
    b = i * 2.39996,
    tau = t * 1.4,
    v = 2 * u - 1,
    r = Math.sqrt(1 - v * v),
    s = Math.sin,
    c = Math.cos,
    side = i % 2 ? 1 : -1;
  let x = c(b + tau) * r,
    y = v,
    z = s(b + tau) * r,
    xx = x,
    yy = y;
  const turn = (p: number, o = 0.63) => [c(p), s(p) * o, s(p) * 0.75];
  if (k > 0 && k < 11 && i % 4 === 0 && k !== 3 && k !== 4) return [x * 0.98, y * 0.98, z * 0.25 - 0.81];
  switch (k) {
    case 0:
      return turn(a + t * 0.3, 0.38 + 0.09 * s(t));
    case 1:
      return turn(a + Math.floor(u * 4) * 0.14 + t * 0.44, 0.86);
    case 2: {
      let f = (t * 0.55 + (i % 3) / 3) % 1;
      return [(f * 0.78 + 0.26) * c(a), (f * 0.78 + 0.26) * s(a), 0.7 - f];
    }
    case 3:
      return [x, y * 0.92 - z * 0.39, z * 0.92 + y * 0.39];
    case 4:
      if (i % 3 === 1) {
        yy = 0.82 * s(t * 2.6);
        return [v * Math.sqrt(1 - yy * yy), yy, 1];
      }
      return [x, y, z - 0.25];
    case 5:
      return [v * 0.86, ((i % 5) - 2) * 0.29 + s(a * 1.5 + tau) * 0.13, c(a + tau)];
    case 6: {
      let p = v * 4.7 + t * 2.6;
      xx = 0.65 * c(p) * side;
      yy = v * 0.94;
      return [xx * 0.87 + yy * 0.5, -xx * 0.5 + yy * 0.87, s(p) * side];
    }
    case 7: {
      const p = a + side * t * 2.8;
      return [0.72 * c(p) - 0.32 * s(p) * side, 0.65 * c(p) * side + 0.4 * s(p), s(p)];
    }
    case 8: {
      let seg = Math.floor(u * 8),
        p = ((seg + (u * 8 - seg) * 0.79) * TAU) / 8;
      return [0.84 * c(p), 0.84 * s(p), s(seg - t * 3)];
    }
    case 9:
      return [v, 0.45 * s(a * 2 - t * 3) + 0.2 * c(tau + a * 5) * side, 0.75 * c(a - t)];
    case 10:
      return turn(a * 0.78 - t, 0.84);
    case 11:
      return [x * (0.5 + 0.18 * c(t * 2)), y * (0.5 + 0.18 * c(t * 2)), z];
    default:
      if (i < 76) {
        let p = (i / 76) * TAU;
        if (k === 15) p = p * 0.83 + (i >= 38 ? 0.55 : 0);
        return [0.94 * c(p), 0.94 * s(p), -0.22];
      }
      const j = (i - 76) / 60,
        w = j * 2 - 1;
      if (k === 12)
        return j < 0.38
          ? [-0.48 + j * 0.88, j * 1.05 - 0.03, 1]
          : [-0.145 + (j - 0.38) * 1.11, 0.37 - (j - 0.38) * 1.22, 1];
      if (k === 13) return [w * 0.48, 0, 1];
      if (k === 14) return [w * 0.39, w * 0.39 * side, 1];
      return [side * 0.16, w * 0.42, 1];
  }
}

export class ParticleOrb {
  private state: OrbState = "idle";
  private prev = 0;
  private started = 0;
  private last = 0;
  private frame = 0;
  private reduce = matchMedia("(prefers-reduced-motion: reduce)");
  private ctx: CanvasRenderingContext2D;
  private readonly dotScale: number;
  constructor(
    private canvas: HTMLCanvasElement,
    size: number,
  ) {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = canvas.height = Math.round(size * dpr);
    canvas.style.width = canvas.style.height = size + "px";
    this.ctx = canvas.getContext("2d")!;
    // Keep the small sidebar particles legible at 1x display density.
    this.dotScale = size <= 48 ? 1.45 : 1;
    const scale = canvas.width / 124;
    this.ctx.setTransform(scale, 0, 0, scale, canvas.width / 2, canvas.height / 2);
    document.addEventListener("visibilitychange", this.redraw);
    this.reduce.addEventListener("change", this.redraw);
    this.redraw();
  }
  destroy() {
    cancelAnimationFrame(this.frame);
    document.removeEventListener("visibilitychange", this.redraw);
    this.reduce.removeEventListener("change", this.redraw);
  }
  setState(next: OrbState) {
    if (next === this.state) return;
    this.prev = this.index();
    this.state = next;
    this.started = performance.now();
    this.redraw();
  }
  private index() {
    return this.state === "processing" ? 2 : names.indexOf(this.state);
  }
  redraw = () => {
    cancelAnimationFrame(this.frame);
    if (!document.hidden) this.frame = requestAnimationFrame(this.draw);
  };
  private draw = (now: number) => {
    if (document.hidden || !this.canvas.getClientRects().length) return;
    if (now - this.last < 32 && !this.reduce.matches) {
      this.frame = requestAnimationFrame(this.draw);
      return;
    }
    this.last = now;
    const ctx = this.ctx,
      prev = this.prev,
      ph = this.index();
    const f = this.reduce.matches ? 1 : Math.min(1, Math.max(0, (now - this.started) / 470)),
      mix = 1 - (1 - f) ** 3,
      t = this.reduce.matches ? 1 : now / 1000,
      col = phaseColor(this.state);
    ctx.clearRect(-62, -62, 124, 124);
    const pts = [];
    for (let i = 0; i < N; i++) {
      let b = pos(ph, i, t),
        a = f < 1 ? pos(prev, i, t) : b;
      pts.push(b.map((q, h) => (a[h] + (q - a[h]) * mix) * (h === 2 ? 1 : 45)));
    }
    ctx.fillStyle = col;
    ctx.strokeStyle = col;
    if ([3, 4, 6, 7].includes(ph)) {
      ctx.lineWidth = 0.65;
      for (let i = 0; i < N; i++) {
        let p = pts[i];
        for (let j = 1; j < 7 && i + j < N; j++) {
          const q = pts[i + j],
            d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2;
          if (d > 510) continue;
          ctx.globalAlpha = (1 - d / 510) * 0.39;
          ctx.beginPath();
          ctx.moveTo(p[0], p[1]);
          ctx.lineTo(q[0], q[1]);
          ctx.stroke();
        }
      }
    }
    for (let i = 0; i < N; i++) {
      let [x, y, z] = pts[i];
      ctx.globalAlpha = Math.max(0.14, Math.min(1, 0.59 + z * 0.39));
      ctx.beginPath();
      ctx.arc(x, y, this.dotScale * Math.max(0.52, 1.18 + z * 0.7 + (i % 9 === 0 ? 0.32 : 0)), 0, TAU);
      ctx.fill();
    }

    ctx.globalAlpha = 1;
    if (!this.reduce.matches && (f < 1 || (ph > 0 && ph < 12))) this.frame = requestAnimationFrame(this.draw);
  };
}
