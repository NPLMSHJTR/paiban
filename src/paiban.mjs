/**
 * paiban — 中文排版体检与自动修复。
 *
 * 纯函数式：`lint(text)` 给出问题清单，`fix(text)` 给出修好的文本。
 * 零依赖，Node 与浏览器通用（原生 ESM）。
 *
 * 设计前提：**宁可不改，也不改坏。** 代码块、行内代码、URL、HTML 标签、
 * Markdown 链接地址、YAML front matter 先做保护，规则只在剩下的正文片段上运行；
 * 每跑完一条规则就重新计算一次保护范围，避免文本长度变化后掩码错位。
 *
 * @module paiban
 */

/* ------------------------------------------------------------------ 字符类 */

/** 中日韩统一表意文字（含扩展 A 与兼容区） */
const CJK = "\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff";
const CJK_RE = new RegExp(`[${CJK}]`);

/** 全角标点：出现在这些符号旁边的空格通常是多余的 */
const FULL = "，。！？；：、（）【】《》〈〉「」『』“”‘’…—～·";
const FULL_OPEN = "（【《〈「『“‘";
const FULL_CLOSE = "）】》〉」』”’";

/* ------------------------------------------------------------------- 保护层 */

/**
 * 标出「不能动」的字符位置。
 * @param {string} text
 * @returns {Uint8Array} 与 text 等长，1 表示受保护
 */
export function protectedMask(text) {
  const mask = new Uint8Array(text.length);
  const mark = (start, end) => {
    const a = Math.max(0, start);
    const b = Math.min(text.length, end);
    for (let i = a; i < b; i++) mask[i] = 1;
  };

  /* 围栏代码块：逐行扫描，``` 与 ~~~ 各自配对 */
  let pos = 0;
  let open = false;
  let openAt = 0;
  let fence = "";
  while (pos <= text.length) {
    const nl = text.indexOf("\n", pos);
    const end = nl === -1 ? text.length : nl;
    const line = text.slice(pos, end);
    const m = /^[ \t]*(`{3,}|~{3,})/.exec(line);
    if (!open && m) {
      open = true;
      openAt = pos;
      fence = m[1][0];
    } else if (open && m && m[1][0] === fence) {
      open = false;
      mark(openAt, end);
    }
    if (nl === -1) break;
    pos = nl + 1;
  }
  if (open) mark(openAt, text.length);

  /* YAML front matter */
  if (/^---\r?\n/.test(text)) {
    const end = text.indexOf("\n---", 3);
    if (end !== -1) mark(0, end + 4);
  }

  /* 行内代码 */
  for (const m of text.matchAll(/`[^`\n]*`/g)) mark(m.index, m.index + m[0].length);

  /* 裸 URL：用「允许字符」正向匹配，比排除法稳——全角括号、中文都不会被卷进去；
     末尾的句号、逗号属于句子而不是链接，切掉 */
  for (const m of text.matchAll(/\bhttps?:\/\/[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+/g)) {
    let end = m.index + m[0].length;
    while (end > m.index + 8 && /[.,;:!?]/.test(text[end - 1])) end--;
    mark(m.index, end);
  }

  /* HTML / JSX 标签 */
  for (const m of text.matchAll(/<\/?[a-zA-Z][^>\n]*>/g)) mark(m.index, m.index + m[0].length);

  /* Markdown 链接与图片的地址部分：](...) 内的内容不动 */
  for (const m of text.matchAll(/\]\([^)\n]*\)/g)) mark(m.index + 1, m.index + m[0].length);

  return mask;
}

/** 只对未受保护的片段执行 fn，再拼回整段 */
function mapSafe(text, mask, fn) {
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (mask[i]) {
      out += text[i];
      i++;
      continue;
    }
    let j = i;
    while (j < text.length && !mask[j]) j++;
    out += fn(text.slice(i, j));
    i = j;
  }
  return out;
}

/* --------------------------------------------------------------- 替换工具 */

/** 展开替换模板里的 $1..$9（String.replace 的函数形式不会自动展开） */
function expand(template, groups) {
  return template.replace(/\$(\d|\$)/g, (whole, d) =>
    d === "$" ? "$" : groups[Number(d) - 1] ?? ""
  );
}

