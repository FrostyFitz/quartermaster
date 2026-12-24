#!/usr/bin/env node
// Semantic policy for the issue-filing guard: would a shell command file an
// issue somewhere by accident?
//
// Prints the refusal reason when it would, and nothing otherwise.
// It never evaluates, expands, sources, or runs any byte of the submitted
// command; the only process it starts is `git remote -v`, to learn which
// repositories are quartermaster's own upstream.
// docs/issue-guard.md owns the contract.

import { execFileSync } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Lexer, splitProgram, commandPosition } from "./fm-arm-command-policy.mjs";

const UNNAMED =
  "Refused: this issue filing does not name its repository. Add --repo OWNER/REPO (for gh api, write repos/OWNER/REPO/issues).";
const upstreamReason = (repo) =>
  `Refused: ${repo} is quartermaster's own upstream. To file there on purpose, put FM_UPSTREAM_ISSUE=1 in front of the command.`;

// Shell words that can stand in front of a command without being it.
const KEYWORDS = new Set(["!", "do", "elif", "else", "if", "then", "time", "until", "while"]);
const SHELLS = new Set(["bash", "dash", "sh", "zsh"]);

// Flags of `gh issue create` and `gh api` that take a value, so the value is
// never read as a flag or a path of its own.
const VALUE_FLAGS = new Set([
  "-R", "--repo", "-t", "--title", "-b", "--body", "-F", "--body-file", "--attach",
  "-a", "--assignee", "-l", "--label", "-m", "--milestone", "-p", "--project",
  "-T", "--template", "--recover", "--type", "--parent", "--blocked-by", "--blocking",
  "-X", "--method", "-f", "--raw-field", "--field", "-H", "--header", "-q", "--jq",
  "--input", "--hostname", "--cache", "--preview",
]);
// Giving `gh api` any of these without a method makes the call a POST.
const BODY_FLAGS = ["-f", "--raw-field", "-F", "--field", "--input"];

