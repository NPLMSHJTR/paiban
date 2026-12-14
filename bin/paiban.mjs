#!/usr/bin/env node
/**
 * paiban CLI — 中文排版体检与修复。
 *
 *   paiban README.md
 *   paiban README.md --fix
 *   cat notes.md | paiban --json
 *   paiban --list
 */

import { readFile, writeFile } from "node:fs/promises";
import { stdin as input, stdout as output } from "node:process";

import { lint, RULES } from "../src/paiban.mjs";

const useColor = output.isTTY && !process.env.NO_COLOR && !process.argv.includes("--no-color");
const paint = (code) => (text) => (useColor ? `\u001b[${code}m${text}\u001b[0m` : String(text));
const red = paint("31");
const yellow = paint("33");
const cyan = paint("36");
const dim = paint("2");
const bold = paint("1");

const HELP = `paiban — 中文排版体检

用法
  paiban <文件...>            检查，列出问题（发现问题时退出码为 1）
  paiban <文件...> --fix      就地修复
  paiban <文件...> --stdout   把修复结果打到标准输出，不改文件
  cat a.md | paiban           从标准输入读

选项
  --fix, --write     就地写回文件
  --stdout           输出修复后的全文（适合管道）
  --json             机器可读输出
  --rules <ids>      只启用这些规则（逗号分隔，见 --list）
  --list             列出全部规则
  --no-color         关闭颜色
  -h, --help         显示本帮助
`;

const LEVEL_COLOR = { error: red, warn: yellow, hint: cyan };
const LEVEL_LABEL = { error: "错误", warn: "警告", hint: "提示" };

function parseArgs(argv) {
  const opts = { files: [], fix: false, stdout: false, json: false, rules: null, list: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      output.write(HELP);
      process.exit(0);
    } else if (arg === "--list") {
      opts.list = true;
    } else if (arg === "--fix" || arg === "--write") {
      opts.fix = true;
    } else if (arg === "--stdout") {
      opts.stdout = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--no-color") {
      continue;
    } else if (arg === "--rules") {
      const value = argv[++i];
      if (!value) die("--rules 需要一个逗号分隔的规则 id 列表");
      opts.rules = value.split(",").map((s) => s.trim()).filter(Boolean);
      const unknown = opts.rules.filter((id) => !RULES.some((r) => r.id === id));
      if (unknown.length) die(`不认识的规则：${unknown.join(", ")}（用 --list 查看）`);
    } else if (arg.startsWith("--")) {
      die(`未知选项 ${arg}`);
    } else {
      opts.files.push(arg);
    }
  }
  return opts;
}

function die(message) {
  process.stderr.write(red("paiban: ") + message + "\n");
  process.exit(2);
}

function readStdin() {
  return new Promise((resolve, reject) => {
    let data = "";
    input.setEncoding("utf8");
    input.on("data", (chunk) => {
      data += chunk;
    });
    input.on("end", () => resolve(data));
    input.on("error", reject);
  });
}

function printList() {
  const lines = [bold("规则一览") + dim(`（${RULES.length} 条）`), ""];
  for (const rule of RULES) {
    const level = LEVEL_COLOR[rule.level](LEVEL_LABEL[rule.level]);
    lines.push(`  ${rule.id.padEnd(18)} ${level}  ${rule.title}`);
    lines.push(`  ${" ".repeat(18)} ${dim(rule.spec)}`);
  }
  output.write(lines.join("\n") + "\n");
}

/** 把一处样本渲染成「前 → 后」，不可见字符转义，方便终端看 */
function showSample(sample) {
  const visible = (s) => {
    let v = s.replace(/\n/g, "⏎").replace(/\t/g, "→");
    if (v.startsWith(" ")) v = "␣" + v.slice(1);
    if (v.endsWith(" ")) v = v.slice(0, -1) + "␣";
    return v;
  };
  return `${dim(visible(sample.before))} → ${visible(sample.after)}`;
}

function reportFile(path, text, options) {
  const result = lint(text, { rules: options.rules || undefined });
  return { path, text, ...result };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.list) {
    printList();
    return;
  }

  let sources = [];

  if (opts.files.length) {
    for (const file of opts.files) {
      try {
        sources.push({ path: file, text: await readFile(file, "utf8") });
      } catch (err) {
        die(`读不到 ${file}：${err.code || err.message}`);
      }
    }
  } else if (!input.isTTY) {
    sources.push({ path: "<stdin>", text: await readStdin() });
  } else {
    output.write(HELP);
    process.exit(2);
  }

  const reports = sources.map((s) => reportFile(s.path, s.text, opts));

  /* --stdout / 管道模式：只吐修复后的文本 */
  if (opts.stdout) {
    if (!opts.json) {
      for (const r of reports) output.write(r.output);
      return;
    }
  }

  /* --fix：写回并在标准错误里说改了什么 */
  if (opts.fix) {
    for (const r of reports) {
      if (r.path === "<stdin>") continue;
      if (r.total > 0) {
        await writeFile(r.path, r.output, "utf8");
        if (!opts.json) {
          process.stderr.write(
            `${dim("修好")} ${r.path} ${dim(`（${r.total} 处）`)}\n`
          );
        }
      } else if (!opts.json) {
        process.stderr.write(`${dim("无需修改")} ${r.path}\n`);
      }
    }
  }

  if (opts.json) {
    const payload = {
      total: reports.reduce((sum, r) => sum + r.total, 0),
      files: reports.map((r) => ({
        path: r.path,
        total: r.total,
        issues: r.issues,
        output: opts.fix || opts.stdout ? r.output : undefined
      }))
    };
    output.write(JSON.stringify(payload, null, 2) + "\n");
    process.exit(payload.total > 0 && !opts.fix ? 1 : 0);
  }

  /* 人类可读报告（--fix 模式下已经改完，仍列出详情供核对） */
  let grand = 0;
  for (const r of reports) {
    grand += r.total;
    const head = `${bold(r.path)} ${dim(`共 ${r.total} 处`)}`;
    output.write(head + "\n");
    if (r.total === 0) {
      output.write(`  ${dim("干净，没有发现问题")}\n\n`);
      continue;
    }
    const order = { error: 0, warn: 1, hint: 2 };
    const sorted = [...r.issues].sort((a, b) => order[a.level] - order[b.level]);
    for (const issue of sorted) {
      const level = LEVEL_COLOR[issue.level](LEVEL_LABEL[issue.level]);
      const where = issue.lines && issue.lines.length
        ? ` ${dim("第 " + issue.lines.slice(0, 6).join("、") + (issue.lines.length > 6 ? " 行等" : " 行"))}`
        : "";
      output.write(`  ${level} ${issue.title} ${dim(`×${issue.count}`)}${where}  ${dim(issue.id)}\n`);
      for (const sample of issue.samples) {
        output.write(`      ${showSample(sample)}\n`);
      }
    }
    output.write("\n");
  }

  if (!opts.fix) {
    const tail =
      grand > 0
        ? `${dim("加 --fix 就地修好，或 --stdout 输出结果")}`
        : "";
    if (tail) output.write(tail + "\n");
    process.exit(grand > 0 ? 1 : 0);
  }
}

main().catch((err) => {
  process.stderr.write(red("paiban: ") + (err && err.stack ? err.stack : String(err)) + "\n");
  process.exit(1);
});