/** 跑一条正则，返回 null 表示完全没有改动 */
function sub(str, re, replacement) {
  let count = 0;
  const samples = [];
  const out = str.replace(re, (...args) => {
    const matched = args[0];
    const groups = args.slice(1, Math.max(1, args.length - 2));
    const replaced = typeof replacement === "function"
      ? replacement(...args)
      : expand(replacement, groups);
    if (replaced !== matched) {
      count++;
      if (samples.length < 3) samples.push({ before: matched, after: replaced });
    }
    return replaced;
  });
  return count ? { out, count, samples } : null;
}

/** 把多次 sub 串起来，统计累加 */
function chain(str, steps) {
  let text = str;
  let count = 0;
  const samples = [];
  for (const step of steps) {
    const r = step(text);
    if (!r) continue;
    text = r.out;
    count += r.count;
    for (const s of r.samples) if (samples.length < 3) samples.push(s);
  }
  return count ? { out: text, count, samples } : null;
}

/* ------------------------------------------------------------------- 规则 */

/** 省略号：三个英文句点或多个句号都统一成「……」 */
function ellipsis(str) {
  return chain(str, [
    (s) => sub(s, new RegExp(`([${CJK}])[。]{2,}`, "g"), "$1……"),
    (s) => sub(s, new RegExp(`([${CJK}])\\.{3,}`, "g"), "$1……"),
    (s) => sub(s, new RegExp(`\\.{3,}(?=[${CJK}])`, "g"), "……"),
    /* 单个「…」补成两个，已是两个的不动 */
    (s) => sub(s, new RegExp(`([${CJK}])…(?!…)`, "g"), "$1……")
  ]);
}

/** 破折号：中文语境的 -- 应为「——」 */
function dash(str) {
  return chain(str, [
    (s) => sub(s, new RegExp(`([${CJK}])--`, "g"), "$1——"),
    (s) => sub(s, new RegExp(`--(?=[${CJK}])`, "g"), "——")
  ]);
}

/** 重复标点收敛成一个（半角与全角都处理，且跑在全角化之前） */
function repeatedPunct(str) {
  return chain(str, [
    (s) => sub(s, /([!?！？])[!?！？]+/g, "$1"),
    (s) => sub(s, /([，。、,])[，。、,]{1,}/g, "$1")
  ]);
}

/** 中文语境里的半角标点换成全角 */
function halfwidthPunct(str) {
  const pairs = [
    [",", "，", false],
    [";", "；", false],
    [":", "：", false],
    ["?", "？", true],
    ["!", "！", true],
    [".", "。", true]
  ];
  /* 前面是汉字，或者刚闭合的全角引号/括号（“refused”, 这种很常见） */
  const before = `${CJK}）】》〉」』”’`;
  const steps = pairs.map(([from, to, escape]) => {
    const lit = escape ? "\\" + from : from;
    return (s) =>
      sub(s, new RegExp(`([${before}])${lit}(?=[ \\t\\n${CJK}]|$)`, "g"), `$1${to}`);
  });

  /* 英文缩写后面接中文时，句点也该是句号："API.启动" -> "API。启动" */
  steps.push((s) =>
    sub(s, new RegExp(`([A-Za-z0-9])\\.(?=[${CJK}])`, "g"), "$1。")
  );
  return chain(str, steps);
}

/**
 * 直引号改弯引号。
 * 按行处理：只在整行含中文、且引号成对时才替换，奇数个则放过。
 */
function straightQuotes(str) {
  const lines = str.split("\n");
  let count = 0;
  const samples = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.includes('"') || !CJK_RE.test(line)) continue;
    const quotes = line.match(/"/g) || [];
    if (quotes.length < 2 || quotes.length % 2 !== 0) continue;
    let open = true;
    const next = line.replace(/"/g, () => {
      const ch = open ? "\u201c" : "\u201d";
      open = !open;
      return ch;
    });
    count += quotes.length / 2;
    if (samples.length < 3) samples.push({ before: line, after: next });
    lines[i] = next;
  }
  return count ? { out: lines.join("\n"), count, samples } : null;
}

