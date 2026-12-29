import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import esbuild from "esbuild";
import ts from "typescript";

const repoRoot = process.cwd();
const srcDir = path.join(repoRoot, "src");

function collectTsFiles(dir) {
	const results = [];
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const fullPath = path.join(dir, entry.name);
		if (entry.isDirectory()) {
			results.push(...collectTsFiles(fullPath));
		} else if (entry.isFile() && entry.name.endsWith(".ts")) {
			results.push(fullPath);
		}
	}
	return results.sort();
}

function parseSource(filePath) {
	const text = fs.readFileSync(filePath, "utf8");
	const sourceFile = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const relPath = path.relative(repoRoot, filePath).replace(/\\/g, "/");
	return { relPath, sourceFile };
}

function formatLocation(relPath, sourceFile, node) {
	const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
	return `${relPath}:${line + 1}:${character + 1}`;
}

function isEmptyStringLiteral(node) {
	return (
		(ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
		node.text === ""
	);
}

function collectInnerHtmlViolations(filePaths) {
	const violations = [];
	for (const filePath of filePaths) {
		const { relPath, sourceFile } = parseSource(filePath);
		const visit = (node) => {
			if (
				ts.isBinaryExpression(node) &&
				node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
				ts.isPropertyAccessExpression(node.left) &&
				(node.left.name.text === "innerHTML" || node.left.name.text === "outerHTML") &&
				!isEmptyStringLiteral(node.right)
			) {
				violations.push(`${formatLocation(relPath, sourceFile, node)} (${node.left.name.text})`);
			}
			ts.forEachChild(node, visit);
		};
		visit(sourceFile);
	}
	return violations;
}

test("src has no Function constructor calls", () => {
	const violations = [];
	for (const filePath of collectTsFiles(srcDir)) {
		const { relPath, sourceFile } = parseSource(filePath);
		const visit = (node) => {
			if (
				(ts.isNewExpression(node) || ts.isCallExpression(node)) &&
				ts.isIdentifier(node.expression) &&
				node.expression.text === "Function"
			) {
				violations.push(formatLocation(relPath, sourceFile, node));
			}
			ts.forEachChild(node, visit);
		};
		visit(sourceFile);
	}
	assert.deepEqual(violations, [], `Unexpected Function constructor usage:\n${violations.join("\n")}`);
});

test("all src files have no non-empty innerHTML or outerHTML assignments", () => {
	const violations = collectInnerHtmlViolations(collectTsFiles(srcDir));
	assert.deepEqual(violations, [], `Unexpected innerHTML/outerHTML assignment:\n${violations.join("\n")}`);
});

function collectAstViolations(filePaths, inspectNode) {
	const violations = [];
	for (const filePath of filePaths) {
		const { relPath, sourceFile } = parseSource(filePath);
		const visit = (node, parent) => {
			const match = inspectNode(node, parent, relPath, sourceFile);
			if (match) {
				violations.push(match);
			}
			ts.forEachChild(node, (child) => visit(child, node));
		};
		visit(sourceFile, undefined);
	}
	return violations;
}

test("all src files have no static style property assignments", () => {
	const violations = [];
	for (const filePath of collectTsFiles(srcDir)) {
		const { relPath, sourceFile } = parseSource(filePath);
		const visit = (node) => {
			if (
				ts.isBinaryExpression(node) &&
				node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
				ts.isPropertyAccessExpression(node.left) &&
				ts.isPropertyAccessExpression(node.left.expression) &&
				node.left.expression.name.text === "style" &&
				(ts.isStringLiteral(node.right) || ts.isNoSubstitutionTemplateLiteral(node.right))
			) {
				violations.push(`${formatLocation(relPath, sourceFile, node)} (style.${node.left.name.text})`);
			}
			ts.forEachChild(node, visit);
		};
		visit(sourceFile);
	}
	assert.deepEqual(violations, [], `Unexpected static style assignment:\n${violations.join("\n")}`);
});

test("src has no atob or btoa calls", () => {
	const violations = collectAstViolations(collectTsFiles(srcDir), (node, _parent, relPath, sourceFile) => {
		if (
			ts.isCallExpression(node) &&
			ts.isIdentifier(node.expression) &&
			(node.expression.text === "atob" || node.expression.text === "btoa")
		) {
			return `${formatLocation(relPath, sourceFile, node)} (${node.expression.text})`;
		}
		return null;
	});
	assert.deepEqual(violations, [], `Unexpected atob/btoa call:\n${violations.join("\n")}`);
});

test("src has no globalThis references", () => {
	const violations = collectAstViolations(collectTsFiles(srcDir), (node, parent, relPath, sourceFile) => {
		if (ts.isIdentifier(node) && node.text === "globalThis") {
			if (parent && ts.isPropertyAccessExpression(parent) && parent.name === node) {
				return null;
			}
			return formatLocation(relPath, sourceFile, node);
		}
		return null;
	});
	assert.deepEqual(violations, [], `Unexpected globalThis reference:\n${violations.join("\n")}`);
});

test("src has no localStorage references", () => {
	const violations = collectAstViolations(collectTsFiles(srcDir), (node, _parent, relPath, sourceFile) => {
		if (ts.isIdentifier(node) && node.text === "localStorage") {
			return formatLocation(relPath, sourceFile, node);
		}
		return null;
	});
	assert.deepEqual(violations, [], `Unexpected localStorage reference:\n${violations.join("\n")}`);
});

test("src has no bare require calls", () => {
	const violations = collectAstViolations(collectTsFiles(srcDir), (node, _parent, relPath, sourceFile) => {
		if (
			ts.isCallExpression(node) &&
			ts.isIdentifier(node.expression) &&
			node.expression.text === "require"
		) {
			return formatLocation(relPath, sourceFile, node);
		}
		return null;
	});
	assert.deepEqual(violations, [], `Unexpected bare require call:\n${violations.join("\n")}`);
});

test("src has no document/DOM .createElement or .createDocumentFragment calls", () => {
	const violations = collectAstViolations(collectTsFiles(srcDir), (node, _parent, relPath, sourceFile) => {
		if (
			ts.isCallExpression(node) &&
			ts.isPropertyAccessExpression(node.expression) &&
			(node.expression.name.text === "createElement" ||
				node.expression.name.text === "createDocumentFragment")
		) {
			return formatLocation(relPath, sourceFile, node);
		}
		return null;
	});
	assert.deepEqual(
		violations,
		[],
		`Unexpected .createElement/.createDocumentFragment call:\n${violations.join("\n")}`
	);
});

test("src has no instanceof ShadowRoot checks", () => {
	const violations = collectAstViolations(collectTsFiles(srcDir), (node, _parent, relPath, sourceFile) => {
		if (
			ts.isBinaryExpression(node) &&
			node.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword &&
			ts.isIdentifier(node.right) &&
			node.right.text === "ShadowRoot"
		) {
			return formatLocation(relPath, sourceFile, node);
		}
		return null;
	});
	assert.deepEqual(violations, [], `Unexpected instanceof ShadowRoot check:\n${violations.join("\n")}`);
});

test("src has no bare timer or requestAnimationFrame calls", () => {
	const bareTimerNames = new Set([
		"setTimeout",
		"clearTimeout",
		"setInterval",
		"clearInterval",
		"requestAnimationFrame",
	]);
	const violations = collectAstViolations(collectTsFiles(srcDir), (node, _parent, relPath, sourceFile) => {
		if (
			ts.isCallExpression(node) &&
			ts.isIdentifier(node.expression) &&
			bareTimerNames.has(node.expression.text)
		) {
			return `${formatLocation(relPath, sourceFile, node)} (${node.expression.text})`;
		}
		return null;
	});
	assert.deepEqual(violations, [], `Unexpected bare timer/requestAnimationFrame call:\n${violations.join("\n")}`);
});

test("src/renderer/styles.css has no !important declarations", () => {
	const cssPath = path.join(repoRoot, "src", "renderer", "styles.css");
	const cssText = fs.readFileSync(cssPath, "utf8");
	const stripped = cssText.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, " "));
	const lines = stripped.split(/\r?\n/);
	const violations = [];
	for (let i = 0; i < lines.length; i += 1) {
		if (/!important\b/i.test(lines[i])) {
			violations.push(`src/renderer/styles.css:${i + 1}: ${lines[i].trim()}`);
		}
	}
	assert.deepEqual(violations, [], `Unexpected !important declaration:\n${violations.join("\n")}`);
});

