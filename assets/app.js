/* ==========================================================================
   paiban playground
   文本不离开浏览器：输入 -> 规则内核 -> 差异视图 + 报告。
   ========================================================================== */

import { lint, diffChars, RULES } from "../src/paiban.mjs";

const $ = (id) => document.getElementById(id);

const els = {
  input: $("input"),
  output: $("output"),
  report: $("report"),
  chips: $("rule-chips"),
  score: $("score"),
  scoreNum: $("score-num"),
  scoreLabel: $("score-label"),
  metaIn: $("meta-in"),
  metaOut: $("meta-out"),
  metaRules: $("meta-rules"),
  table: $("rule-table"),
  toast: $("toast")
};

const SAMPLE = [
  "# 部署说明",
  "",
  "这个服务用Go写成,依赖3个外部API.启动前请确认端口8080没有被占用...",
  "",
  "## 步骤",
  "",
  "1. 执行`docker compose up -d`把容器拉起来",
  "2. 打开http://localhost:8080/health检查状态,返回OK就说明正常",
  '3. 如果报错"connection refused",先看看日志',
  "",
  "注意:不要在生产环境直接改配置--会被下一次发布覆盖!!",
  "",
  "```bash",
  "docker compose logs -f --tail=100   # 注释里的中文,别动",
  "```",
  "",
  "更多细节参考https://example.com/docs/a,b?x=1页面。"
].join("\n");

const state = {
  enabled: new Set(RULES.map((r) => r.id)),
  text: "",
  result: null
};

/* ------------------------------------------------------------------ 渲染 */

function toast(message) {
  els.toast.textContent = message;
  els.toast.classList.add("on");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => els.toast.classList.remove("on"), 1700);
}

function renderChips() {
  const frag = document.createDocumentFragment();
  for (const rule of RULES) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = `chip level-${rule.level}${state.enabled.has(rule.id) ? " is-on" : ""}`;
    chip.textContent = rule.short || rule.title;
    chip.title = `${rule.title}｜${rule.spec}`;
    chip.setAttribute("aria-pressed", state.enabled.has(rule.id) ? "true" : "false");
    chip.addEventListener("click", () => {
      if (state.enabled.has(rule.id)) state.enabled.delete(rule.id);
      else state.enabled.add(rule.id);
      chip.classList.toggle("is-on", state.enabled.has(rule.id));
      chip.setAttribute("aria-pressed", state.enabled.has(rule.id) ? "true" : "false");
      run();
    });
    frag.appendChild(chip);
  }
  els.chips.replaceChildren(frag);
}

function renderTable() {
  const frag = document.createDocumentFragment();
  const levelText = { error: "错误", warn: "警告", hint: "提示" };
  RULES.forEach((rule, i) => {
    const row = document.createElement("div");
    row.className = "rule-row";

    const no = document.createElement("span");
    no.className = "no";
    no.textContent = String(i + 1).padStart(2, "0");

    const rid = document.createElement("span");
    rid.className = "rid";
    rid.textContent = rule.id;

    const title = document.createElement("span");
    title.className = "rtitle";
    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = levelText[rule.level];
    title.append(badge, document.createTextNode(rule.title));

    const spec = document.createElement("span");
    spec.className = "rspec";
    spec.textContent = rule.spec;

    row.append(no, rid, title, spec);
    frag.appendChild(row);
  });
  els.table.replaceChildren(frag);
}

/** 把差异渲染成文本节点 + ins/del */
function renderDiff(before, after) {
  const frag = document.createDocumentFragment();
  const parts = diffChars(before, after);
  for (const part of parts) {
    if (part.type === "same") {
      frag.appendChild(document.createTextNode(part.text));
      continue;
    }
    const span = document.createElement("span");
    span.className = part.type === "add" ? "ins" : "del";
    span.textContent = part.text;
    frag.appendChild(span);
  }
  return frag;
}

function placeholder(text) {
  const p = document.createElement("span");
  p.className = "placeholder";
  p.textContent = text;
  return p;
}

