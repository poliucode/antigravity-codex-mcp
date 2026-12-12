<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  LayoutGrid,
  Boxes,
  ChartPie,
  Cable,
  History,
  MessagesSquare,
  Settings2,
  Sun,
  Moon,
  PanelRight,
  ArrowLeft,
  Check,
  CircleCheck,
  ChevronRight,
  FileText,
  Sparkles,
  Minus,
  Star,
  RefreshCw,
  Terminal,
  Activity,
  Clock,
  Layers,
  Zap,
} from "lucide-vue-next";
import { pathParts } from "../src/path-text";
import { phaseColor } from "../src/particle-orb";
import { sessionWave } from "../src/session-wave";
import { trendPlot, modelMix, type ChartMetric } from "../src/monitor";
import { formatTokens } from "../src/format";
import Orb from "./Orb.vue";
import { useStudio } from "./store";
const s = useStudio();
const file = computed(() => pathParts(s.task.file));
const nav = [
  "概览",
  "模型管理",
  "额度中心",
  "模型接入",
  "调用历史",
  "会话管理",
  "系统设置",
];
const icons = [
  LayoutGrid,
  Boxes,
  ChartPie,
  Cable,
  History,
  MessagesSquare,
  Settings2,
];
const page = ref(0),
  slot = ref(1),
  query = ref(""),
  efforts = ref(["high", "medium"]),
  favorites = ref(false),
  days = ref(7),
  updated = ref("14:17");
const names = ["思考中", "读取文件", "运行测试", "已完成", "已取消"];
const phases = ["thinking", "read", "testing", "completed", "cancelled"] as const;
const phase = computed(() => phases[s.task.phase]);
const steps = computed(() => ["分析任务", "读取工作区", "运行验证"].slice(
  0, (s.task.phase === 4 ? s.task.stoppedAt : s.task.phase) + 1,
));
function cancelDemo() {
  s.task.stoppedAt = s.task.phase;
  s.task.phase = 4;
}
const source = (i: number) => (i < 2 ? "Codex" : "DeepSeek");
const quota = (i: number) =>
  i < 2 ? ["5h 剩余 25%", "周剩余 88%"] : ["钱包 ¥9.97"];
