import { DEFAULT_CORE_CONFIG } from "../types.ts";
import { isPathAllowed } from "./tools_policy.ts";
import { DEFAULT_ARCHIVE_MARK } from "../archive.ts";
import { tmpdir } from "node:os";
import { isAbsolute, resolve } from "node:path";

export interface BashValidationResult {
  safe: boolean;
  reason?: string;
  /** The first command token that caused a denial, when one is identifiable. */
  command?: string;
}

const FORBIDDEN_WORDS = new Set([
  "sudo",
  "su",
  "rm",
  "rmdir",
  "mkfs",
  "dd",
  "chmod",
  "chown",
  "kill",
  "pkill",
  "killall",
  "shutdown",
  "reboot",
  "curl",
  "wget",
  "nc",
  "netcat",
  "ncat",
  "socat",
  "ssh",
  "scp",
  "sftp",
  "ftp",
  "telnet",
]);

const SAFE_PIPE_COMMANDS = new Set([
  "grep",
  "egrep",
  "fgrep",
  "head",
  "tail",
  "jq",
  "wc",
  "sort",
  "uniq",
  "cut",
  "awk",
  "sed",
  "tr",
  "less",
  "more",
  "column",
  "cat",
]);

/**
 * Directories a triage session may use as scratch space. The OS temp dir is
 * not always the literal `/tmp` (macOS uses `/private/var/folders/.../T`),
 * so both the platform value and its `/private` symlink spelling are kept.
 */
function scratchRoots(): string[] {
  const roots = new Set<string>();
  const add = (path: string | undefined) => {
    if (!path) return;
    const normalized = path.replace(/\\/g, "/").replace(/\/+$/, "");
    if (!normalized) return;
    roots.add(`${normalized}/`);
    if (normalized.startsWith("/private/")) {
      roots.add(`${normalized.slice("/private".length)}/`);
    } else if (normalized.startsWith("/")) {
      roots.add(`/private${normalized}/`);
    }
  };
  add(tmpdir());
  add("/tmp");
  add("/var/tmp");
  add("/private/tmp");
  add("/private/var/tmp");
  // macOS gives each login session its own per-user temp root. The process
  // tmpdir is one of them; another session's command may still be under a
  // sibling `/private/var/folders/<x>/<hash>/T/` root.
  roots.add("/var/folders/*/*/T/**");
  roots.add("/private/var/folders/*/*/T/**");
  return [...roots];
}

function writeRoots(allowedWritePaths: readonly string[]): string[] {
  // A triage session always owns the case-note archive, even when the binding
  // did not configure a write allowlist.
  const reportRoots = allowedWritePaths.length > 0 ? allowedWritePaths : [DEFAULT_ARCHIVE_MARK];
  return [...reportRoots, ...scratchRoots()];
}

/** Resolve relative paths against the turn cwd before applying a path policy. */
function pathAllowed(filePath: string, roots: readonly string[], cwd?: string): boolean {
  if (!filePath) return false;
  const base = cwd ?? process.cwd();
  const target = isAbsolute(filePath) ? filePath : resolve(base, filePath);
  // The first pass lets relative report patterns match after stripping cwd.
  // The second keeps absolute scratch roots (e.g. /tmp) matching even when the
  // path sits under the turn cwd.
  return isPathAllowed(target, roots, base) || isPathAllowed(target, roots);
}

/**
 * Mask single- and double-quoted strings so shell syntax analysis is not
 * confused by arguments containing quotes, spaces, or pipe characters.
 */
function maskQuotedStrings(input: string): { masked: string; strings: string[] } {
  const strings: string[] = [];
  let out = "";
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (ch === "'") {
      const end = input.indexOf("'", i + 1);
      if (end === -1) {
        out += input.slice(i);
        break;
      }
      const str = input.slice(i + 1, end);
      strings.push(str);
      out += `__STR_${strings.length - 1}__`;
      i = end + 1;
    } else if (ch === '"') {
      let j = i + 1;
      let str = "";
      while (j < input.length) {
        if (input[j] === "\\" && j + 1 < input.length) {
          const escaped = input[j + 1];
          // In double quotes the shell only consumes the backslash before a
          // few characters. `\n` stays two characters and must reach Python
          // as such; dropping the backslash corrupts the inline-code screen.
          str += '"\\$`'.includes(escaped) || escaped === "\\" ? escaped : `\\${escaped}`;
          j += 2;
        } else if (input[j] === '"') {
          break;
        } else {
          str += input[j];
          j++;
        }
      }
      strings.push(str);
      out += `__STR_${strings.length - 1}__`;
      i = j + 1;
    } else {
      out += ch;
      i++;
    }
  }
  return { masked: out, strings };
}


/**
 * Drop heredoc bodies before any syntax scan. A case note is full of `>`,
 * backticks and code, and none of that is a redirection or a command.
 * The terminator must be a single unquoted word (`<<'EOF'`, `<<EOF`); a
 * missing terminator leaves the tail in place so it is still checked.
 */