function renderReport(result) {
  if (!result.issues.length) {
    const note = document.createElement("div");
    note.className = "clean-note";
    note.textContent = "✓ 没有发现排版问题。";
    els.report.replaceChildren(note);
    return;
  }

  const order = { error: 0, warn: 1, hint: 2 };
  const levelText = { error: "错误", warn: "警告", hint: "提示" };
  const frag = document.createDocumentFragment();

  for (const issue of [...result.issues].sort((a, b) => order[a.level] - order[b.level])) {
    const card = document.createElement("div");
    card.className = `issue level-${issue.level}`;

    const top = document.createElement("div");
    top.className = "issue-top";

    const level = document.createElement("span");
    level.className = "issue-level";
    level.textContent = levelText[issue.level];

    const title = document.createElement("span");
    title.className = "issue-title";
    title.textContent = issue.title;

    const count = document.createElement("span");
    count.className = "issue-count";
    count.textContent = `×${issue.count}`;

    top.append(level, title, count);

    const why = document.createElement("p");
    why.className = "issue-why";
    why.textContent = issue.why;

    const spec = document.createElement("p");
    spec.className = "issue-spec";
    const where = issue.lines && issue.lines.length
      ? `第 ${issue.lines.slice(0, 8).join("、")} 行${issue.lines.length > 8 ? " 等" : ""} · `
      : "";
    spec.textContent = where + "依据：" + issue.spec;

    const samples = document.createElement("ul");
    samples.className = "issue-samples";
    for (const sample of issue.samples) {
      const li = document.createElement("li");
      const before = document.createElement("span");
      before.textContent = sample.before.replace(/\n/g, "⏎");
      const arrow = document.createElement("span");
      arrow.className = "arrow";
      arrow.textContent = "→";
      const after = document.createElement("span");
      after.textContent = sample.after.replace(/\n/g, "⏎");
      li.append(before, arrow, after);
      samples.appendChild(li);
    }

    card.append(top, why, spec, samples);
    frag.appendChild(card);
  }

  els.report.replaceChildren(frag);
}

function renderMeta(result) {
  const chars = state.text.length;
  els.metaIn.textContent = `${chars} 字 · ${state.text.split("\n").length} 行`;

  if (!chars) {
    els.metaOut.textContent = "—";
    return;
  }

  let added = 0;
  let removed = 0;
  for (const part of diffChars(state.text, result.output)) {
    if (part.type === "add") added += part.text.length;
    if (part.type === "del") removed += part.text.length;
  }
  els.metaOut.textContent = `+${added} / −${removed}`;
}

function renderScore(result) {
  const total = result.total;
  els.scoreNum.textContent = String(total);
  els.score.classList.toggle("is-clean", total === 0 && state.text.length > 0);
  els.scoreLabel.textContent = !state.text.trim()
    ? "等待输入"
    : total === 0
      ? "处问题 · 干净"
      : `处问题 · 涉及 ${result.issues.length} 条规则`;
}

/* ------------------------------------------------------------------ 主流程 */

let timer = 0;

function run() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    state.text = els.input.value;

    if (!state.text.trim()) {
      state.result = null;
      els.output.replaceChildren(placeholder("修好的文本会出现在这里，绿色是新增，红色是删掉的。"));
      els.report.replaceChildren(placeholder("还没有检查任何文本。"));
      els.scoreNum.textContent = "—";
      els.score.classList.remove("is-clean");
      els.scoreLabel.textContent = "等待输入";
      els.metaIn.textContent = "0 字";
      els.metaOut.textContent = "—";
      return;
    }

    const result = lint(state.text, { rules: [...state.enabled] });
    state.result = result;

    els.output.replaceChildren(renderDiff(state.text, result.output));
    renderReport(result);
    renderScore(result);
    renderMeta(result);
  }, 140);
}

/* -------------------------------------------------------------------- 按钮 */

function copyOutput() {
  const text = state.result ? state.result.output : "";
  if (!text) {
    toast("还没有可复制的内容");
    return;
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(
      () => toast("修复结果已复制"),
      () => fallbackCopy(text)
    );
  } else {
    fallbackCopy(text);
  }
}

function fallbackCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.cssText = "position:fixed;top:-1000px";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch (err) {
    ok = false;
  }
  ta.remove();
  toast(ok ? "修复结果已复制" : "复制失败，请手动选择");
}

function boot() {
  renderChips();
  renderTable();
  els.metaRules.textContent = `${RULES.length} 条规则`;

  const showDel = $("show-del");
  showDel.addEventListener("change", () => {
    els.output.classList.toggle("show-del", showDel.checked);
  });

  els.input.addEventListener("input", run);
  els.input.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      copyOutput();
    }
  });

  $("btn-copy").addEventListener("click", copyOutput);

  $("btn-sample").addEventListener("click", () => {
    els.input.value = SAMPLE;
    run();
    els.input.focus();
  });

  $("btn-clear").addEventListener("click", () => {
    els.input.value = "";
    run();
    els.input.focus();
  });

  /* 首屏给一段现成的例子，让人一进来就明白这东西在干什么 */
  els.input.value = SAMPLE;
  run();
}

boot();
