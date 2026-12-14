# paiban

**中文排版体检。** 查出中英混排、半角标点、省略号、破折号这类问题，给出一份能读懂的说明，再一键修好——**并且绝不碰你的代码块、链接和 HTML 标签**。

[在线试用](https://nplmshjtr.github.io/paiban/) · [实现说明](docs/SPEC.md) · [MIT](LICENSE)

![paiban 工作台](docs/screenshot.png)

> A Chinese typography linter and fixer: spacing between CJK and Latin text,
> full-width punctuation, ellipses, dashes. Protects code fences, inline code,
> URLs and HTML tags. ESM library, CLI and static playground, zero dependencies.

---

## 为什么需要它

中文技术文档几乎必然踩三类坑：中英文挤在一起、标点用成半角、省略号写成三个点。人眼校对费力，而现成工具各缺一块：

- **pangu 系列**只加空格，不管标点；
- **zhlint 一类**擅长报错，但输出是给人看的问题列表，不是改好的文本；
- 而几乎所有工具在**代码块**上都有风险——`const a = 1,b = 2` 里的逗号、注释里的中文，一旦被“顺手修好”，就是把代码改坏。

`paiban` 把三件事合成一件：**定位**（第几行）、**解释**（为什么、依据什么）、**修复**（给出可直接用的文本），并把这层保护写成了硬性约束——见下面「它不会动什么」。

## 快速上手

**网页版**：打开 [nplmshjtr.github.io/paiban](https://nplmshjtr.github.io/paiban/)，左边粘贴，右边看结果。文本不离开浏览器。

**命令行**：

```bash
git clone https://github.com/NPLMSHJTR/paiban.git
cd paiban
node bin/paiban.mjs README.md          # 检查，有问题时退出码为 1
node bin/paiban.mjs README.md --fix    # 就地修好
```

```
README.md 共 14 处
  错误 省略号占两个字宽，不是三个句点 ×1 第 3 行  ellipsis
      内... → 内……
  错误 中文句子里的标点用全角 ×4 第 3、5 行  halfwidth-punct
      成, → 成，
      标: → 标：
  错误 中英文之间要加空格 ×5 第 3 行  cjk-latin-space
      用T → 用 T
```

**当成库**（不发布到 npm，从 GitHub 装）：

```bash
npm i github:NPLMSHJTR/paiban
```

```js
import { lint, fix } from "paiban";

fix("在GitHub上,共3个");
// "在 GitHub 上，共 3 个"

const report = lint("在GitHub上,共3个");
report.total;                       // 3
report.issues[0].lines;             // [1] —— 在第几行
report.issues[0].why;               // 为什么这条规则存在
report.output;                      // 修好的文本
```

## 八条规则

| 级别 | 规则 | 做什么 | 依据 |
|---|---|---|---|
| 错误 | `cjk-latin-space` | 汉字与拉丁字母之间补一个半角空格 | 中文文案排版指北 |
| 错误 | `cjk-number-space` | 汉字与数字之间补空格 | 中文文案排版指北 |
| 错误 | `halfwidth-punct` | 中文语境里的 `, . ; : ? !` 换成全角 | GB/T 15834 |
| 错误 | `ellipsis` | `...` / `。。。` 统一成 `……` | GB/T 15834 |
| 警告 | `dash` | `--` 换成 `——` | GB/T 15834 |
| 警告 | `repeated-punct` | `！！` `？？` 收敛成一个 | 中文文案排版指北 |
| 警告 | `straight-quote` | 成对的直引号换成 `“”` | GB/T 15834 |
| 提示 | `punct-space` | 去掉全角标点旁边的多余空格 | 中文文案排版指北 |

每条规则都可以在网页上单独开关，命令行里用 `--rules` 指定。

## 它不会动什么

这是这个项目的核心约束：先划出「不可修改区」，规则只在剩下的正文里跑。

- 围栏代码块（```` ``` ```` 与 `~~~`，支持未闭合的残缺文件）
- 行内代码 `` `const a,b` ``
- 裸链接 `https://example.com/a,b?x=1`
- HTML / JSX 标签与属性 `alt="图,片"`
- Markdown 链接的地址部分 `](https://...)`（链接文字照常检查）
- YAML front matter

行内代码与链接的**两侧**仍会补空格（`用`npm`装` → `用 `npm` 装`），但内部一个字符都不会改。这条约束由测试守着：代码块里的 `中文,别动` 修复后原样返回。

## 设计要点

**规则是逐条叠加的，每条都重算保护范围。** 文本长度会随着补空格变化，如果沿用最初的掩码，后面几条规则就会改到代码块里去——这个 bug 在开发早期真实发生过，现在每轮都重新计算。

**顺序不是随意的。** 先把形态收敛（省略号、破折号、重复标点），再把半角标点换全角，然后才补空格。反过来的话，`好!!` 会先被补成 `好! !` 这种中间态。

**修复是幂等的。** `fix(fix(x)) === fix(x)`，测试里有专门的用例。这意味着可以放进 pre-commit 反复跑。

**行号来自逐行重跑。** 所有正则都只用 `[\t ]` 不用 `\s`，规则因此不会跨行，逐行重跑一遍就能定位；跑的时候仍然跳过受保护片段，代码块不会被误报。

## 已知限制

- **不做避头尾**。行首标点、挤压，属于渲染层的事，纯文本层面判断不了。
- **不做词语校对**。这不是语法检查器，只处理排版形态。
- **不做繁简或译名统一**。那是另一类工具。
- **直引号只在成对且整行含中文时转换**，奇数个引号会原样保留——宁可漏改，也不把半对引号改坏。
- **规则不可自定义**（v1）。想加规则得改 `src/paiban.mjs` 里的 `RULES` 数组，接口很小。

## 测试

```bash
npm test     # node --test test/paiban.test.mjs
```

29 个用例，覆盖：八条规则的正反例、六种保护情形、幂等、行号定位、只启用部分规则、空输入、差异算法。其中“纯英文文本必须原样返回”是一条宁可保守也不能误伤的红线。

这份 README 也是用它自己检查的：

```bash
$ node bin/paiban.mjs README.md
README.md 共 0 处
  干净，没有发现问题
```

## 参考文献

中华人民共和国国家质量监督检验检疫总局，中国国家标准化管理委员会。GB/T 15834—2011 标点符号用法。北京：中国标准出版社，2011。

Sparanoid。中文文案排版指北。GitHub，2016—，https://github.com/sparanoid/chinese-copywriting-guidelines。

W3C。Requirements for Chinese Text Layout / 中文排版需求。World Wide Web Consortium，https://www.w3.org/TR/clreq/。（延伸阅读；本项目未逐条对照该文档实现。）

## 许可

MIT。