/** 全角标点旁边的空格是多余的（只动同一行内的空格，绝不合并换行） */
function punctSpace(str) {
  return chain(str, [
    (s) => sub(s, new RegExp(`([${CJK}])[ \\t]+([${FULL}])`, "g"), "$1$2"),
    /* 全角标点后面不该再有空格——不管后面接的是汉字、数字还是拉丁字母 */
    (s) => sub(s, new RegExp(`([，。！？；：、])[ \\t]+`, "g"), "$1"),
    (s) => sub(s, new RegExp(`([${FULL_OPEN}])[ \\t]+`, "g"), "$1"),
    (s) => sub(s, new RegExp(`[ \\t]+([${FULL_CLOSE}])`, "g"), "$1"),
    /* 片段末尾的空格（后面紧跟行内代码或链接时常见） */
    (s) => sub(s, new RegExp(`([，。！？；：、])[ \\t]+$`), "$1")
  ]);
}

/** 中文与拉丁字母之间加空格 */
function cjkLatinSpace(str) {
  return chain(str, [
    (s) => sub(s, new RegExp(`([${CJK}])([A-Za-z])`, "g"), "$1 $2"),
    (s) => sub(s, new RegExp(`([A-Za-z])([${CJK}])`, "g"), "$1 $2")
  ]);
}

/** 中文与数字之间加空格 */
function cjkNumberSpace(str) {
  return chain(str, [
    (s) => sub(s, new RegExp(`([${CJK}])([0-9])`, "g"), "$1 $2"),
    (s) => sub(s, new RegExp(`([0-9])([${CJK}])`, "g"), "$1 $2")
  ]);
}

/**
 * 边界补空格。
 *
 * 保护层把正文切成片段，单条规则看不到「中文 | 行内代码 / 链接」这条缝，
 * 于是 `参考https://…` 与 `用`code`装` 会漏掉空格。这里按字符扫描补上，
 * 且只在**未受保护的中文**旁边动手：代码块里的中文因此不会被牵连。
 *
 * @returns {{out: string, count: number, samples: {before: string, after: string}[]}}
 */