function stripHeredocs(input: string): {
  command: string;
  bodies: string[];
  writes: Array<{ path: string; body: number }>;
} {
  const lines = input.split("\n");
  const out: string[] = [];
  const bodies: string[] = [];
  const writes: Array<{ path: string; body: number }> = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const op = line.match(/<<-?\s*(?:'([^'\n]+)'|"([^"\n]+)"|\\?([^\s'"\\;|&]+))/);
    const terminator = op?.[1] ?? op?.[2] ?? op?.[3];
    if (!op || !terminator || terminator.startsWith("__STR_")) {
      out.push(line);
      i++;
      continue;
    }
    const head = line.slice(0, op.index).replace(/\s*\d*$/, "").trimEnd();
    const closing = lines.findIndex((body, at) => at > i && body.trim() === terminator);
    if (closing === -1) {
      out.push(line);
      i++;
      continue;
    }
    bodies.push(lines.slice(i + 1, closing).join("\n"));
    const bodyIndex = bodies.length - 1;
    const stdin = /(?:^|[\s;&|])-$/.test(head);
    // `cat > /tmp/x.py <<EOF` is a heredoc write; `python3 - <<EOF` is stdin.
    // Keep the target so a same-command interpreter run can screen the body.
    if (!stdin) {
      const redirect = /(?:>>|>)\s*([^\s;&|]+)/.exec(head);
      const target = redirect?.[1]?.replace(/^['"]|['"]$/g, "");
      if (target && !target.startsWith("&") && !/^\d+$/.test(target)) {
        writes.push({ path: target, body: bodyIndex });
      }
    }
    out.push(stdin ? `${head} __HEREDOC_${bodyIndex}__` : head);
    i = closing + 1;
  }
  return { command: out.join("\n"), bodies, writes };
}

/** First identifiable command token, so the block list can offer "allow this". */
function commandToken(command: string): string {
  const head = command.trim().split(/\s+/)[0] ?? "";
  return head.replace(/[^A-Za-z0-9._+-]/g, "").toLowerCase();
}

/**
 * The binary a token actually names: `/bin/rm` and `rm` are the same program.
 * Quoted fragments collapse to an empty string, so they never match a command.
 */
function binaryName(token: string): string {
  const base = token.trim().split("/").pop() ?? "";
  return base.replace(/[^A-Za-z0-9.+-]/g, "").toLowerCase();
}

function isSafeScriptTarget(target: string, definedVars: Set<string>, strings: string[]): boolean {
  let path = target.trim();
  // Resolve masked string if target was quoted
  const strMatch = /^__STR_(\d+)__$/.exec(path);
  if (strMatch) {
    const idx = Number(strMatch[1]);
    path = strings[idx] ?? path;
  }
  // Variable reference, e.g. $S or ${S}
  const varMatch = /^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/.exec(path);
  if (varMatch) {
    return definedVars.has(varMatch[1]);
  }
  // Disallow flags like -c, -m, etc.
  if (path.startsWith("-")) return false;

  // Path must target .agents/skills/, skills/, or ~/.pi/agent/skills/
  const normalized = path.replace(/\\/g, "/");
  return (
    normalized.includes(".agents/skills/") ||
    normalized.startsWith(".agents/skills/") ||
    normalized.includes("/skills/") ||
    normalized.startsWith("skills/") ||
    normalized.includes(".pi/agent/skills/")
  );
}

/**
 * Validate whether a bash command from a group session is a safe diagnostic / skill script.
 * Blocks arbitrary shell commands, destructive binaries, subshells, and unauthorized file writes.
 */
export function validateGroupBashCommand(
  rawCmd: string,
  allowedWritePaths: readonly string[] = [],
  cwd?: string,
): BashValidationResult {
  return validateGroupBashCommandWith(rawCmd, [], allowedWritePaths, cwd);
}

/**
 * Group bash check with an optional extra command allowlist and safe write path allowlist.
 * The built-in dangerous-command list still wins over anything in the allowlist.
 */
export function validateGroupBashCommandWith(
  rawCmd: string,
  allowedCommands: readonly string[] = [],
  allowedWritePaths: readonly string[] = [],
  cwd?: string,
): BashValidationResult {
  const clean = rawCmd.replace(/\\\r?\n/g, " ").trim();
  if (!clean) return { safe: false, reason: "命令为空" };
  const allowed = new Set(
    allowedCommands.map((item) => item.trim().toLowerCase()).filter(Boolean),
  );

  // 1. A heredoc body is the file, not the command. Checked before the
  //    subshell scan so a backtick inside a case note is not a command.
  const { command: stripped, bodies: heredocs } = stripHeredocs(clean);

  // 2. Hard check for subshell substitutions: $(...) or `...`
  if (/\$\(|\`/.test(stripped)) {
    return { safe: false, reason: "群聊安全限制：禁止使用 $() 或反引号子 shell 替换" };
  }

  // 3. Mask quotes
  const { masked, strings } = maskQuotedStrings(stripped);

  // 4. Check for unauthorized file redirections (> or >> not pointing to /dev/null, /tmp/, or allowedWritePaths)
  // Look for > or >> followed by anything other than /dev/null, /tmp/, or fd duplication like 2>&1
  const redirectMatches = masked.matchAll(/(?:>>|>)\s*([^\s;&|]+)/g);
  for (const m of redirectMatches) {
    const dest = m[1]?.trim();
    if (!dest) continue;
    if (dest.startsWith("&")) continue; // e.g. 2>&1
    let resolvedDest = dest;
    const strMatch = /^__STR_(\d+)__$/.exec(dest);
    if (strMatch) {
      resolvedDest = strings[Number(strMatch[1])] ?? dest;
    }
    if (resolvedDest !== "/dev/null" && !resolvedDest.startsWith("/tmp/") && !resolvedDest.startsWith("/dev/null")) {
      if (allowedWritePaths.length > 0 && isPathAllowed(resolvedDest, allowedWritePaths, cwd)) {
        continue;
      }
      return {
        safe: false,
        command: resolvedDest,
        reason: `群聊安全限制：禁止重定向写入非临时文件 (${resolvedDest})`,
      };
    }
  }

  // 5. Split statements by semicolon, newline, or &&
  const statements = masked
    .split(/[;\n]|&&/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (statements.length === 0) {
    return { safe: false, reason: "未解析出有效执行命令" };
  }

  const definedVars = new Set<string>();
  let inSafeSkillsDir = false;

  for (const stmt of statements) {
    // Check pipeline stages
    const stages = stmt
      .split(/\s*(?:\||&&)\s*/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (stages.length === 0) continue;

    // Stage 0: primary command
    const stage0 = stages[0];
    const tokens = stage0.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;

    // Check forbidden words in unquoted tokens
    for (const token of tokens) {
      const bare = token.replace(/[^A-Za-z0-9_-]/g, "").toLowerCase();
      if (FORBIDDEN_WORDS.has(bare)) {
        return { safe: false, command: bare, reason: `群聊安全限制：禁止执行高危命令 [${bare}]` };
      }
    }

    // Check safe directory navigation: cd / pwd
    const cmd0 = tokens[0].toLowerCase();
    if (cmd0 === "cd" || cmd0 === "pwd") {
      if (cmd0 === "cd" && tokens.length > 1) {
        let target = tokens[tokens.length - 1];
        const strMatch = /^__STR_(\d+)__$/.exec(target);
        if (strMatch) {
          target = strings[Number(strMatch[1])] ?? target;
        }
        if (isSafeScriptTarget(target, definedVars, strings)) {
          inSafeSkillsDir = true;
        } else {
          inSafeSkillsDir = false;
        }
      }
      continue;
    }

    // Check if Stage 0 is a variable assignment: e.g. S=.agents/skills/... or export S=...
    const rawAssign =
      tokens[0] === "export" && tokens.length === 2
        ? tokens[1]
        : tokens.length === 1
          ? tokens[0]
          : null;
    if (rawAssign) {
      const assignMatch = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(rawAssign);
      if (assignMatch) {
        const varName = assignMatch[1];
        const val = assignMatch[2];
        if (isSafeScriptTarget(val, definedVars, strings)) {
          definedVars.add(varName);
          continue;
        }
        return { safe: false, reason: `群聊安全限制：变量 [${varName}] 赋值未指向受信任的技能脚本路径` };
      }
    }

    // A named allowlist command may run as the primary stage. Skill scripts remain allowed too.
    const isPython = /^python(3(\.\d+)?)?$/.test(cmd0) || cmd0 === "py";
    const isShell = cmd0 === "sh" || cmd0 === "bash";
    const reportTargets = tokens
      .slice(1)
      .map((token) => unmask(token, strings))
      .filter((token) => !token.startsWith("-") && !isRedirection(token) && !/^__HEREDOC_\d+__$/.test(token));
    const writesReport =
      (cmd0 === "cat" || cmd0 === "mkdir" || cmd0 === "tee" || cmd0 === "printf") &&
      reportTargets.length > 0 &&
      reportTargets.every((target) => isPathAllowed(target, allowedWritePaths, cwd));

    if (allowed.has(cmd0) || writesReport) {
      // Pipeline filters below still apply. A report command may only name
      // files inside the write allowlist, which the redirect check covers too.
    } else if (isPython || isShell) {
      if (tokens.length < 2) {
        return { safe: false, reason: "群聊安全限制：python/sh 必须指定脚本文件路径" };
      }
      const scriptTarget = tokens[1];
      const isRelativeSafeScript =
        inSafeSkillsDir &&
        !scriptTarget.startsWith("/") &&
        !scriptTarget.includes("..");

      if (isSafeScriptTarget(scriptTarget, definedVars, strings) || isRelativeSafeScript) {
        // Safe script execution
      } else {
        return { safe: false, reason: `群聊安全限制：仅允许执行 .agents/skills/ 或 skills/ 下的排查脚本 (${scriptTarget})` };
      }
    } else if (
      isSafeScriptTarget(tokens[0], definedVars, strings) ||
      (inSafeSkillsDir &&
        (tokens[0].startsWith("./") || !tokens[0].startsWith("/")) &&
        !tokens[0].includes(".."))
    ) {
      // Direct executable script, e.g. .agents/skills/.../run.py or ./run.py in skills dir
    } else {
      return {
        safe: false,
        command: cmd0,
        reason: `群聊安全限制：未被允许的命令 [${cmd0}]，仅放行技能排查脚本`,
      };
    }

    // Pipeline stages 1+: must be safe filter tools
    for (let p = 1; p < stages.length; p++) {
      const pipeTokens = stages[p].split(/\s+/).filter(Boolean);
      if (pipeTokens.length === 0) continue;
      const pipeCmd = pipeTokens[0].toLowerCase().replace(/[^A-Za-z0-9_-]/g, "");
      if (!SAFE_PIPE_COMMANDS.has(pipeCmd)) {
        return { safe: false, command: pipeCmd, reason: `群聊安全限制：管道过滤仅支持常见只读工具 (${pipeCmd})` };
      }
    }
  }

  return { safe: true };
}

/**
 * Writable-blacklist mode for a trusted group. Reads and writes run freely,
 * so the check is narrow: a dangerous or remote binary is still refused, and
 * a write target inside a protected directory is refused. Everything else is
 * allowed.
 *
 * This is the inverse of the diagnostic probe check: instead of a read-only
 * whitelist it enforces "change anything you like, except destructive
 * commands and except these fixed directories".
 */
export function validateGroupWritableBashCommand(
  rawCmd: string,
  protectedWritePaths: readonly string[] = [],
  cwd?: string,
  allowedBashCommands: readonly string[] = [],
): BashValidationResult {
  const clean = rawCmd.replace(/\\\r?\n/g, " ").trim();
  if (!clean) return { safe: false, reason: "命令为空" };
  // No list passed in means the core config's default. The list itself lives
  // in config (DEFAULT_CORE_CONFIG.protectedWritePaths), not here.
  const protectedPaths =
    protectedWritePaths.length > 0
      ? protectedWritePaths
      : DEFAULT_CORE_CONFIG.protectedWritePaths;

  // 1. Mask quotes so a payload such as `grep 'rm -rf'` is not the command.
  //    Heredoc bodies go first: a case note is data, not a redirect target.
  const stripped = stripHeredocs(clean);
  const { masked, strings } = maskQuotedStrings(stripped.command);
  const heredocs = stripped.bodies;

  // 2. A write target inside a protected directory is refused. This covers
  //    both path-writing commands (`rm foo/bar`, `touch .agents/skills/x`)
  //    and, for the destructive binaries, the whole command is refused in step
  //    4 regardless of path. rm/chmod/chown/dd are therefore always blocked.
  const statements = masked
    .split(/[;\n]|&&|\|\||\|/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const statement of statements) {
    const tokens = statement
      .split(/\s+/)
      .map((token) => unmask(token, strings))
      .filter(Boolean);
    const cmd = binaryName(tokens[0] ?? "");
    if (!cmd) continue;
    if (cmd === "cd" || cmd === "pwd" || cmd === "echo" || cmd === "grep" || cmd === "printf" || cmd === "cat") continue;
    // Path-scoped writes that are allowed in general but refused into protected
    // dirs. rm/chmod/rmdir are destructive and already refused by step 4.
    const writeCmds = new Set(["mv", "cp", "touch", "mkdir", "truncate", "ln", "install", "tee"]);
    if (!writeCmds.has(cmd)) continue;
    for (const token of tokens.slice(1)) {
      if (token.startsWith("-")) continue;
      if (/^\d*[<>]/.test(token) || token === ">" || token === ">>") continue;
      if (isPathAllowed(token, protectedPaths, cwd)) {
        return {
          safe: false,
          command: cmd,
          reason: `群聊安全限制：禁止对受保护目录执行变更 (${token})`,
        };
      }
    }
  }

  // 3. Redirections (`> file`) into a protected path are refused too.
  const redirectMatches = masked.matchAll(/(?:>>|>)\s*([^\s;&|]+)/g);
  for (const m of redirectMatches) {
    const dest = m[1]?.trim();
    if (!dest || dest.startsWith("&")) continue;
    const resolvedDest = unmask(dest, strings);
    if (isPathAllowed(resolvedDest, protectedPaths, cwd)) {
      return {
        safe: false,
        command: "redirect",
        reason: `群聊安全限制：禁止重定向写入受保护目录 (${resolvedDest})`,
      };
    }
  }

  // 4. A destructive or remote binary run as a command is refused. Only
  //    command positions are checked — a quoted word in an argument
  //    (`grep 'kill' app.log`) is data, not a command — but wrappers and
  //    assignments are resolved so `env rm`, `xargs rm` and `FOO=1 rm` all
  //    reach the binary that actually runs.
  for (const statement of statements) {
    for (const stage of statement.split("|")) {
      const stageTokens = stage.trim().split(/\s+/).filter(Boolean);
      if (stageTokens.length === 0) continue;
      let idx = 0;
      const resolve = () => {
        while (idx < stageTokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(stageTokens[idx])) idx++;
        while (idx < stageTokens.length) {
          const head = binaryName(unmask(stageTokens[idx], strings));
          if (!WRAPPERS.has(head)) break;
          idx++;
          while (idx < stageTokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(stageTokens[idx])) idx++;
          while (idx < stageTokens.length && unmask(stageTokens[idx], strings).startsWith("-")) idx++;
        }
        while (idx < stageTokens.length && unmask(stageTokens[idx], strings).startsWith("-")) idx++;
        return unmask(stageTokens[idx] ?? "", strings);
      };
      const bare = binaryName(resolve());
      if (DIAGNOSTIC_DESTRUCTIVE.has(bare) || REMOTE_SESSION_FORBIDDEN.has(bare)) {
        return { safe: false, command: bare, reason: `群聊安全限制：禁止执行高危命令 [${bare}]` };
      }
    }
  }

  return { safe: true };
}

/**
 * Remote shells and file transfer reach another machine, so they are refused
 * everywhere. curl and wget are not: fetching a URL is a read.
 */
const REMOTE_SESSION_FORBIDDEN = new Set([
  "nc",
  "netcat",
  "ncat",
  "socat",
  "ssh",
  "scp",
  "sftp",
  "ftp",
  "telnet",
]);

/** Group chat bans network clients outright. Triage still uses curl and wget to read a response. */
const GROUP_ONLY_FORBIDDEN = new Set([
  "curl",
  "wget",
  ...REMOTE_SESSION_FORBIDDEN,
]);

const DIAGNOSTIC_DESTRUCTIVE = new Set(
  [...FORBIDDEN_WORDS].filter((word) => word !== "curl" && word !== "wget"),
);

/**
 * Commands whose arguments are data rather than commands: `grep rm app.log`
 * searches for the word "rm", it does not run rm. Their arguments are not
 * scanned for destructive binaries, so a search for a forbidden word stays a
 * search.
 */
const DIAGNOSTIC_DATA_COMMANDS = new Set([
  "grep",
  "egrep",
  "fgrep",
  "rg",
  "ag",
  "awk",
  "gawk",
  "sed",
  "jq",
  "cat",
  "echo",
  "printf",
  "head",
  "tail",
  "cut",
  "sort",
  "uniq",
  "tr",
  "wc",
  "nl",
  "column",
  "strings",
  "paste",
  "base64",
  "diff",
  "cmp",
  "date",
  "ps",
  "ss",
  "netstat",
  "lsof",
  "du",
  "df",
  "stat",
  "file",
]);

/** Interpreters that run a script file, so their argument is a path. */
const DIAGNOSTIC_INTERPRETERS = new Set([
  "python",
  "python3",
  "py",
  "node",
  "perl",
  "ruby",
  "bash",
  "sh",
  "zsh",
  "php",
]);

/** Python modules that only read: `python3 -m json.tool` formats, it does not mutate. */
const SAFE_PYTHON_MODULES = new Set([
  "json.tool",
  "json",
  "base64",
  "timeit",
  "pprint",
  "csv",
  "textwrap",
  "uuid",
  "hashlib",
  "statistics",
  "decimal",
  "fractions",
  "string",
  "datetime",
  "calendar",
  "zoneinfo",
  "difflib",
  "filecmp",
  "fnmatch",
  "glob",
  "ipaddress",
  "keyword",
  "numbers",
  "operator",
  "platform",
  "random",
  "re",
  "reprlib",
  "struct",
  "types",
  "unicodedata",
  "collections",
  "itertools",
  "functools",
  "math",
  "argparse",
  "ast",
  "configparser",
  "contextlib",
  "copy",
  "enum",
  "errno",
  "html",
  "http.client",
  "imaplib",
  "inspect",
  "io",
  "linecache",
  "locale",
  "logging",
  "mimetypes",
  "pkgutil",
  "plistlib",
  "posixpath",
  "queue",
  "selectors",
  "shlex",
  "stat",
  "sysconfig",
  "token",
  "tokenize",
  "traceback",
  "tracemalloc",
  "typing",
  "urllib.parse",
  "warnings",
  "xml.dom.minidom",
  "xml.etree.ElementTree",
  "xml.sax",
  "zoneinfo",
]);

/** Call shapes that mutate the machine even when no forbidden module is imported. */
const INLINE_FORBIDDEN_CALLS = [
  /\bos\.(system|popen|spawnl|spawnle|spawnlp|spawnlpe|spawnv|spawnve|spawnvp|spawnvpe|execl|execle|execlp|execlpe|execv|execve|execvp|execvpe|remove|unlink|rmdir|removedirs|rename|replace|symlink|link|chmod|chown|truncate|kill|fork|setuid|setgid)\b/,
  /\bos\.(mkdir|makedirs)\b/,
  /\b(subprocess|shutil|socket|pty|importlib|ctypes|multiprocessing|signal)\b/,
  /\b__import__\b/,
  /\b(eval|exec|compile)\s*\(/,
  /\bopen\s*\([^)]*['"][wax+]/,
  /\bopen\s*\([^)]*mode\s*=\s*['"][wax+]/,
  /\.(write|write_text|write_bytes|unlink|mkdir|rmdir|touch|rename|chmod|symlink_to)\s*\(/,
  /\bPath\s*\([^)]*\)\s*\.\s*replace\s*\(/,
  /\bos\.environ\s*\[/,
  /\bsys\.modules\b/,
];

/**
 * Commands that write, delete, install, or open a remote session. A bare name
 * match is not enough: `git reset` reads nothing, and `tee` writes whatever it
 * is piped. The group forbidden list stays separate because group chat also
 * rejects network clients such as curl.
 */
const DIAGNOSTIC_FORBIDDEN = new Set([
  ...DIAGNOSTIC_DESTRUCTIVE,
  "mv",
  "cp",
  "install",
  "ln",
  "mkdir",
  "touch",
  "truncate",
  "tee",
  "rsync",
  "tar",
  "unzip",
  "zip",
  "git",
  "npm",
  "pnpm",
  "yarn",
  "docker",
  "kubectl",
  "mysql",
  "psql",
  "sqlite3",
]);

/** git subcommands that only read the repo. Anything else is a mutation. */
const GIT_READONLY = new Set([
  "status",
  "log",
  "diff",
  "show",
  "blame",
  "branch",
  "tag",
  "remote",
  "ls-files",
  "rev-parse",
  "describe",
  "reflog",
  "shortlog",
  "cat-file",
  "config",
  "stash",
  "grep",
  "merge-base",
]);

/** Package-manager subcommands that do not install, publish, or run a script. */
const PACKAGE_READONLY = new Set(["ls", "list", "view", "info", "outdated", "why"]);

/** `find -exec` targets that only read their input. */
const READONLY_FIND_EXEC = new Set([
  "cat",
  "head",
  "tail",
  "grep",
  "egrep",
  "fgrep",
  "rg",
  "wc",
  "stat",
  "file",
  "ls",
  "du",
  "echo",
  "printf",
  "sed",
  "awk",
  "gawk",
  "strings",
  "base64",
  "jq",
  "sort",
  "uniq",
  "cut",
  "tr",
  "nl",
  "column",
  "diff",
  "cmp",
]);

/**
 * Commands that may not be widened by the operator allowlist. Offering
 * "allow" for these would save a policy that cannot take effect: they either
 * run arbitrary inline code, write files, or have no read-only subset.
 */
const NON_ALLOWLISTABLE = new Set([
  ...DIAGNOSTIC_FORBIDDEN,
  ...DIAGNOSTIC_INTERPRETERS,
  "find",
  "sed",
  "awk",
  "gawk",
]);

export function canAllowBashCommand(command: string): boolean {
  const name = command.trim().toLowerCase();
  if (!/^[a-z][a-z0-9._+-]*$/.test(name)) return false;
  return !NON_ALLOWLISTABLE.has(name);
}

/** Prefixes that run the command that follows, e.g. `env rm`. */
const WRAPPERS = new Set(["env", "time", "nice", "nohup", "command", "exec", "xargs", "stdbuf", "builtin", "ionice"]);


/**
 * The refusal for a mutating command in triage mode. The advice that follows
 * depends on the session: a DM can switch to remediation mode, a group chat
 * cannot, so the caller adds the guidance it can actually offer.
 */
export const TRIAGE_MUTATION = "排查模式安全拦截：检测到修改/破坏性指令";

/** Commands that only create or remove filesystem entries. */
const PATH_WRITING_COMMANDS = new Set(["mkdir", "touch", "truncate"]);

function unmask(token: string, strings: string[]): string {
  const strMatch = /^__STR_(\d+)__$/.exec(token);
  return strMatch ? strings[Number(strMatch[1])] ?? token : token;
}

/** True for a redirection token, which means the program comes from stdin. */
function isRedirection(token: string): boolean {
  return /^(?:\d*>>?\d*|&|<<?|>)?$/.test(token) || /^\d+[<>]/.test(token);
}

interface InlineCode {
  language: "python" | "node" | "perl" | "shell";
  code: string;
}

/** The snippet an interpreter would run inline, when it has one. */
function inlineCodeOf(cmd: string, args: string[], heredocBodies: readonly string[] = []): InlineCode | undefined {
  const next = (flag: string): string | undefined => {
    const at = args.indexOf(flag);
    return at >= 0 ? args[at + 1] : undefined;
  };
  if ((cmd === "python" || cmd === "python3" || cmd === "py") && args.includes("-c")) {
    return { language: "python", code: next("-c") ?? "" };
  }
  // `python3 - <<'PY'` has no code flag. The body was removed before tokenization,
  // so it travels with the operator token instead of being scanned as shell.
  const heredoc = args.find((arg) => /^__HEREDOC_\d+__$/.test(arg));
  if ((cmd === "python" || cmd === "python3" || cmd === "py") && heredoc) {
    const at = Number(heredoc.slice("__HEREDOC_".length, -2));
    return { language: "python", code: heredocBodies[at] ?? "" };
  }
  if (cmd === "node" && (args.includes("-e") || args.includes("--eval"))) {
    return { language: "node", code: next("-e") ?? next("--eval") ?? "" };
  }
  if (cmd === "perl" && args.some((arg) => arg === "-e" || arg.startsWith("-e"))) {
    const flag = args.find((arg) => arg === "-e" || arg.startsWith("-e")) ?? "-e";
    const code = flag === "-e" ? next("-e") : flag.slice(2);
    return { language: "perl", code: code ?? "" };
  }
  if ((cmd === "bash" || cmd === "sh" || cmd === "zsh" || cmd === "fish") && args.includes("-c")) {
    return { language: "shell", code: next("-c") ?? "" };
  }
  if (cmd === "eval") return { language: "shell", code: args.join(" ") };
  return undefined;
}

/** The script file an interpreter would run, when it has one. */
function scriptPathOf(cmd: string, args: string[]): string | undefined {
  const candidates = args.filter(
    (arg) => !arg.startsWith("-") && arg !== "-" && !isRedirection(arg) && arg !== "-e" && arg !== "-c" && !/^__HEREDOC_\d+__$/.test(arg),
  );
  if (candidates.length === 0) return undefined;
  const first = candidates[0];
  // A module name (`python3 -m json.tool`) is code, not a script file.
  if (cmd === "python" || cmd === "python3" || cmd === "py") {
    const at = args.indexOf("-m");
    if (at >= 0 && args[at + 1] === first) return undefined;
  }
  return first;
}

/** The Python module an interpreter would run, when it has one. */
function pythonModuleOf(cmd: string, args: string[]): string | undefined {
  if (cmd !== "python" && cmd !== "python3" && cmd !== "py") return undefined;
  const at = args.indexOf("-m");
  if (at < 0) return undefined;
  return args[at + 1];
}

/** The code language of an interpreter, for the inline safety screen. */
function interpreterLanguage(cmd: string): InlineCode["language"] | undefined {
  if (cmd === "python" || cmd === "python3" || cmd === "py") return "python";
  if (cmd === "node") return "node";
  if (cmd === "perl") return "perl";
  if (["bash", "sh", "zsh", "fish"].includes(cmd)) return "shell";
  return undefined;
}

function scriptKey(path: string, cwd?: string): string {
  return isAbsolute(path) ? path : resolve(cwd ?? process.cwd(), path);
}

/** A script under a world-writable directory can be swapped between write and run. */
function isUntrustedScriptPath(path: string, cwd?: string, baseCwd?: string): boolean {
  const normalized = path.replace(/\\/g, "/");
  // Skill scripts are the one executable class triage may run. A workspace
  // mounted under /tmp (common in tests) must not turn them into temp scripts.
  if (
    normalized.includes(".agents/skills/") ||
    normalized.startsWith("skills/") ||
    normalized.includes("/skills/") ||
    normalized.includes(".pi/agent/skills/")
  ) {
    return false;
  }
  // An absolute path is judged on its own. A relative script only becomes
  // untrusted when the command cd'ed into a scratch directory; one that is
  // merely relative to an already-mounted scratch workspace stays trusted.
  // Without a caller-supplied baseline, the process directory is the baseline,
  // so `cd /tmp && python3 x.py` is still screened.
  if (isAbsolute(path)) return pathAllowed(path, scratchRoots());
  if (!cwd) return false;
  const baseline = baseCwd ?? process.cwd();
  return pathAllowed(path, scratchRoots(), cwd) && !pathAllowed(path, scratchRoots(), baseline);
}


function inlineWriteAllowed(code: string, allowedWritePaths: readonly string[], cwd?: string): boolean {
  const roots = writeRoots(allowedWritePaths);
  const assigned = new Map<string, string>();
  for (const match of code.matchAll(/\b([A-Za-z_]\w*)\s*=\s*['"]([^'"]+)['"]/g)) {
    assigned.set(match[1], match[2]);
  }
  const resolveTarget = (expr: string): string => {
    const value = expr.trim().replace(/^['"]|['"]$/g, "");
    return assigned.get(value) ?? value;
  };
  let sawWrite = false;
  let disallowed = false;
  const checkTarget = (target: string) => {
    sawWrite = true;
    if (!pathAllowed(target, roots, cwd)) disallowed = true;
  };

  // `open(path, 'w')` / `io.open(path, mode='a')`: only the write mode counts.
  // A preceding read open of the same case note is not a second mutation.
  for (const match of code.matchAll(/\b(?:io\.)?open\s*\(([^)]*)\)/g)) {
    const args = match[1].split(",").map((arg) => arg.trim());
    const rawMode = args[1] ?? "";
    const mode = rawMode.includes("=") ? rawMode.split("=").pop() ?? "" : rawMode;
    if (!/[wax+]/.test(mode.replace(/^['"]|['"]$/g, ""))) continue;
    checkTarget(resolveTarget(args[0] ?? ""));
  }

  // pathlib writes and renames.
  for (const match of code.matchAll(
    /\bPath\s*\(([^)]*)\)\s*\.\s*(?:write_text|write_bytes|write|replace|rename|touch|unlink|mkdir|rmdir|chmod|symlink_to)\s*\(/g,
  )) {
    checkTarget(resolveTarget(match[1]));
  }

  // Creating the report directory is part of the same write. Resolve the
  // common `os.makedirs(os.path.dirname(p))` shape through the assignment map.
  for (const match of code.matchAll(
    /\bos\.(?:makedirs|mkdir)\s*\(\s*(?:os\.path\.)?dirname\s*\(\s*([^)]*)\s*\)/g,
  )) {
    checkTarget(resolveTarget(match[1]));
  }
  for (const match of code.matchAll(/\bos\.(?:makedirs|mkdir)\s*\(\s*(['"][^'"]+['"]|[A-Za-z_]\w*)\s*[,)]/g)) {
    checkTarget(resolveTarget(match[1]));
  }

  return !sawWrite || !disallowed;
}

/**
 * Whether an inline snippet can change the machine. Read-only snippets are the
 * point of a triage session — a timestamp conversion must not be refused —
 * so only the mutating shapes are refused.
 */
function unsafeInlineCode(
  language: InlineCode["language"],
  code: string,
  allowedWritePaths: readonly string[] = [],
  cwd?: string,
): boolean {
  // Node and Perl have no tractable read-only subset: their standard library
  // reaches the filesystem and the network from any program, so inline code
  // in those languages is refused outright.
  if (language === "shell" || language === "node" || language === "perl") return true;

  // A `-c` payload often carries literal `\n` separators instead of real
  // newlines. Python would reject it, but the screen should still see the
  // intended statements rather than one corrupted line.
  const source = language === "python" ? code.replace(/\\r\\n|\\n/g, "\n") : code;

  // A case note is a read-modify-write: opening it for reading first is not a
  // second mutation. Every actual write target must sit in the report or
  // scratch roots.
  const writeAllowed = inlineWriteAllowed(source, allowedWritePaths, cwd);

  // Python. `import os` itself is harmless; the call-level screen below still
  // refuses os.system/remove/rename and the other mutation shapes.
  if (/\bimport\s+(subprocess|shutil|socket|ssl|urllib|urllib2|urllib3|requests|httpx|ctypes|importlib|multiprocessing|signal|pty|fcntl|termios)\b/.test(source)) {
    return true;
  }
  if (/\bfrom\s+(os|subprocess|shutil|socket|ssl|urllib|urllib2|urllib3|requests|httpx|ctypes|importlib|multiprocessing|signal|pty)\b/.test(source)) {
    return true;
  }
  // The interpreter object model reaches the builtins and so the os module:
  // `().__class__.__bases__[0].__subclasses__()` is a standard sandbox escape.
  if (/__class__|__bases__|__subclasses__|__globals__|__builtins__/.test(source)) {
    return true;
  }
  if (/\bgetattr\s*\([^)]*__/.test(source)) return true;
  // Writes into the report/scratch roots are the intended triage output. The
  // exemption never covers a write outside those roots, nor any call that
  // reaches a shell, the network, another file, or a rename.
  const writeOnly = new Set([
    String.raw`\bopen\s*\([^)]*['"][wax+]`,
    String.raw`\bopen\s*\([^)]*mode\s*=\s*['"][wax+]`,
    String.raw`\.(write|write_text|write_bytes|unlink|mkdir|rmdir|touch|rename|chmod|symlink_to)\s*\(`,
    String.raw`\bos\.(mkdir|makedirs)\b`,
  ]);
  const maskedCode = source.replace(/\bsys\.(stdout|stderr)\.write\s*\(/g, "sys_std_write(");
  for (const call of INLINE_FORBIDDEN_CALLS) {
    if (writeAllowed && writeOnly.has(call.source)) continue;
    if (call.test(maskedCode)) return true;
  }
  return false;
}

/** An awk program can run a command or write a file, so it is not pure data. */
function unsafeAwkProgram(code: string): boolean {
  if (/\bsystem\s*\(/.test(code)) return true;
  if (/>>?\s*"/.test(code)) return true;
  return false;
}

/**
 * Whether every path a path-writing command touches sits inside the configured
 * write allowlist or the OS scratch space.
 */
function pathsAreWritable(
  cmd: string,
  args: string[],
  roots: readonly string[],
  cwd?: string,
): boolean {
  if (roots.length === 0) return false;
  const targets = args.filter((arg) => !arg.startsWith("-") && !isRedirection(arg));
  if (targets.length === 0) return false;
  return targets.every((target) => pathAllowed(target, roots, cwd));
}

/** `sed -i` edits its file operands in place. */
function isSedInPlace(args: readonly string[]): boolean {
  return args.some((arg) => /^-[A-Za-z]*i/.test(arg) || arg === "--in-place" || arg.startsWith("--in-place="));
}

/**
 * The file operands of an in-place sed, excluding flags and the script.
 * Handles `-i.bak`, BSD's separate empty suffix (`-i ''`), and `-e`/`-f`.
 */
function sedInPlaceTargets(args: readonly string[]): string[] {
  const files: string[] = [];
  let scriptSeen = false;
  for (let j = 0; j < args.length; j++) {
    const arg = args[j];
    if (arg === "--") {
      files.push(...args.slice(j + 1));
      break;
    }
    if (arg === "-e" || arg === "--expression" || arg === "-f" || arg === "--file") {
      scriptSeen = true;
      j++;
      continue;
    }
    if (arg.startsWith("--expression=") || arg.startsWith("--file=")) {
      scriptSeen = true;
      continue;
    }
    if (arg === "--in-place") {
      if (args[j + 1] === "") j++;
      continue;
    }
    if (arg.startsWith("--in-place=")) continue;
    if (/^-[A-Za-z]*i/.test(arg)) {
      if (arg === "-i" && args[j + 1] === "") j++;
      continue;
    }
    if (arg.startsWith("-")) continue;
    if (!scriptSeen) {
      scriptSeen = true;
      continue;
    }
    files.push(arg);
  }
  return files;
}

/** The sed programs to screen, or undefined when a `-f` script is opaque. */
function sedProgramsOf(args: readonly string[]): string[] | undefined {
  const programs: string[] = [];
  let inlineProgram = false;
  for (let j = 0; j < args.length; j++) {
    const arg = args[j];
    if (arg === "--") break;
    if (arg === "-e" || arg === "--expression") {
      programs.push(args[j + 1] ?? "");
      inlineProgram = true;
      j++;
      continue;
    }
    if (arg.startsWith("--expression=")) {
      programs.push(arg.slice("--expression=".length));
      inlineProgram = true;
      continue;
    }
    if (arg === "-i" && args[j + 1] === "") {
      // BSD sed takes the backup suffix as a separate empty argument.
      j++;
      continue;
    }
    // A script file cannot be inspected without reading it, so refuse it.
    if (arg === "-f" || arg === "--file" || arg.startsWith("--file=")) return undefined;
    if (arg.startsWith("-")) continue;
    if (!inlineProgram) {
      programs.push(arg);
      inlineProgram = true;
    }
  }
  return programs;
}

/** sed's `w`/`W` commands write files and `e` runs a shell command. */
function unsafeSedProgram(program: string): boolean {
  const unescaped = program.replace(/\\./g, "");
  if (/(?:^|[;{}\n])\s*(?:\d+|\$)?(?:,\s*(?:\d+|\$))?\s*[wWe](?:\s|$)/.test(unescaped)) return true;
  return /\/[wWe](?:\s|$)/.test(unescaped);
}

/**
 * A command that is not on the forbidden list can still mutate: `sed -i`,
 * `git reset`, `npm install`, `find -delete`. Returns the offending token.
 */
function diagnosticMutation(
  tokens: string[],
  strings: string[],
  allowedCommands: readonly string[] = [],
  allowedWritePaths: readonly string[] = [],
  cwd?: string,
  baseCwd?: string,
  heredocBodies: readonly string[] = [],
  trustedScripts?: ReadonlyMap<string, string>,
): string | undefined {
  if (tokens.length === 0) return undefined;
  // `resolved` restores quoted text; `masked` keeps it hidden. A destructive
  // word is only a command when it stands unquoted, so the scan uses `masked`.
  const resolved = tokens.map((token) => unmask(token, strings));

  // Resolve the real command behind assignments and wrappers.
  let i = 0;
  const skipAssignments = () => {
    while (i < resolved.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(resolved[i])) i++;
  };
  skipAssignments();
  while (i < resolved.length) {
    const head = binaryName(resolved[i]);
    if (!WRAPPERS.has(head)) break;
    i++;
    skipAssignments();
    while (i < resolved.length && resolved[i].startsWith("-")) i++;
  }
  while (i < resolved.length && resolved[i].startsWith("-")) i++;
  const cmd = binaryName(resolved[i] ?? "");
  if (!cmd) return undefined;

  const args = resolved.slice(i + 1);
  const isAllowed = allowedCommands.includes(cmd);
  const roots = writeRoots(allowedWritePaths);

  // A destructive binary is blocked wherever it appears, not just first:
  // `env rm`, `FOO=1 rm`, and `xargs rm` all reach the same binary. Quoted
  // text stays masked, so a search pattern is never mistaken for a command.
  for (const token of tokens) {
    const bare = binaryName(token);
    if (DIAGNOSTIC_DESTRUCTIVE.has(bare)) return bare;
  }

  // Inline code runs anything, so it gets its own check instead of a blanket
  // refusal: read-only snippets are the common case in a triage session. The
  // screen applies even for an allowlisted binary, since an allowlist entry
  // names a command, not every program that command can run.
  const inline = inlineCodeOf(cmd, args, heredocBodies);
  if (inline) {
    if (inline.language === "shell") return cmd;
    if (unsafeInlineCode(inline.language, inline.code, allowedWritePaths, cwd)) return cmd;
    return undefined;
  }

  // A search command treats its arguments as data: `grep rm app.log` looks for
  // the word "rm" rather than running it, so its arguments are not commands.
  // An explicit allowlist entry restores the strict reading of that command.
  if (DIAGNOSTIC_DATA_COMMANDS.has(cmd)) {
    if (cmd === "awk" || cmd === "gawk") {
      const program = args.find((arg) => !arg.startsWith("-"));
      if (program && unsafeAwkProgram(program)) return cmd;
    }
    if (cmd === "sed") {
      const programs = sedProgramsOf(args);
      if (!programs || programs.some(unsafeSedProgram)) return "sed";
      if (isSedInPlace(args)) {
        const files = sedInPlaceTargets(args);
        if (files.length === 0 || !files.every((file) => pathAllowed(file, roots, cwd))) return "sed";
      }
    }
    if (!isAllowed && DIAGNOSTIC_FORBIDDEN.has(cmd)) return cmd;
    return undefined;
  }

  // `python3 -m <module>` runs a module. Only the read-only ones are allowed.
  const module = pythonModuleOf(cmd, args);
  if (module !== undefined) {
    if (!SAFE_PYTHON_MODULES.has(module)) return cmd;
    return undefined;
  }

  // Interpreters are the only commands whose first positional argument is a
  // program to run. Applying this to `cd`, `ls` or `find` makes every `/tmp`
  // path look like an executable script.
  if (DIAGNOSTIC_INTERPRETERS.has(cmd)) {
    const script = scriptPathOf(cmd, args);
    if (!script) return cmd;
    // A script in a world-writable temp directory is attacker-controlled: the
    // agent can write it with a redirect and then run it. The one exception is
    // a script written by this same command: its heredoc body is right here,
    // so it goes through the same inline screen as `python3 -c`.
    if (isUntrustedScriptPath(script, cwd, baseCwd)) {
      const body = trustedScripts?.get(scriptKey(script, cwd));
      const language = interpreterLanguage(cmd);
      if (!body || !language || unsafeInlineCode(language, body, allowedWritePaths, cwd)) return cmd;
    }
  }

  if (cmd === "sed" && args.some((arg) => /^-[A-Za-z]*i/.test(arg))) return "sed";
  if (cmd === "find") {
    if (args.includes("-delete")) return "find";
    for (let j = 0; j < args.length; j++) {
      if (!["-exec", "-execdir", "-ok", "-okdir"].includes(args[j])) continue;
      const target = args.slice(j + 1).find((arg) => !arg.startsWith("-") && arg !== "{}" && !/^[;+]$/.test(arg));
      const targetName = binaryName(target ?? "");
      if (!READONLY_FIND_EXEC.has(targetName)) return "find";
      if (targetName === "sed" && args.slice(j + 1).some((arg) => /^-[A-Za-z]*i/.test(arg) || unsafeSedProgram(arg))) {
        return "find";
      }
      if ((targetName === "awk" || targetName === "gawk") && unsafeAwkProgram(args[j + 2] ?? "")) return "find";
    }
  }

  if (cmd === "git") {
    const flagsWithArg = new Set(["-c", "-C", "--git-dir", "--work-tree", "--namespace", "--exec-path"]);
    let sub: string | undefined;
    let subIdx = -1;
    for (let j = 0; j < args.length; j++) {
      const a = args[j];
      if (flagsWithArg.has(a)) {
        j++;
        continue;
      }
      if (a.startsWith("-")) {
        continue;
      }
      sub = a.toLowerCase();
      subIdx = j;
      break;
    }
    if (!sub || !GIT_READONLY.has(sub)) return "git";
    const subArgs = subIdx >= 0 ? args.slice(subIdx + 1) : [];
    if (sub === "config") {
      const readFlag = subArgs.includes("--get") || subArgs.includes("--list") || subArgs.includes("-l");
      const writeFlag = subArgs.some((arg) =>
        ["--add", "--unset", "--unset-all", "--replace-all", "--rename-section", "--remove-section"].includes(arg),
      );
      // A redirection is shell syntax, not a config value. Without this,
      // `git config core.sparseCheckout 2>/dev/null` looks like a write.
      const positional = subArgs.filter((arg) => !arg.startsWith("-") && !isRedirection(arg));
      // `git config core.sparseCheckout` reads one key. Two positionals mean
      // a write (`git config user.name x`) and stay refused.
      if (writeFlag || (!readFlag && positional.length !== 1)) return "git";
    }
    if (sub === "stash" && subArgs.some((arg) => ["push", "pop", "apply", "drop", "clear", "save"].includes(arg))) {
      return "git";
    }
    if (sub === "branch" && subArgs.some((arg) => arg === "-d" || arg === "-D" || arg === "-m" || arg === "-M")) {
      return "git";
    }
    if (sub === "tag" && subArgs.some((arg) => arg === "-d")) return "git";
    if (sub === "remote" && subArgs.some((arg) => ["add", "remove", "rm", "set-url", "rename"].includes(arg))) {
      return "git";
    }
    return undefined;
  }

  if (cmd === "npm" || cmd === "pnpm" || cmd === "yarn") {
    const sub = args.find((arg) => arg && !arg.startsWith("-"))?.toLowerCase();
    if (!sub || !PACKAGE_READONLY.has(sub)) return cmd;
    return undefined;
  }

  if (cmd === "docker") {
    const flagsWithArg = new Set(["-H", "--host", "-c", "--context", "--config", "-l", "--log-level"]);
    let sub: string | undefined;
    for (let j = 0; j < args.length; j++) {
      const a = args[j];
      if (flagsWithArg.has(a)) {
        j++;
        continue;
      }
      if (a.startsWith("-")) continue;
      sub = a.toLowerCase();
      break;
    }
    if (sub === "ps" || sub === "images" || sub === "logs" || sub === "inspect") return undefined;
    return "docker";
  }

  if (cmd === "unzip") {
    // Listing, testing and streaming to stdout never touch the filesystem.
    if (args.some((arg) => /^-[A-Za-z]*[ltp]/.test(arg))) return undefined;
    const dIndex = args.indexOf("-d");
    const dest = dIndex >= 0 ? args[dIndex + 1] : ".";
    if (dest && pathAllowed(dest, roots, cwd)) return undefined;
    return "unzip";
  }

  if (cmd === "kubectl") {
    const flagsWithArg = new Set(["-n", "--namespace", "-l", "--selector", "--context", "--kubeconfig", "-s", "--server", "--cluster", "--user"]);
    let sub: string | undefined;
    for (let j = 0; j < args.length; j++) {
      const a = args[j];
      if (flagsWithArg.has(a)) {
        j++;
        continue;
      }
      if (a.startsWith("-")) continue;
      sub = a.toLowerCase();
      break;
    }
    if (sub === "get" || sub === "describe" || sub === "logs" || sub === "top") return undefined;
    return "kubectl";
  }

  // Writing is allowed inside the report/scratch roots, so `mkdir -p` into
  // the report directory or the OS temp dir is a normal triage step.
  if (PATH_WRITING_COMMANDS.has(cmd)) {
    return pathsAreWritable(cmd, args, roots, cwd) ? undefined : cmd;
  }

  if (DIAGNOSTIC_FORBIDDEN.has(cmd)) return cmd;

  // An allowlisted command runs as named. The destructive-binary scan and the
  // forbidden list above still win, so this only widens the safe tail.
  if (isAllowed) return undefined;
  return undefined;
}

/**
 * Validate whether a bash command in triage mode is safe for read-only system diagnostics.
 * Allows safe diagnostic commands (git status/log/diff, grep, rg, find, cat, head, tail, jq, ps, top, df, uptime, netstat, curl, etc.)
 * Blocks destructive or mutating commands (rm, rmdir, mv, chmod, chown, kill, reboot, sed -i, git push/commit, etc.)
 * Blocks unauthorized output redirection to non-temporary files.
 *
 * `allowedCommands` names binaries the operator has explicitly let through, the
 * same way the strict checker does, so a blocked probe has a way out that does
 * not cost the whole session its other read-only commands.
 */
export function validateDiagnosticBashCommand(
  rawCmd: string,
  allowedWritePaths: readonly string[] = [],
  cwd?: string,
  allowedCommands: readonly string[] = [],
  guidance = "如需执行，请先切换至处置模式 (/mode fix) 或开启写入权限",
): BashValidationResult {
  const clean = rawCmd.replace(/\\\r?\n/g, " ").trim();
  if (!clean) return { safe: false, reason: "命令为空" };

  // 1. Mask quotes so a payload such as `grep 'rm -rf'` is not the command.
  //    Heredoc bodies go first, so `>` inside a case note is not a redirect.
  const stripped = stripHeredocs(clean);
  const { masked, strings } = maskQuotedStrings(stripped.command);
  const heredocs = stripped.bodies;

  // 2. Check unauthorized file redirections. The OS scratch dir and the
  //    report allowlist are writable; everything else is not.
  const roots = writeRoots(allowedWritePaths);
  const pendingWrites = new Map<string, string>();
  for (const write of stripped.writes) pendingWrites.set(write.path, heredocs[write.body] ?? "");

  // A script written by this same command may run it immediately. Keep the
  // heredoc body so the interpreter check can screen it instead of trusting
  // every /tmp path blindly. Trust follows the statement order and the
  // directory in effect there.
  const trustedScripts = new Map<string, string>();
  let effectiveCwd = cwd;

  // 3. Every stage of every statement is checked. A pipe into `tee` or a
  //    chained `mv` used to pass because only the first word was considered.
  const statements = masked
    .split(/[;\n]|&&|\|\|/)
    .map((statement) => statement.trim())
    .filter(Boolean);
  for (const statement of statements) {
    for (const m of statement.matchAll(/(?:>>|>)\s*([^\s;&|]+)/g)) {
      const dest = m[1]?.trim();
      if (!dest) continue;
      if (dest.startsWith("&")) continue; // e.g. 2>&1
      const resolvedDest = unmask(dest, strings);
      if (resolvedDest !== "/dev/null" && !pathAllowed(resolvedDest, roots, effectiveCwd)) {
        return {
          safe: false,
          command: commandToken(resolvedDest) || resolvedDest.slice(0, 40),
          reason: `排查模式安全拦截：默认禁止重定向写入非临时文件 (${resolvedDest})。如需写入，请开启处置模式 (/mode fix)`,
        };
      }
      const key = scriptKey(resolvedDest, effectiveCwd);
      const body = pendingWrites.get(resolvedDest);
      if (body !== undefined) {
        trustedScripts.set(key, body);
        pendingWrites.delete(resolvedDest);
      } else {
        // A later `echo ... > x.py` replaces the screened heredoc body.
        trustedScripts.delete(key);
      }
    }

    // `cd <dir>` changes the directory for every later statement, so relative
    // paths and same-command scripts are judged against the real location.
    const cd = /^(?:(?:builtin|command|exec)\s+)?(?:cd|pushd)(?:\s+-[PL]+)?(?:\s+--)?\s+(__STR_\d+__|\S+)$/.exec(statement);
    if (cd) {
      const target = unmask(cd[1], strings);
      effectiveCwd = isAbsolute(target) ? target : resolve(effectiveCwd ?? process.cwd(), target);
      continue;
    }
    // A directory change we cannot resolve would leave later relative paths
    // judged against the wrong directory, so refuse it rather than guess.
    if (/^(?:(?:builtin|command|exec)\s+)?(?:cd|pushd|popd)(?:\s|$)/.test(statement)) {
      return { safe: false, command: "cd", reason: `${TRIAGE_MUTATION}。${guidance}` };
    }

    for (const stage of statement.split("|")) {
      const tokens = stage.trim().split(/\s+/).filter(Boolean);
      const offending = diagnosticMutation(tokens, strings, allowedCommands, allowedWritePaths, effectiveCwd, cwd, heredocs, trustedScripts);
      if (offending) {
        return { safe: false, command: offending, reason: `${TRIAGE_MUTATION}。${guidance}` };
      }
    }
  }

  return { safe: true };
}
