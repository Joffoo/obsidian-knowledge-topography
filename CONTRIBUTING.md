# Contributing to Knowledge Topography

Thank you for helping improve **Knowledge Topography** (知识地貌). This guide covers local development, verification checks, code conventions, and how to submit issues or pull requests.

## Local Setup

Requires **Node.js** 20+ and **npm**.

```bash
npm ci
npm run dev
npm run build
```

- `npm ci`: Install exact locked dependencies from `package-lock.json`.
- `npm run dev`: Run esbuild in watch mode for local development inside a test vault.
- `npm run build`: Compile a production bundle (`main.js`).

## Verification

Before opening a pull request, run:

```bash
npx tsc --noEmit --inlineSourceMap
npm test
node scripts/verify-all.mjs
```

- `npx tsc --noEmit --inlineSourceMap`: Type-check the TypeScript codebase without emitting files.
- `npm test`: Run unit and compliance tests under `tests/*.test.mjs`.
- `node scripts/verify-all.mjs`: Run the full repository verification script.

## Code Conventions

- **TypeScript strictness**: Keep strict types accurate and avoid unsafe casts or untyped escapes.
- **Obsidian API helpers**: Prefer Obsidian helpers such as `createEl`, `createDiv`, `createSpan`, `requestUrl`, and `Notice` over raw DOM or Node workarounds.
- **DOM and security rules**: Do not assign non-empty `innerHTML` or `outerHTML`, do not assign static string values directly to `element.style.*` (use CSS classes or custom properties), do not call `document.createElement`, and do not use `Function`, `atob`, `btoa`, or bare `require`.
- **Runtime hygiene**: Avoid `localStorage`, `globalThis`, `instanceof ShadowRoot`, and bare `setTimeout` / `clearTimeout` / `setInterval` / `clearInterval` / `requestAnimationFrame` calls (use `window.*` equivalents). Keep `src/renderer/styles.css` free of `!important`.
- **Settings compatibility**: Keep `getSettingDefinitions` implemented in `src/settings.ts` and avoid deprecated calls such as `.setDynamicTooltip(`, `.setWarning(`, and `this.display(`.
- **Focused changes**: Keep pull requests minimal and scoped to a single fix or feature. Avoid adding unnecessary code comments—favor clear naming and structure instead. Do not edit release artifacts (`main.js`) or version metadata (`manifest.json`, `package.json`, `versions.json`) unless asked in a release PR.

## Reporting Bugs & Requesting Features

Please use **GitHub Issues**:

- **Bug reports**: Include Obsidian version, OS, plugin version, active engine (Online API or Local Offline ONNX), exact reproduction steps, and console error logs.
- **Feature requests**: Describe the problem you want to solve, the expected behavior, and any relevant screenshots or references.

## Submitting Pull Requests

1. Fork the repository and create a focused branch from `main`.
2. Make minimal, clean changes following the conventions above.
3. Run the verification commands and report exact results in your PR description.
4. Keep UI changes bilingual (English and Simplified Chinese) where applicable.

---

## 中文简要说明

感谢参与 **Knowledge Topography**（知识地貌）的开发与改进！

- **本地环境**：需要 Node.js 20+，依次运行 `npm ci`、`npm run dev`、`npm run build`。
- **提交前校验**：运行 `npx tsc --noEmit --inlineSourceMap`、`npm test` 与 `node scripts/verify-all.mjs`。
- **代码规范**：保持严格的 TypeScript 类型，优先使用 Obsidian API 辅助方法；禁止非空 `innerHTML` / `outerHTML`、静态 `style.*` 赋值、`.createElement`、`localStorage`、`globalThis`、`atob` / `btoa`、裸 `require`、`Function`、`instanceof ShadowRoot`、裸定时器与 `requestAnimationFrame`（请用 `window.*`），CSS 中禁止 `!important`；改动尽量聚焦精简，避免多余注释。
- **问题反馈与 PR**：通过 GitHub Issues 提交复现步骤与环境信息；提交 PR 时附上验证命令结果，涉及界面文案请兼顾中英文双语。