const GITHUB_URL =
  /^(?:(?:https?|ssh|git|git\+ssh):\/\/(?:[^@/]*@)?(?:www\.|ssh\.)?github\.com(?::\d+)?\/|(?:[^@/:]*@)?(?:ssh\.)?github\.com:\/?)([^/]+)\/([^/]+?)(?:\.git)?\/*$/i;
const SHORT_REPO = /^(?:github\.com\/)?([^/]+)\/([^/]+?)(?:\.git)?\/*$/i;

// The shared lexer cannot read a heredoc inside "$(...)" when its body holds a
// quote or bracket, so bodies are removed first, keeping each opening and
// closing word. A <<WORD inside quotes or a comment opens no heredoc.
// Line continuations are joined on the way.
function stripHeredocBodies(source) {
  let out = "";
  let index = 0;
  let pending = [];
  // Innermost context last: code (top level, $(...) or backticks) or a double quote.
  const stack = [{ close: "", depth: 0 }];

  const take = (length) => {
    out += source.slice(index, index + length);
    index += length;
  };
  const takeThrough = (pattern) => {
    pattern.lastIndex = index;
    take(pattern.test(source) ? pattern.lastIndex - index : source.length - index);
  };
  const takeArithmetic = () => {
    let depth = 0;
    let end = source.indexOf("(", index);
    for (; end < source.length; end += 1) {
      if (source[end] === "(") depth += 1;
      else if (source[end] === ")" && (depth -= 1) === 0) break;
    }
    take(end + 1 - index);
  };
  const skipBodies = () => {
    for (const { delimiter, stripTabs } of pending) {
      while (index < source.length) {
        const newline = source.indexOf("\n", index);
        const end = newline === -1 ? source.length : newline;
        const line = source.slice(index, end);
        const text = stripTabs ? line.replace(/^\t+/, "") : line;
        // Inside $(...) the closing parenthesis may share the delimiter's line.
        if (stack.at(-1).close === ")" && text.startsWith(`${delimiter})`)) {
          index += line.length - text.length + delimiter.length;
          break;
        }
        index = end + 1;
        if (text === delimiter) break;
      }
      out += delimiter;
      if (source[index] !== ")") out += "\n";
    }
    pending = [];
  };

  while (index < source.length) {
    const context = stack.at(-1);
    const rest = source.slice(index, index + 3);
    const char = rest[0];
    if (char === "\\") {
      if (rest[1] === "\n") index += 2;
      else take(2);
    } else if (rest === "$((") {
      takeArithmetic();
    } else if (rest.startsWith("$(")) {
      stack.push({ close: ")", depth: 0 });
      take(2);
    } else if (char === "`") {
      if (context.close === "`") stack.pop();
      else stack.push({ close: "`", depth: 0 });
      take(1);
    } else if (context.close === '"') {
      if (char === '"') stack.pop();
      take(1);
    } else if (char === '"') {
      stack.push({ close: '"', depth: 0 });
      take(1);
    } else if (char === "'") {
      takeThrough(/'[^']*'/y);
    } else if (rest.startsWith("$'")) {
      takeThrough(/\$'(?:\\[\s\S]|[^'\\])*'/y);
    } else if (char === "#" && /(?:^|[\s;&|()`])$/.test(out.slice(-1))) {
      takeThrough(/[^\n]*/y);
    } else if (rest.startsWith("((") && /(?:^|[\s;&|])$/.test(out.slice(-1))) {
      takeArithmetic();
    } else if (rest === "<<<") {
      take(3);
    } else if (rest.startsWith("<<")) {
      const opener = /<<(-?)[ \t]*((?:'[^'\n]*'|"[^"\n]*"|\\.|[^\s;&|<>()`'"\\])+)/y;
      opener.lastIndex = index;
      const match = opener.exec(source);
      if (match) {
        pending.push({ delimiter: match[2].replace(/['"\\]/g, ""), stripTabs: match[1] === "-" });
        take(match[0].length);
      } else {
        take(2);
      }
    } else if (char === "\n") {
      take(1);
      if (pending.length > 0) skipBodies();
    } else {
      if (char === "(") context.depth += 1;
      if (char === ")") {
        if (context.depth > 0) context.depth -= 1;
        else if (context.close === ")") stack.pop();
      }
      take(1);
    }
  }
  return out;
}

function parseArguments(words) {
  const positionals = [];
  const flags = new Map();
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (!word.value.startsWith("-") || word.value === "-") {
      positionals.push(word);
      continue;
    }
    let name = word.value;
    let attached = null;
    if (name.startsWith("--")) {
      const equals = name.indexOf("=");
      if (equals !== -1) {
        attached = name.slice(equals + 1);
        name = name.slice(0, equals);
      }
    } else {
      // In a short cluster the first value flag takes the rest of the word.
      for (let offset = 1; offset < word.value.length; offset += 1) {
        name = `-${word.value[offset]}`;
        if (!VALUE_FLAGS.has(name)) continue;
        attached = word.value.slice(offset + 1).replace(/^=/, "") || null;
        break;
      }
    }
    if (attached !== null) flags.set(name, { value: attached, literal: word.literal });
    else if (VALUE_FLAGS.has(name) && words[i + 1]) flags.set(name, words[(i += 1)]);
    else flags.set(name, null);
  }
  return { positionals, flags };
}

// For a command that files an issue, the repository it names (value "" when it
// names none); null for every other command. `literal` is false when the value
// is only known once the shell expands it.
function filingTarget(program, words) {
  const unnamed = { value: "", literal: true };
  const { positionals, flags } = parseArguments(words);
  if (flags.has("--help") || flags.has("-h")) return null;
  const [group, ...rest] = positionals;
  if (group?.value === "issue") {
    if (!["create", "new"].includes(rest[0]?.value)) return null;
    return flags.get("--repo") || flags.get("-R") || unnamed;
  }
  if (group?.value !== "api") return null;

  let method = "";
  if (program === "gh-axi" && /^(GET|POST|PUT|PATCH|DELETE|HEAD)$/i.test(rest[0]?.value ?? "")) {
    method = rest.shift().value;
  }
  method ||= flags.get("-X")?.value || flags.get("--method")?.value || "";
  method ||= program === "gh" && BODY_FLAGS.some((flag) => flags.has(flag)) ? "POST" : "GET";
  if (method.toUpperCase() !== "POST") return null;

  const endpoint = (rest[0]?.value ?? "").replace(/^https:\/\/api\.github\.com/i, "").replace(/[?#].*$/, "");
  const collection = endpoint.match(/^\/?repos\/([^/]+)\/([^/]+)\/issues\/?$/);
  if (!collection) return null;
  const [, owner, repo] = collection;
  if ([owner, repo].some((part) => /^(\{.*\}|:.*)$/.test(part))) return unnamed;
  return { value: `${owner}/${repo}`, literal: !`${owner}${repo}`.includes("$") };
}

function remoteUrls(directory) {
  const env = { ...process.env };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_COMMON_DIR;
  try {
    return execFileSync("git", ["-C", directory, "remote", "-v"], {
      encoding: "utf8",
      env,
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    })
      .split("\n")
      .map((line) => line.split("\t")[1]?.replace(/ \((?:fetch|push)\)(?: \[[^\]]*\])?$/, ""))
      .filter(Boolean);
  } catch {
    return [];
  }
}

function isDirectory(target) {
  try {
    return statSync(target).isDirectory();
  } catch {
    return false;
  }
}

// Every GitHub repository named by a remote of the checkout holding this file,
// following a remote that is a local directory one step.
function upstreamRepositories() {
  const root = path.dirname(path.dirname(realpathSync(fileURLToPath(import.meta.url))));
  const repositories = new Set();
  const add = (url) => {
    const match = url.match(GITHUB_URL);
    if (match) repositories.add(`${match[1]}/${match[2]}`.toLowerCase());
    return Boolean(match);
  };
  for (const url of remoteUrls(root)) {
    if (add(url)) continue;
    const local = path.resolve(root, url.replace(/^file:\/\//, ""));
    if (isDirectory(local)) remoteUrls(local).forEach(add);
  }
  return repositories;
}

function judgeNode(tokens, depth) {
  let start = 0;
  while (tokens[start]?.type === "word" && KEYWORDS.has(tokens[start].value)) start += 1;
  const position = commandPosition(tokens.slice(start));
  if (!position.command) return "";
  const program = path.basename(position.command.value);
  const words = position.words.slice(position.index + 1);
  if (SHELLS.has(program)) {
    const flag = words.findIndex((word) => /^-[A-Za-z]*c[A-Za-z]*$/.test(word.value));
    return flag === -1 || !words[flag + 1] ? "" : judge(words[flag + 1].value, depth + 1);
  }
  if (program !== "gh" && program !== "gh-axi") return "";

  const target = filingTarget(program, words);
  if (!target) return "";
  if (target.literal && !target.value) return UNNAMED;
  const marker = position.words
    .slice(0, position.index)
    .findLast((word) => word.value.startsWith("FM_UPSTREAM_ISSUE="));
  if (marker?.value === "FM_UPSTREAM_ISSUE=1" || !target.literal) return "";
  const match = target.value.match(GITHUB_URL) || target.value.match(SHORT_REPO);
  if (!match) return "";
  const repository = `${match[1]}/${match[2]}`;
  return upstreamRepositories().has(repository.toLowerCase()) ? upstreamReason(repository) : "";
}

// The first refusal among the commands this source would run, or "".
function judge(source, depth = 0) {
  if (depth > 12) return "";
  const lexed = new Lexer(stripHeredocBodies(source)).tokenize();
  if (lexed.error) return "";
  for (const node of splitProgram(lexed.tokens).nodes) {
    // Substitutions and ( ) or { } groups run commands of their own.
    for (const token of node) {
      const inner = token.type === "group" ? [token.content] : (token.subs ?? []).map((sub) => sub.content);
      for (const content of inner) {
        const reason = judge(content, depth + 1);
        if (reason) return reason;
      }
    }
    // A backslash before a newline at the start of a word lexes as an empty word.
    const words = node.filter((token) => token.type !== "word" || token.value || token.quoted || token.subs.length);
    const reason = judgeNode(words, depth);
    if (reason) return reason;
  }
  return "";
}

const [flag, command] = process.argv.slice(2);
if (flag === "--command" && command) {
  const reason = judge(command);
  if (reason) process.stdout.write(`${reason}\n`);
}