const filtered = computed(() =>
  s.models
    .map((name, i) => ({ name, i }))
    .filter(
      ({ name, i }) =>
        (!favorites.value || s.stars.includes(i)) &&
        (name + source(i)).toLowerCase().includes(query.value.toLowerCase()),
    )
    .sort((a, b) => +s.stars.includes(b.i) - +s.stars.includes(a.i)),
);
const metric = ref<ChartMetric>("calls");
const metrics = ["calls", "tokens"] as const;
const activeTask = computed(() => s.sessions.find(task => task.phase < 3) ?? s.task);
const series = computed(() => {
  const tokens = [340, 90, 420, 660, 310, 220, 500, 400, 920, 520, 1060, 500, 880, 340];
  return [2, 1, 4, 6, 3, 2, 5, 2, 5, 3, 7, 4, 6, 2].map((calls, i) => {
    const date = new Date(Date.UTC(2026, 10, 29 + i)).toISOString().slice(0, 10);
    return { date, label: date.slice(5), calls, tokens: tokens[i] * 1000, failed: +[8, 10, 11].includes(i) };
  }).slice(-days.value);
});
const distribution = computed(() =>
  (days.value === 7 ? [17, 7, 4, 1] : [28, 14, 7, 3]).map((calls, i) => ({
    calls, model: s.models[i],
    total_tokens: (days.value === 7 ? [2170, 1310, 850, 290] : [3450, 2120, 1090, 500])[i] * 1000,
  })),
);
const cards = computed(() => {
  const calls = series.value.reduce((sum, day) => sum + day.calls, 0);
  const failed = series.value.reduce((sum, day) => sum + day.failed, 0);
  const tokens = series.value.reduce((sum, day) => sum + day.tokens, 0);
  return [
    ["调用次数", calls, "今日 2 次"],
    ["Token 用量", formatTokens(tokens), "68% 缓存命中"],
    ["成功率", Math.round((1 - failed / calls) * 100) + "%", `${calls - failed} 成功 · ${failed} 失败`],
    ["平均耗时", days.value === 7 ? "7m 08s" : "6m 29s", "P95 22m 53s"],
  ];
});
function open(i: number) {
  s.current = i;
  s.panel = true;
}
const picker = ref(false);
watch(
  () => s.current,
  () => {
    picker.value = false;
  },
);
function setRoute(index: number, model: number) {
  s.routes[index] = model;
  if (model >= 2) efforts.value[index] = "";
}
function choose(i: number) {
  if (s.panel) {
    overrides.value[s.current] = i;
    picker.value = false;
  } else setRoute(slot.value, i);
}
const overrides = ref<Record<number, number>>({});
const selected = computed(() =>
  s.panel ? (overrides.value[s.current] ?? s.routes[1]) : s.routes[slot.value],
);
</script>
<template>
  <div class="shell"
    :class="{ dark: s.dark, monitor: !s.panel, compact: s.panel, 'session-view': s.panel }"
    :style="s.panel ? { '--phase': phaseColor(phase) } : {}"
  >
    <aside v-if="!s.panel">
      <h2><span class="orbit-logo" /> Orbit</h2>
      <small>工作空间</small>
      <button
        v-for="(label, i) in nav"
        :class="{ active: page === i }"
        @click="page = i"
        :title="label"
      >
        <component :is="icons[i]" /><span>{{ label }}</span>
      </button>
      <footer><i /> 本地工作台 · 预览</footer>
    </aside>
    <main>
      <header>
        <button
          v-if="s.panel"
          @click="
            s.panel = false;
            picker = false;
          "
          title="返回工作台"
        >
          <ArrowLeft />
        </button>
        <div v-if="s.panel" class="conversation">
          <h1>当前会话</h1>
          <small>CodexMCP / {{ s.task.name }}</small>
        </div>
        <h1 v-else>{{ nav[page] }}</h1>
        <select v-if="!s.panel && !page" v-model="days" aria-label="统计区间">
          <option :value="7">最近 7 天</option>
          <option :value="14">最近 14 天</option>
        </select>
        <button @click="s.dark = !s.dark" title="切换主题">
          <Sun v-if="s.dark" /><Moon v-else />
        </button>
        <button v-if="!s.panel" @click="open(s.sessions.indexOf(activeTask))" class="border btn" title="任务面板">
          <PanelRight /><span>任务面板</span>
        </button>
      </header>
      <template v-if="s.panel">
        <div class="hero signal-row" :data-live="s.task.phase < 3">
          <Orb :state="phase" />
          <h2 class="signal-title" role="status">{{ names[s.task.phase] }}</h2>
          <span class="wave-slot" v-html="sessionWave" />
        </div>
        <button class="wide border model-tile" @click="picker = !picker" :aria-expanded="picker">
          <span class="model-symbol"><Layers /></span>
          <div class="model-info">
            {{ s.models[s.task.model] }}
            <small class="model-meta">
              <span>{{ source(s.task.model) }}</span>
              <span v-for="part in quota(s.task.model)" :key="part">{{ part }}</span>
            </small>
            <small v-if="overrides[s.current] != null">下轮使用 {{ s.models[selected] }}</small>
          </div>
          <ChevronRight class="model-arrow" />
        </button>
        <template v-if="!picker">
          <section>
            <h3 class="section-label"><Activity />执行过程<span class="count">{{ steps.length }}</span></h3>
            <ol class="timeline">
              <li v-for="(label, i) in steps" :key="label" class="event"
                :class="{ live: i === s.task.phase, stopped: s.task.phase === 4 && i === steps.length - 1 }">
                <span class="node">
                  <Activity v-if="i === s.task.phase" />
                  <Minus v-else-if="s.task.phase === 4 && i === steps.length - 1" />
                  <Check v-else />
                </span>
                <span class="event-label">{{ label }}</span>
              </li>
            </ol>
          </section>
          <section v-if="s.task.phase === 3" class="session-result">
            <h3 class="section-label"><Sparkles />执行结果</h3>
            <p>{{ s.task.summary }}</p>
            <div class="line file">
              <FileText /><span>{{ file[0] }}<span class="file-tail">{{ file[1] }}</span></span>
            </div>
          </section>
          <small class="session-stats"><Clock />{{ s.task.time }}<Zap />{{ s.task.tokens }} tokens</small>
          <div class="row demo">
            模拟演示<button v-if="s.task.phase < 3" @click="cancelDemo">
              取消</button
            ><button
              class="primary"
              @click="
                s.task.phase >= 3
                  ? ((s.task.phase = 0), (s.task.model = selected))
                  : s.task.phase++
              "
            >
              {{ s.task.phase >= 3 ? "下一轮" : "下一步" }}
            </button>
          </div>
        </template></template
      >
      <template v-else-if="page === 0">
        <section class="monitor-banner" :data-live="activeTask.phase < 3"
          :style="{ '--phase': phaseColor(phases[activeTask.phase]) }">
          <div class="monitor-signal">
            <Orb :state="phases[activeTask.phase]" />
            <div class="signal-copy">
              <div class="signal-caption"><b>{{ names[activeTask.phase] }}</b>{{ activeTask.time }} · 模拟数据</div>
              <div id="orb-sub">{{ activeTask.title }}</div>
              <div id="orb-ctx"><span>CodexMCP</span><span>{{ activeTask.name }}</span><span>{{ s.models[activeTask.model] }}</span></div>
            </div>
            <span class="wave-slot" v-html="sessionWave" />
          </div>
        </section>
        <div class="kpi-grid">
          <article class="monitor-panel kpi-card" v-for="([label, value, note], i) in cards" :key="i">
            <div class="kpi-head">
              <h2>{{ label }}</h2>
              <span class="kpi-icon"><component :is="[Activity, Zap, CircleCheck, Clock][i]" /></span>
            </div>
            <div class="kpi-value">{{ value }}</div>
            <div class="kpi-foot">{{ note }}</div>
          </article>
        </div>
        <div class="analytics">
          <section class="monitor-panel trend-panel">
            <div class="monitor-heading">
              <h2>近 {{ days }} 天趋势</h2>
              <div class="metric-switch" role="group" aria-label="趋势指标">
                <button v-for="m in metrics" :key="m" :aria-pressed="metric === m" @click="metric = m">
                  {{ m === "calls" ? "调用数" : "Token 量" }}
                </button>
              </div>
            </div>
            <div id="overview-chart" v-html="trendPlot(series, metric, true)" />
          </section>
          <section class="monitor-panel mix-panel">
            <div class="monitor-heading">
              <h2>模型调用分布</h2><button class="monitor-link" @click="page = 1">选择模型 ↗</button>
            </div>
            <div v-html="modelMix(distribution, true)" />
            <details class="model-details">
              <summary>模型用量明细 · {{ distribution.length }} 个模型</summary>
              <div v-for="m in distribution" :key="m.model" class="row mix-detail">
                <b>{{ m.model }}</b>{{ m.calls }} 次调用 · {{ formatTokens(m.total_tokens) }} tokens
              </div>
            </details>
          </section>
        </div>
      </template>
      <article class="monitor-panel recent-panel" v-if="!s.panel && [0, 4, 5].includes(page)">
        <div class="monitor-heading">
          <h2>{{ page === 5 ? "工作区会话" : "最近任务" }}</h2>
          <button class="monitor-link" v-if="!page" @click="page = 4">查看历史 →</button>
        </div>
        <button class="wide task recent-row" v-for="(task, i) in s.sessions" :key="task.name" @click="open(i)">
          <span class="recent-state" :data-state="phases[task.phase]"><span />{{ names[task.phase] }}</span>
          <span class="recent-name">{{ page === 5 ? task.name : task.title }}</span>
          <span class="recent-model">{{ s.models[task.model] }}</span>
          <span>{{ task.time }}</span><ChevronRight />
        </button>
      </article>
      <template v-if="!s.panel && page === 1">
        <section class="studio-routes">
          <h3><Layers />默认模型路由</h3>
          <div class="routing-grid">
            <article v-for="(m, i) in s.routes" :key="i" class="routing-card">
              <div class="route-label">
                <Terminal v-if="i" /><MessagesSquare v-else />
                <h3>{{ i ? "编码任务" : "问答" }}</h3>
                <small>{{ i ? "codex_run_task" : "codex_ask" }}</small>
              </div>
              <div class="field">
                <label :for="'route-' + i">模型</label>
                <select :id="'route-' + i" :value="m"
                  @change="setRoute(i, Number(($event.target as HTMLSelectElement).value))">
                  <optgroup v-for="(provider, g) in ['Codex', 'DeepSeek']" :key="provider" :label="provider">
                    <option v-for="(model, j) in s.models.slice(g * 2, g * 2 + 2)" :key="model"
                      :disabled="!s.enabled[g]" :value="g * 2 + j">{{ model }}</option>
                  </optgroup>
                </select>
              </div>
              <div class="field">
                <label :for="'effort-' + i">推理等级</label>
                <select :id="'effort-' + i" v-model="efforts[i]" :disabled="m >= 2">
                  <option value="">{{ m >= 2 ? "自动" : "跟随默认" }}</option>
                  <option v-for="v in ['low', 'medium', 'high']" :key="v">{{ v }}</option>
                </select>
              </div>
            </article>
          </div>
        </section>
        <section class="catalog-section">
          <div class="catalog-toolbar">
            <h3 class="section-title"><LayoutGrid />可用模型</h3>
            <select v-model="slot" aria-label="任务类型">
              <option :value="1">编码任务</option>
              <option :value="0">问答</option>
            </select>
            <input type="search" aria-label="搜索模型" v-model="query" placeholder="搜索模型或账户" />
            <button class="btn" @click="favorites = !favorites" :aria-pressed="favorites" title="仅收藏"><Star /></button>
          </div>
          <p>选择后更新该类任务的默认模型，运行中的任务保持不变。</p>
          <div class="catalog-head"><span>模型</span><span>来源</span><span>连接</span><span>可用额度</span></div>
          <div id="model-results">
            <div class="picker-row" v-for="{ name, i } in filtered" :key="i">
              <button class="favorite" :aria-label="'收藏 ' + name" :aria-pressed="s.stars.includes(i)"
                @click="s.stars = s.stars.includes(i) ? s.stars.filter(x => x !== i) : [...s.stars, i]">
                {{ s.stars.includes(i) ? "★" : "☆" }}
              </button>
              <button class="model-choice" :aria-pressed="i === selected" :disabled="!s.enabled[+(i >= 2)]" @click="choose(i)">
                <span class="choice-name"><b>{{ name }}</b></span>
                <span class="choice-source">{{ source(i) }}</span>
                <span class="choice-mode">{{ s.enabled[+(i >= 2)] ? "已启用" : "已停用" }}</span>
                <span class="choice-quota">{{ s.enabled[+(i >= 2)] ? (i < 2 ? "5h 剩余 25%" : "¥9.97") : "—" }}</span>
              </button>
            </div>
            <p v-if="!filtered.length">没有匹配的模型</p>
          </div>
        </section>
      </template>
      <template v-if="s.panel && picker">
        <article>
          <div class="row">
            <input type="search" aria-label="搜索模型"
              v-model="query"
              placeholder="搜索模型或账户"
            /><button
              @click="favorites = !favorites"
              :class="{ active: favorites }"
              title="仅收藏"
            >
              <Star />
            </button>
          </div>
          <p>
            仅下轮会话生效
          </p>
          <div class="line" v-for="{ name, i } in filtered">
            <button
              @click="
                s.stars = s.stars.includes(i)
                  ? s.stars.filter((x) => x !== i)
                  : [...s.stars, i]
              "
              title="收藏"
            >
              <Star
                :fill="s.stars.includes(i) ? 'currentColor' : 'none'"
              /></button
            ><button
              class="wide"
              :disabled="!s.enabled[+(i >= 2)]"
              @click="choose(i)"
            >
              <div>
                {{ name
                }}<small
                  >{{ source(i) }} ·
                  {{ s.enabled[+(i >= 2)] ? quota(i).join(" · ") : "连接已停用" }}</small
                >
              </div>
              <Check v-if="selected === i" />
            </button>
          </div>
          <p v-if="!filtered.length">没有匹配的模型</p>
        </article>
      </template>
      <template v-if="!s.panel && [2, 3].includes(page)">
        <div class="row">
          <small>模拟数据 · {{ updated }}</small
          ><button @click="updated = new Date().toLocaleTimeString()">
            <RefreshCw />模拟刷新
          </button>
        </div>
        <div class="split">
          <article v-for="(name, i) in ['Codex', 'DeepSeek']">
            <div class="row">
              <h3>{{ name }}</h3>
              <small>{{ i ? "API" : "Plus" }}</small>
            </div>
            <label v-if="page === 3"
              >启用连接<input class="ui-switch" type="checkbox" role="switch" v-model="s.enabled[i]"
            /></label>
            <p v-if="!s.enabled[i]">已停用</p>
            <template v-else-if="page === 2"
              ><template v-if="!i"
                ><div v-for="(v, j) in [25, 88]">
                  <div class="row">
                    {{ j ? "周额度" : "5 小时" }}<b>剩余 {{ v }}%</b>
                  </div>
                  <div class="track">
                    <div :style="{ width: v + '%' }" />
                  </div></div></template
              ><template v-else
                ><strong>¥ 9.97</strong>
                <p>充值 ¥9.97　赠送 ¥0.00</p></template
              ></template
            >
            <small>{{ s.models.slice(i * 2, i * 2 + 2).join(" · ") }}</small>
          </article>
        </div></template
      >
      <article v-if="!s.panel && page === 6">
        <h3>显示与权限 · 模拟设置</h3>
        <div class="settings-list">
          <div class="setting-row" v-for="([label, desc], i) in [
            ['自动刷新','定时同步任务状态和用量。'],
            ['显示账户额度','在额度中心显示订阅和账户余额。'],
            ['允许修改文件','允许第三方模型修改工作区中的文件。'],
            ['允许执行命令','允许第三方模型在本地执行终端命令。'],
          ]" :key="i">
            <div class="setting-info"><span class="setting-title">{{ label }}</span><span class="setting-desc">{{ desc }}</span></div>
            <input class="ui-switch" role="switch" :aria-label="label" type="checkbox" v-model="s.options[i]" />
          </div>
        </div>
      </article>
    </main>
  </div>
</template>