function boundarySpacing(text, mask) {
  const isUrl = /^https?:\/\//;
  const isCode = /^`[^`\n]*`$/;

  let out = "";
  let count = 0;
  const samples = [];
  const lines = new Set();
  let line = 1;
  let i = 0;

  const lineAt = (idx) => {
    let n = 1;
    for (let k = 0; k < idx; k++) if (text.charCodeAt(k) === 10) n++;
    return n;
  };

  while (i < text.length) {
    if (mask[i] !== 1) {
      out += text[i];
      i++;
      continue;
    }

    let j = i;
    while (j < text.length && mask[j] === 1) j++;
    const run = text.slice(i, j);
    const spaced = isUrl.test(run) || isCode.test(run);
    const prev = out.length ? out[out.length - 1] : "";
    const next = text[j] || "";

    if (spaced && CJK_RE.test(prev)) {
      out += " ";
      count++;
      lines.add(lineAt(i));
      if (samples.length < 3) samples.push({ before: prev + run, after: prev + " " + run });
    }

    out += run;

    if (spaced && CJK_RE.test(next)) {
      out += " ";
      count++;
      lines.add(lineAt(j));
      if (samples.length < 3) samples.push({ before: run + next, after: run + " " + next });
    }

    i = j;
  }

  return { out, count, samples, lines: [...lines].sort((a, b) => a - b) };
}

/* ------------------------------------------------------------------ 规则表 */
/* 数组顺序就是应用顺序：先收敛形态，再换标点，最后才补空格——
   否则「好!!」会先被补成「好! !」这类奇怪的中间态。 */

export const RULES = [
  {
    id: "ellipsis",
    short: "省略号",
    level: "error",
    title: "省略号占两个字宽，不是三个句点",
    why: "中文省略号占两个汉字宽、共六个点。三个英文句点只在英文里成立，六个句号是误写。",
    spec: "GB/T 15834《标点符号用法》",
    run: ellipsis
  },
  {
    id: "dash",
    short: "破折号",
    level: "warn",
    title: "破折号写作「——」",
    why: "中文破折号是连续两条、各占一个字宽。用 -- 或单个 — 在正式文本里都不规范。",
    spec: "GB/T 15834《标点符号用法》",
    run: dash
  },
  {
    id: "repeated-punct",
    short: "重复标点",
    level: "warn",
    title: "不要重复使用标点",
    why: "「！！」「？？」在中文里不表示更强的语气，反而像输入误差；真要强调，换词比加标点有效。",
    spec: "中文文案排版指北 · 不重复使用标点符号",
    run: repeatedPunct
  },
  {
    id: "straight-quote",
    short: "直引号",
    level: "warn",
    title: "中文里用弯引号「“”」",
    why: "直引号是打字机时代的产物，中文排印应使用弯引号；只替换成对出现的引号。",
    spec: "GB/T 15834《标点符号用法》",
    run: straightQuotes
  },
  {
    id: "halfwidth-punct",
    short: "半角标点",
    level: "error",
    title: "中文句子里的标点用全角",
    why: "半角逗号、问号挤在汉字之间会破坏等宽节奏，也容易被误读成英文片段。",
    spec: "GB/T 15834《标点符号用法》",
    run: halfwidthPunct
  },
  {
    id: "punct-space",
    short: "标点空格",
    level: "hint",
    title: "全角标点旁边不要留空格",
    why: "全角标点自带字面宽度，前后再加空格会让行内间距忽大忽小。",
    spec: "中文文案排版指北 · 排版细节",
    run: punctSpace
  },
  {
    id: "cjk-latin-space",
    short: "中英间距",
    level: "error",
    title: "中英文之间要加空格",
    why: "汉字的字面密度和拉丁字母不同，紧贴会显得拥挤；加一个半角空格是中文技术写作的通行约定。",
    spec: "中文文案排版指北 · 中英文之间需要增加空格",
    run: cjkLatinSpace
  },
  {
    id: "cjk-number-space",
    short: "中文数字",
    level: "error",
    title: "中文与数字之间要加空格",
    why: "同上。若你的风格指南不要求（例如部分公文排版），可以单独关掉这一条。",
    spec: "中文文案排版指北 · 中文与数字之间需要增加空格",
    run: cjkNumberSpace
  }
];

const RULE_BY_ID = new Map(RULES.map((r) => [r.id, r]));

export function ruleById(id) {
  return RULE_BY_ID.get(id) || null;
}

/* -------------------------------------------------------------------- 主流程 */

/**
 * 体检。
 *
 * @param {string} text
 * @param {{rules?: string[]}} [options] 只启用列出的规则 id；省略则全开
 * @returns {{
 *   issues: {id: string, level: string, title: string, why: string, spec: string,
 *            count: number, samples: {before: string, after: string}[]}[],
 *   output: string,
 *   total: number
 * }}
 */
export function lint(text, options = {}) {
  let current = String(text == null ? "" : text);
  const enabled = options.rules ? new Set(options.rules) : null;
  const issues = [];

  for (const rule of RULES) {
    if (enabled && !enabled.has(rule.id)) continue;

    /* 关键：每条规则都基于「当前文本」重算保护范围。文本长度会变，
       沿用旧掩码会让后续规则改到代码块里去。 */
    const before = current;
    const mask = protectedMask(current);
    let count = 0;
    const samples = [];

    current = mapSafe(current, mask, (chunk) => {
      const result = rule.run(chunk);
      if (!result) return chunk;
      count += result.count;
      for (const s of result.samples) if (samples.length < 3) samples.push(s);
      return result.out;
    });

    if (count > 0) {
      issues.push({
        id: rule.id,
        level: rule.level,
        title: rule.title,
        why: rule.why,
        spec: rule.spec,
        count,
        samples,
        lines: locate(rule, before)
      });
    }
  }

  /* 边界补空格：结果折进 cjk-latin-space 这一条，用户关掉它时一并关掉 */
  if (!enabled || enabled.has("cjk-latin-space")) {
    const beforeBoundary = current;
    const boundary = boundarySpacing(current, protectedMask(current));
    if (boundary.count > 0) {
      current = boundary.out;
      const rule = RULE_BY_ID.get("cjk-latin-space");
      const lines = boundary.lines;
      const existing = issues.find((i) => i.id === rule.id);
      if (existing) {
        existing.count += boundary.count;
        existing.lines = Array.from(new Set([...(existing.lines || []), ...lines])).sort((a, b) => a - b);
        for (const sample of boundary.samples) {
          if (existing.samples.length < 3) existing.samples.push(sample);
        }
      } else {
        issues.push({
          id: rule.id,
          level: rule.level,
          title: rule.title,
          why: rule.why,
          spec: rule.spec,
          count: boundary.count,
          samples: boundary.samples,
          lines
        });
      }
    }
  }

  return {
    issues,
    output: current,
    total: issues.reduce((sum, i) => sum + i.count, 0)
  };
}

/**
 * 这份问题出现在哪些行。
 *
 * 所有规则都以行为界（正则里只用 [ \t] 不用 \s），所以逐行重跑一遍就能
 * 得到行号；逐行跑的时候仍然跳过受保护片段，代码块不会被误报。
 */
function locate(rule, text) {
  const mask = protectedMask(text);
  const lines = text.split("\n");
  const hits = [];
  let offset = 0;

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (line.trim() !== "") {
      let changed = false;
      mapSafe(line, mask.subarray(offset, offset + line.length), (chunk) => {
        const result = rule.run(chunk);
        if (!result) return chunk;
        changed = true;
        return result.out;
      });
      if (changed) hits.push(index + 1);
    }
    offset += line.length + 1;
  }

  return hits.slice(0, 40);
}

/** 只要结果。 */
export function fix(text, options = {}) {
  return lint(text, options).output;
}

/* -------------------------------------------------------------------- 差异 */

/**
 * 差异视图用的逐字符对比。
 *
 * 先按行切开：排版修复几乎不改变行数，逐行对比就足够稳，也不会在重复字符
 * 上锁错位置。行内再用「最近同步点」的双指针，插入与删除都能对齐。
 *
 * @returns {{type: 'same'|'del'|'add', text: string}[]}
 */
export function diffChars(before, after, lookahead = 48) {
  const a = String(before);
  const b = String(after);
  const out = [];
  if (a === b) return a ? [{ type: "same", text: a }] : [];

  const al = a.split("\n");
  const bl = b.split("\n");

  if (al.length === bl.length) {
    for (let i = 0; i < al.length; i++) {
      if (i > 0) push(out, "same", "\n");
      diffLine(al[i], bl[i], lookahead, out);
    }
    return out;
  }

  diffLine(a, b, lookahead, out);
  return out;
}

function push(out, type, text) {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.type === type) last.text += text;
  else out.push({ type, text });
}

function diffLine(a, b, lookahead, out) {
  const A = Array.from(a);
  const B = Array.from(b);

  if (!A.length) {
    push(out, "add", b);
    return;
  }
  if (!B.length) {
    push(out, "del", a);
    return;
  }

  /* 行一般不长，直接 LCS：对齐结果稳定，"..." -> "……" 会合并成
     一整块删除 + 一整块新增，而不是六段交替。超长行退回贪心。 */
  if (A.length * B.length > 400000) {
    greedyDiff(A, B, lookahead, out);
    return;
  }

  const n = A.length;
  const m = B.length;
  const W = m + 1;
  const dp = new Int32Array((n + 1) * W);

  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * W + j] = A[i] === B[j]
        ? dp[(i + 1) * W + j + 1] + 1
        : Math.max(dp[(i + 1) * W + j], dp[i * W + j + 1]);
    }
  }

  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) {
      push(out, "same", A[i]);
      i++;
      j++;
    } else if (dp[(i + 1) * W + j] >= dp[i * W + j + 1]) {
      push(out, "del", A[i]);
      i++;
    } else {
      push(out, "add", B[j]);
      j++;
    }
  }
  while (i < n) push(out, "del", A[i++]);
  while (j < m) push(out, "add", B[j++]);
}

/** 超长行的兜底：最近同步点双指针 */
function greedyDiff(A, B, lookahead, out) {
  let i = 0;
  let j = 0;
  while (i < A.length && j < B.length) {
    if (A[i] === B[j]) {
      push(out, "same", A[i]);
      i++;
      j++;
      continue;
    }
    let da = -1;
    let db = -1;
    for (let d = 1; d < lookahead; d++) {
      if (da === -1 && i + d < A.length && A[i + d] === B[j]) da = d;
      if (db === -1 && j + d < B.length && A[i] === B[j + d]) db = d;
      if (da !== -1 && db !== -1) break;
    }
    if (da === -1 && db === -1) {
      push(out, "del", A[i]);
      push(out, "add", B[j]);
      i++;
      j++;
    } else if (db === -1 || (da !== -1 && da <= db)) {
      push(out, "del", A.slice(i, i + da).join(""));
      i += da;
    } else {
      push(out, "add", B.slice(j, j + db).join(""));
      j += db;
    }
  }
  push(out, "del", A.slice(i).join(""));
  push(out, "add", B.slice(j).join(""));
}

/** 行数，界面里上报「共 N 行」用。 */
export function countLines(text) {
  return String(text).split("\n").length;
}

export default { RULES, lint, fix, diffChars, protectedMask, countLines, ruleById };
