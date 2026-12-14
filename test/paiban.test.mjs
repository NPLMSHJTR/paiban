import test from "node:test";
import assert from "node:assert/strict";

import {
  lint,
  fix,
  diffChars,
  protectedMask,
  countLines,
  RULES
} from "../src/paiban.mjs";

const F = (s) => fix(s);
const ids = (s) => lint(s).issues.map((i) => i.id);

/* ------------------------------------------------------------------ 空格 */

test("中英文之间补空格", () => {
  assert.equal(F("在GitHub上开issue"), "在 GitHub 上开 issue");
  assert.equal(F("用VS Code写JavaScript"), "用 VS Code 写 JavaScript");
});

test("中文与数字之间补空格", () => {
  assert.equal(F("共3个文件"), "共 3 个文件");
  assert.equal(F("第2章讲TCP协议"), "第 2 章讲 TCP 协议");
});

test("纯英文不动", () => {
  const s = "Hello, world. This is fine.";
  assert.equal(F(s), s);
});

/* ------------------------------------------------------------------ 标点 */

test("半角标点转全角", () => {
  assert.equal(F("你好,世界"), "你好，世界");
  assert.equal(F("真的吗?"), "真的吗？");
  assert.equal(F("注意:这里"), "注意：这里");
  assert.equal(F("第一.第二"), "第一。第二");
});

test("行尾的半角标点也要转全角", () => {
  assert.equal(F("会拖慢速度!\n下一行"), "会拖慢速度！\n下一行");
  assert.equal(F("好的.\n继续"), "好的。\n继续");
});

test("英文里的半角标点保持原样", () => {
  assert.equal(F("Hello, world"), "Hello, world");
});

test("省略号统一", () => {
  assert.equal(F("等等..."), "等等……");
  assert.equal(F("等等。。。"), "等等……");
  assert.equal(F("等等…"), "等等……");
  assert.equal(F("已经是……这样"), "已经是……这样");
});

test("破折号", () => {
  assert.equal(F("他说--其实不然"), "他说——其实不然");
});

test("重复标点收敛", () => {
  assert.equal(F("太好了!!"), "太好了！");
  assert.equal(F("真的吗???"), "真的吗？");
  assert.equal(F("什么?!"), "什么？");
});

test("直引号转弯引号", () => {
  assert.equal(F('他说"你好"然后走了'), "他说“你好”然后走了");
  // 奇数个引号不动，避免把半对引号改坏
  assert.equal(F('他说"你好'), '他说"你好');
});

test("全角标点旁的空白", () => {
  assert.equal(F("你好 ， 世界 。"), "你好，世界。");
  assert.equal(F("出版社， 2011 年"), "出版社，2011 年");
});

/* -------------------------------------------------------------- 保护范围 */

test("行内代码的内容完全不动，只在两侧补空格", () => {
  assert.equal(F("执行`npm install numpy`即可"), "执行 `npm install numpy` 即可");
  assert.equal(F("用`a,b;c`这种"), "用 `a,b;c` 这种");
});

test("围栏代码块完全不动", () => {
  const s = ["前文", "```js", "const a = 1,b = 2; // 注释", 'console.log("x")', "```", "后文"].join("\n");
  assert.equal(F(s), s);
});

test("URL 内容不动，只在两侧补空格", () => {
  assert.equal(F("详见https://example.com/a,b?x=1"), "详见 https://example.com/a,b?x=1");
});

test("Markdown 链接地址不动，链接文字照常检查", () => {
  const s = "[看文档](https://example.com/a,b)吧";
  const out = F(s);
  assert.match(out, /https:\/\/example\.com\/a,b/);
});

test("HTML 标签属性不动", () => {
  const s = '<img alt="图,片" src="a.png">';
  assert.equal(F(s), s);
});

test("YAML front matter 不动", () => {
  const s = ["---", 'title: "你好,世界"', "---", "正文"].join("\n");
  assert.equal(F(s), s);
});

test("中文与行内代码之间补空格", () => {
  assert.equal(F("用`npm i`装依赖"), "用 `npm i` 装依赖");
  // 代码块里的中文不受影响
  const fenced = ["```", "中文`x`紧贴", "```"].join("\n");
  assert.equal(F(fenced), fenced);
});

test("中文与裸链接之间补空格", () => {
  assert.equal(F("参考https://example.com/a,b"), "参考 https://example.com/a,b");
  assert.equal(F("见https://a.com再回来"), "见 https://a.com 再回来");
});

/* ------------------------------------------------------------ 整体与幂等 */

test("幂等：再修一次没有变化", () => {
  const nasty = [
    '这是一段"很乱"的文字,包含English和3个数字...',
    "",
    "```js",
    "const a=1,b=2",
    "```",
    "",
    "参见https://example.com/x,y以及`inline code`,还有!!",
    "第二段--继续..."
  ].join("\n");
  const once = F(nasty);
  const twice = F(once);
  assert.equal(twice, once);
});

test("返回的问题带计数与样本", () => {
  const report = lint("在GitHub上,看3个仓库...");
  assert.ok(report.total > 0);
  const space = report.issues.find((i) => i.id === "cjk-latin-space");
  assert.ok(space);
  assert.ok(space.count >= 2);
  assert.ok(space.samples.length > 0);
  assert.ok(space.samples[0].before !== space.samples[0].after);
});

test("报告行号，且跳过代码块", () => {
  const text = ["正常的一行", "这个用Go写,错了", "```", "代码里的中文,别动", "```"].join("\n");
  const report = lint(text);
  const punct = report.issues.find((i) => i.id === "halfwidth-punct");
  assert.deepEqual(punct.lines, [2]);
  const space = report.issues.find((i) => i.id === "cjk-latin-space");
  assert.deepEqual(space.lines, [2]);
});

test("可以只启用部分规则", () => {
  const s = "在GitHub上,共3个";
  const only = fix(s, { rules: ["cjk-latin-space"] });
  assert.equal(only, "在 GitHub 上,共3个");
});

test("每条规则都有说明与出处", () => {
  for (const rule of RULES) {
    assert.ok(rule.title.length > 4, rule.id);
    assert.ok(rule.why.length > 12, rule.id);
    assert.ok(rule.spec.length > 2, rule.id);
    assert.ok(["error", "warn", "hint"].includes(rule.level), rule.id);
  }
});

/* ------------------------------------------------------------ 保护掩码 */

test("保护掩码覆盖代码块与行内代码", () => {
  const s = "a`b`c\n```\nd\n```";
  const mask = protectedMask(s);
  assert.equal(mask[1], 1);
  assert.equal(mask[s.indexOf("d")], 1);
  assert.equal(mask[0], 0);
});

test("空输入安全", () => {
  assert.equal(F(""), "");
  assert.equal(fix(null), "");
  assert.equal(lint("").total, 0);
});

test("行数统计", () => {
  assert.equal(countLines("a\nb\nc"), 3);
  assert.equal(countLines(""), 1);
});

/* ---------------------------------------------------------------- 差异 */

test("diff 标出插入的空格", () => {
  const parts = diffChars("在GitHub上", "在 GitHub 上");
  const added = parts.filter((p) => p.type === "add").map((p) => p.text).join("");
  const same = parts.filter((p) => p.type === "same").map((p) => p.text).join("");
  assert.equal(same, "在GitHub上");
  assert.deepEqual(added.split("").filter((c) => c === " ").length, 2);
});

test("diff 在完全相同时只有一段", () => {
  const parts = diffChars("相同", "相同");
  assert.equal(parts.length, 1);
  assert.equal(parts[0].type, "same");
});
