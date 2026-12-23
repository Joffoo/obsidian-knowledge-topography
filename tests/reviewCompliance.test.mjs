import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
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