test("src/settings.ts implements getSettingDefinitions and avoids deprecated calls", () => {
	const settingsPath = path.join(repoRoot, "src", "settings.ts");
	const settingsText = fs.readFileSync(settingsPath, "utf8");
	assert.ok(
		settingsText.includes("getSettingDefinitions("),
		"Expected src/settings.ts to implement getSettingDefinitions("
	);
	const forbidden = [".setDynamicTooltip(", ".setWarning(", "this.display("];
	const found = forbidden.filter((token) => settingsText.includes(token));
	assert.deepEqual(found, [], `Unexpected deprecated settings API usage:\n${found.join("\n")}`);
});

test("shipped CSS files parse without esbuild syntax warnings or errors", async () => {
	const cssFiles = ["src/renderer/styles.css", "styles.css"];
	const issues = [];
	for (const relPath of cssFiles) {
		const result = await esbuild.build({
			entryPoints: [path.join(repoRoot, relPath)],
			bundle: true,
			write: false,
			logLevel: "silent",
		});
		for (const item of [...result.errors, ...result.warnings]) {
			const line = item.location?.line ?? 0;
			const column = item.location?.column ?? 0;
			issues.push(`${relPath}:${line}:${column}: ${item.text}`);
		}
	}
	assert.deepEqual(issues, [], `Unexpected CSS syntax issues:\n${issues.join("\n")}`);
});
