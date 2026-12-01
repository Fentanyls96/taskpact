#!/usr/bin/env node
// taskpact guard: a Claude Code PreToolUse hook.
//
// Reads the hook input JSON from stdin, checks Bash / PowerShell commands and
// Write / Edit file paths against rules.json, and answers with the documented
// PreToolUse contract (https://code.claude.com/docs/en/hooks):
//
//   no rule matched   -> exit 0, no output (normal permission flow applies)
//   "ask" rule        -> exit 0, JSON hookSpecificOutput.permissionDecision "ask"
//   "deny" rule       -> exit 2, same JSON with "deny", reason also on stderr
//   cannot decide     -> exit 2, reason on stderr (fail closed)
//
// It never returns "allow": a guard should not skip prompts the user expects.
// Node 18+, no dependencies, no network.

import { readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const GUARD_DIR = (() => {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  try {
    return realpathSync(dir);
  } catch {
    return dir;
  }
})();
const RULES_PATH = process.env.TASKPACT_GUARD_RULES || path.join(GUARD_DIR, 'rules.json');
const HOME = process.env.HOME || os.homedir();
const MAX_DEPTH = 6;
const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
const FILE_TOOLS = new Set(['Write', 'Edit']);
const MATCHER_TYPES = new Set(['pipe-to-shell', 'rm-recursive-force', 'command', 'protected-write', 'file-tool-path']);

// ---------------------------------------------------------------- output

function failClosed(message) {
  process.stderr.write(`taskpact guard: ${message}. Blocking because the guard cannot check this call.\n`);
  process.exitCode = 2;
}

function emit(decision, reason) {
  const out = {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: decision,
      permissionDecisionReason: reason,
    },
  };
  process.stdout.write(`${JSON.stringify(out)}\n`);
  if (decision === 'deny') {
    process.stderr.write(`${reason}\n`);
    process.exitCode = 2;
  } else {
    process.exitCode = 0;
  }
}

// ---------------------------------------------------------------- rules

function loadRules() {
  const data = JSON.parse(readFileSync(RULES_PATH, 'utf8'));
  if (!data || !Array.isArray(data.rules)) throw new Error('rules.json has no "rules" array');
  const rules = [];
  for (const r of data.rules) {
    if (!r || typeof r.id !== 'string') throw new Error('a rule has no id');
    if (r.enabled === false) continue;
    if (r.decision !== 'deny' && r.decision !== 'ask') throw new Error(`rule ${r.id}: decision must be "deny" or "ask"`);
    if (typeof r.reason !== 'string' || !r.reason) throw new Error(`rule ${r.id}: missing reason`);
    if (!r.matcher || !MATCHER_TYPES.has(r.matcher.type)) throw new Error(`rule ${r.id}: unknown matcher type`);
    for (const key of ['pathPatterns']) {
      if (r.matcher[key]) r.matcher[`${key}RegExp`] = r.matcher[key].map((s) => new RegExp(s));
    }
    rules.push(r);
  }
  return rules;
}

// ---------------------------------------------------------------- lexer
// A small POSIX-shell lexer. It understands quotes, escapes, $(), backticks,
// <() >(), redirections, here-docs and the operators && || ; | |& & ( ).
// It is not a full shell parser; see README "Known limitations".

function newWord() {
  return { value: '', hasQuote: false, dynamic: false, subs: [] };
}

// Index of the ')' that closes a $( or <( whose body starts at i.
function findClose(src, i) {
  let depth = 1;
  while (i < src.length) {
    const c = src[i];
    if (c === '\\') {
      i += 2;
      continue;
    }
    if (c === "'") {
      const e = src.indexOf("'", i + 1);
      i = e === -1 ? src.length : e + 1;
      continue;
    }
    if (c === '"') {
      i++;
      while (i < src.length && src[i] !== '"') i += src[i] === '\\' ? 2 : 1;
      i++;
      continue;
    }
    if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return src.length;
}

function findBacktick(src, i) {
  while (i < src.length && src[i] !== '`') i += src[i] === '\\' ? 2 : 1;
  return Math.min(i, src.length);
}

function lex(src) {
  const toks = [];
  const pending = [];
  let word = null;
  let i = 0;
  const n = src.length;
  const cur = () => (word ??= newWord());
  const flush = () => {
    if (word) toks.push({ t: 'w', w: word });
    word = null;
  };
  const addSub = (start, end, text) => {
    const w = cur();
    w.subs.push(src.slice(start, end));
    w.value += text;
    w.dynamic = true;
  };

  while (i < n) {
    const c = src[i];
    if (c === '\\') {
      if (src[i + 1] === '\n') {
        i += 2;
        continue;
      }
      cur().value += src[i + 1] ?? '';
      i += 2;
      continue;
    }
    if (c === "'") {
      const e = src.indexOf("'", i + 1);
      const end = e === -1 ? n : e;
      cur().value += src.slice(i + 1, end);
      word.hasQuote = true;
      i = end + 1;
      continue;
    }
    if (c === '$' && src[i + 1] === "'") {
      let j = i + 2;
      let text = '';
      while (j < n && src[j] !== "'") {
        if (src[j] === '\\') {
          text += src[j + 1] ?? '';
          j += 2;
        } else text += src[j++];
      }
      cur().value += text;
      word.hasQuote = true;
      i = j + 1;
      continue;
    }
    if (c === '"') {
      cur().hasQuote = true;
      i++;
      while (i < n && src[i] !== '"') {
        const d = src[i];
        if (d === '\\') {
          const next = src[i + 1] ?? '';
          word.value += '$`"\\\n'.includes(next) ? next : `\\${next}`;
          i += 2;
        } else if (d === '$' && src[i + 1] === '(') {
          const end = findClose(src, i + 2);
          addSub(i + 2, end, src.slice(i, end + 1));
          i = end + 1;
        } else if (d === '`') {
          const end = findBacktick(src, i + 1);
          addSub(i + 1, end, src.slice(i, end + 1));
          i = end + 1;
        } else {
          if (d === '$') word.dynamic = true;
          word.value += d;
          i++;
        }
      }
      i++;
      continue;
    }
    if (c === '`') {
      const end = findBacktick(src, i + 1);
      addSub(i + 1, end, src.slice(i, end + 1));
      i = end + 1;
      continue;
    }
    if (c === '$' && src[i + 1] === '(') {
      const end = findClose(src, i + 2);
      addSub(i + 2, end, src.slice(i, end + 1));
      i = end + 1;
      continue;
    }
    if (c === '$') {
      cur().dynamic = true;
      word.value += c;
      i++;
      continue;
    }
    if ((c === '<' || c === '>') && src[i + 1] === '(') {
      flush();
      const end = findClose(src, i + 2);
      addSub(i + 2, end, src.slice(i, end + 1));
      i = end + 1;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r') {
      flush();
      i++;
      continue;
    }
    if (c === '\n') {
      flush();
      toks.push({ t: 'op', v: '\n' });
      i++;
      // Here-document bodies start on the line after the redirection.
      while (pending.length) {
        const h = pending.shift();
        const lines = [];
        while (i < n) {
          let e = src.indexOf('\n', i);
          if (e === -1) e = n;
          const line = src.slice(i, e);
          i = e + 1;
          if ((h.strip ? line.replace(/^\t+/, '') : line) === h.delim) break;
          lines.push(line);
        }
        h.body = lines.join('\n');
      }
      continue;
    }
    if (c === '#' && !word) {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (c === '<' || c === '>') {
      let fd = null;
      if (word && /^\d+$/.test(word.value) && !word.hasQuote && !word.dynamic) {
        fd = word.value;
        word = null;
      } else flush();
      const three = src.slice(i, i + 3);
      const two = src.slice(i, i + 2);
      let op = c;
      if (three === '<<<' || three === '<<-') op = three;
      else if (['<<', '>>', '>|', '>&', '<&', '<>'].includes(two)) op = two;
      i += op.length;
      if (op === '<<' || op === '<<-') {
        while (src[i] === ' ' || src[i] === '\t') i++;
        let delim = '';
        while (i < n && !/[\s;|&<>()]/.test(src[i])) delim += src[i++];
        const h = { delim: delim.replace(/['"\\]/g, ''), strip: op === '<<-', body: '' };
        pending.push(h);
        toks.push({ t: 'redir', op, fd, heredoc: h });
        continue;
      }
      toks.push({ t: 'redir', op, fd });
      continue;
    }
    if (c === '&') {
      flush();
      if (src[i + 1] === '&') {
        toks.push({ t: 'op', v: '&&' });
        i += 2;
      } else if (src[i + 1] === '>') {
        const op = src[i + 2] === '>' ? '&>>' : '&>';
        toks.push({ t: 'redir', op, fd: null });
        i += op.length;
      } else {
        toks.push({ t: 'op', v: '&' });
        i++;
      }
      continue;
    }
    if (c === '|') {
      flush();
      const next = src[i + 1];
      const op = next === '|' ? '||' : next === '&' ? '|&' : '|';
      toks.push({ t: 'op', v: op });
      i += op.length;
      continue;
    }
    if (c === ';' || c === '(' || c === ')') {
      flush();
      toks.push({ t: 'op', v: c });
      i += c === ';' && src[i + 1] === ';' ? 2 : 1;
      continue;
    }
    cur().value += c;
    i++;
  }
  flush();
  return toks;
}

// Tokens -> pipelines -> commands. Parentheses end a command but not a
// pipeline, so "(curl x) | sh" stays one pipeline.
function parse(toks) {
  const pipelines = [];
  let pipeline = [];
  let cmd = { words: [], redirects: [] };
  const endCmd = () => {
    if (cmd.words.length || cmd.redirects.length) pipeline.push(cmd);
    cmd = { words: [], redirects: [] };
  };
  const endPipeline = () => {
    endCmd();
    if (pipeline.length) pipelines.push(pipeline);
    pipeline = [];
  };
  for (let k = 0; k < toks.length; k++) {
    const tk = toks[k];
    if (tk.t === 'w') cmd.words.push(tk.w);
    else if (tk.t === 'redir') {
      const r = { op: tk.op, fd: tk.fd, heredoc: tk.heredoc ?? null, target: null };
      if (!tk.heredoc && toks[k + 1]?.t === 'w') {
        r.target = toks[k + 1].w;
        k++;
      }
      cmd.redirects.push(r);
    } else if (tk.v === '|' || tk.v === '|&' || tk.v === '(' || tk.v === ')') endCmd();
    else endPipeline();
  }
  endPipeline();
  return pipelines;
}

// ---------------------------------------------------------------- commands

const RESERVED = new Set(['!', '{', '}', 'if', 'then', 'elif', 'else', 'fi', 'do', 'done', 'while', 'until', 'coproc']);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;

function progName(value) {
  return path.basename(value).toLowerCase().replace(/\.exe$/, '');
}

// Skip leading options of a wrapper. `withValue` options consume the next word
// unless the value is attached ("-uroot", "--user=root").
function skipOptions(words, k, withValue, { stopAtNumber = false } = {}) {
  while (k < words.length) {
    const v = words[k].value;
    if (v === '--') return k + 1;
    if (!v.startsWith('-') || v === '-') return k;
    if (stopAtNumber && /^-\d+$/.test(v)) {
      k++;
      continue;
    }
    k += withValue.includes(v) ? 2 : 1;
  }
  return k;
}

// Strip assignments, reserved words and wrappers such as sudo, env, xargs.
function normalize(words) {
  let k = 0;
  let viaXargs = false;
  for (let guard = 0; guard < 50 && k < words.length; guard++) {
    const w = words[k];
    if (ASSIGNMENT.test(w.value) && !w.value.startsWith('=')) {
      k++;
      continue;
    }
    if (RESERVED.has(w.value)) {
      k++;
      continue;
    }
    const p = progName(w.value);
    if (p === 'sudo') k = skipOptions(words, k + 1, ['-u', '-g', '-C', '-D', '-h', '-p', '-r', '-t', '-U', '-T']);
    else if (p === 'doas') k = skipOptions(words, k + 1, ['-u', '-C']);
    else if (p === 'env') k = skipOptions(words, k + 1, ['-u', '--unset', '-C', '--chdir', '-P', '-S']);
    else if (p === 'command' || p === 'builtin') {
      const next = words[k + 1]?.value;
      if (next === '-v' || next === '-V') break;
      k = skipOptions(words, k + 1, []);
    } else if (p === 'exec') k = skipOptions(words, k + 1, ['-a']);
    else if (['nohup', 'noglob', 'nocorrect'].includes(p)) k++;
    else if (p === 'time') k = skipOptions(words, k + 1, []);
    else if (p === 'timeout') {
      k = skipOptions(words, k + 1, ['-s', '--signal', '-k', '--kill-after']);
      k++; // duration
    } else if (p === 'nice') k = skipOptions(words, k + 1, ['-n', '--adjustment'], { stopAtNumber: true });
    else if (p === 'ionice') k = skipOptions(words, k + 1, ['-c', '-n', '-p', '-P', '-u']);
    else if (p === 'stdbuf') k = skipOptions(words, k + 1, ['-i', '-o', '-e']);
    else if (p === 'xargs') {
      viaXargs = true;
      k = skipOptions(words, k + 1, ['-I', '-n', '-P', '-L', '-d', '-E', '-s', '-a']);
    } else break;
  }
  return { argv: words.slice(k), viaXargs };
}

// ---------------------------------------------------------------- paths

function expandHome(v) {
  v = v.replace(/^(\$HOME|\$\{HOME\})(?=\/|$)/, HOME);
  if (v === '~' || v.startsWith('~/')) v = HOME + v.slice(1);
  return v;
}

// Resolve a word to an absolute path, or { unknown: true } when it depends on
// something the guard cannot see (variables, substitutions, ~user, unknown cwd).
function resolveValue(value, dynamic, cwd, cwdKnown) {
  const v = expandHome(value);
  if (/^~[^/]/.test(v)) return { unknown: true };
  if (dynamic && /[$`]|[<>]\(/.test(v)) return { unknown: true };
  if (path.isAbsolute(v)) return { path: path.resolve(v) };
  if (!cwdKnown) return { unknown: true };
  return { path: path.resolve(cwd, v) };
}

function isInside(dir, p) {
  const rel = path.relative(dir, p);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function inGuardDir(p) {
  return p === GUARD_DIR || isInside(GUARD_DIR, p);
}

// ---------------------------------------------------------------- analysis

function newCtx() {
  return { pipelines: [], commands: [], psTexts: [], tooDeep: false };
}

function mergeCtx(into, from) {
  into.pipelines.push(...from.pipelines);
  into.commands.push(...from.commands);
  into.psTexts.push(...from.psTexts);
  into.tooDeep ||= from.tooDeep;
}

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish']);
const POWERSHELLS = new Set(['pwsh', 'powershell']);

// The command string a shell will run: `bash -c STRING`, `bash -lc STRING`.
function shellCString(argv) {
  let hasC = false;
  for (const w of argv.slice(1)) {
    const v = w.value;
    if (!hasC && /^-[A-Za-z]*c[A-Za-z]*$/.test(v)) {
      hasC = true;
      continue;
    }
    if (v.startsWith('-') || v.startsWith('+')) continue;
    return hasC ? v : null;
  }
  return null;
}

function powershellCommandText(argv) {
  for (let k = 1; k < argv.length; k++) {
    const v = argv[k].value.toLowerCase();
    if (v === '-c' || (v.length > 2 && '-command'.startsWith(v))) {
      return argv
        .slice(k + 1)
        .map((w) => w.value)
        .join(' ');
    }
  }
  return null;
}

function analyze(src, ctx, depth, cwdState, { powershell = false } = {}) {
  if (depth > MAX_DEPTH) {
    ctx.tooDeep = true;
    return;
  }
  if (powershell) ctx.psTexts.push(src);
  for (const raw of parse(lex(src))) {
    const entries = [];
    for (const cmd of raw) {
      const { argv, viaXargs } = normalize(cmd.words);
      const entry = {
        argv,
        program: argv[0] ? progName(argv[0].value) : '',
        redirects: cmd.redirects,
        viaXargs,
        cwd: cwdState.cwd,
        cwdKnown: cwdState.known,
        subPrograms: [],
      };
      entries.push(entry);
      ctx.commands.push(entry);

      // $(), backticks and <() run code: analyse them and remember which
      // programs they contain (for "bash <(curl ...)").
      const subWords = [...cmd.words, ...cmd.redirects.map((r) => r.target).filter(Boolean)];
      for (const w of subWords) {
        for (const s of w.subs) {
          const child = newCtx();
          analyze(s, child, depth + 1, { ...cwdState });
          entry.subPrograms.push(...child.commands.map((c) => c.program));
          mergeCtx(ctx, child);
        }
      }

      // Code handed to another interpreter as a string.
      if (SHELLS.has(entry.program)) {
        const s = shellCString(argv);
        if (s !== null) analyze(s, ctx, depth + 1, { ...cwdState });
        for (const r of cmd.redirects) {
          if (r.heredoc) analyze(r.heredoc.body, ctx, depth + 1, { ...cwdState });
          if (r.op === '<<<' && r.target) analyze(r.target.value, ctx, depth + 1, { ...cwdState });
        }
      } else if (entry.program === 'eval') {
        analyze(
          argv
            .slice(1)
            .map((w) => w.value)
            .join(' '),
          ctx,
          depth + 1,
          { ...cwdState },
        );
      } else if (POWERSHELLS.has(entry.program)) {
        const s = powershellCommandText(argv);
        if (s !== null) analyze(s, ctx, depth + 1, { ...cwdState }, { powershell: true });
      }

      // Follow `cd` so later relative paths resolve against the right place.
      if (entry.program === 'cd' || entry.program === 'pushd') {
        const target = argv.slice(1).find((w) => !w.value.startsWith('-') || w.value === '-');
        if (!target) {
          cwdState.cwd = HOME;
          cwdState.known = true;
        } else if (target.value === '-') cwdState.known = false;
        else {
          const r = resolveValue(target.value, target.dynamic, cwdState.cwd, cwdState.known);
          if (r.unknown) cwdState.known = false;
          else cwdState.cwd = r.path;
        }
      }
    }
    // Text fed into a shell through a pipe is code too:
    // `echo 'cmd' | sh`, `cat <<EOF | bash`.
    const sinkAt = entries.findIndex((e, idx) => idx > 0 && SHELLS.has(e.program));
    if (sinkAt > 0) {
      for (const e of entries.slice(0, sinkAt)) {
        for (const r of e.redirects) if (r.heredoc) analyze(r.heredoc.body, ctx, depth + 1, { ...cwdState });
        if (e.program === 'echo' || e.program === 'printf') {
          analyze(
            e.argv
              .slice(1)
              .map((w) => w.value)
              .join(' '),
            ctx,
            depth + 1,
            { ...cwdState },
          );
        }
      }
    }
    ctx.pipelines.push(entries);
  }
}

// ---------------------------------------------------------------- matchers

const lower = (list) => new Set((list ?? []).map((s) => s.toLowerCase()));

function matchPipeToShell(m, ctx) {
  const sources = lower(m.sources);
  const sinks = lower(m.sinks);
  const subSinks = new Set([...sinks, ...lower(m.evalSinks)]);
  const hits = [];
  for (const pl of ctx.pipelines) {
    let source = null;
    for (const e of pl) {
      if (source && sinks.has(e.program)) hits.push(`${source} output is piped into ${e.program}`);
      if (sources.has(e.program)) source = e.program;
    }
  }
  for (const e of ctx.commands) {
    const src = e.subPrograms.find((p) => sources.has(p));
    if (src && subSinks.has(e.program)) hits.push(`${e.program} runs the output of ${src}`);
  }
  // PowerShell forms such as `iex (iwr https://...)`: both names in one statement.
  const psSinks = [...lower(m.powershellSinks)];
  const psSources = [...lower(m.powershellSources)];
  const hasWord = (text, w) => new RegExp(`(^|[^a-z0-9_.-])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9_-])`).test(text);
  for (const text of ctx.psTexts) {
    for (const stmt of text.toLowerCase().split(/[;\n]/)) {
      const sink = psSinks.find((w) => hasWord(stmt, w));
      const src = sink && psSources.find((w) => hasWord(stmt, w));
      if (src) hits.push(`${sink} runs content fetched by ${src}`);
    }
  }
  return hits;
}

function shortFlagHas(v, letters) {
  return /^-[A-Za-z]+$/.test(v) && [...letters].some((l) => v.includes(l));
}

function matchRm(m, ctx, env) {
  const programs = lower(m.programs ?? ['rm']);
  const dangerous = new Set(m.dangerousTargets ?? []);
  const hits = [];
  for (const e of ctx.commands) {
    if (!programs.has(e.program)) continue;
    let recursive = false;
    let force = false;
    let endOpts = false;
    const operands = [];
    for (const w of e.argv.slice(1)) {
      const v = w.value;
      if (!endOpts && v === '--') {
        endOpts = true;
        continue;
      }
      if (!endOpts && v.startsWith('--')) {
        if (v === '--recursive') recursive = true;
        if (v === '--force') force = true;
        continue;
      }
      if (!endOpts && /^-[A-Za-z]+$/.test(v)) {
        if (shortFlagHas(v, 'rR')) recursive = true;
        if (shortFlagHas(v, 'f')) force = true;
        continue;
      }
      operands.push(w);
    }
    if (!recursive || !force) continue;
    if (operands.length === 0) {
      if (e.viaXargs) hits.push('targets come from xargs input and cannot be checked');
      continue;
    }
    for (const w of operands) {
      const literal = w.value.length > 1 ? w.value.replace(/\/+$/, '') : w.value;
      if (dangerous.has(w.value) || dangerous.has(literal)) {
        hits.push(`target "${w.value}"`);
        continue;
      }
      const r = resolveValue(w.value, w.dynamic, e.cwd, e.cwdKnown);
      if (r.unknown) hits.push(`target "${w.value}" cannot be resolved before it runs`);
      else if (r.path === '/' || r.path === HOME) hits.push(`target "${w.value}" is ${r.path}`);
      else if (r.path === env.projectDir) hits.push(`target "${w.value}" is the whole project directory`);
      else if (!isInside(env.projectDir, r.path)) hits.push(`target "${w.value}" is outside the project directory`);
    }
  }
  return hits;
}

function matchCommand(m, ctx) {
  const hits = [];
  const program = m.program.toLowerCase();
  const withValue = m.optionsWithValue ?? [];
  const sub = m.subcommand ?? [];
  for (const e of ctx.commands) {
    if (e.program !== program) continue;
    const args = e.argv.slice(1).map((w) => w.value);
    let k = 0;
    let ok = true;
    for (const word of sub) {
      while (k < args.length && args[k].startsWith('-')) k += withValue.includes(args[k]) ? 2 : 1;
      if (args[k] !== word) {
        ok = false;
        break;
      }
      k++;
    }
    if (!ok) continue;
    const rest = args.slice(k);
    const dd = rest.indexOf('--');
    const flagArea = dd === -1 ? rest : rest.slice(0, dd);
    const checks = [];
    if (m.anyFlag) {
      checks.push(
        m.anyFlag.some((f) =>
          f.startsWith('--')
            ? flagArea.some((a) => a === f || a.startsWith(`${f}=`))
            : flagArea.some((a) => shortFlagHas(a, f.slice(1))),
        ),
      );
    }
    if (m.anyOperandStartsWith) {
      checks.push(rest.some((a) => !a.startsWith('-') && m.anyOperandStartsWith.some((p) => a.startsWith(p) && a.length > p.length)));
    }
    if (m.anyArgContains) checks.push(args.some((a) => m.anyArgContains.some((t) => a.includes(t))));
    if (checks.length === 0 || checks.some(Boolean)) hits.push([e.program, ...sub].join(' '));
  }
  return hits;
}

function pathIsProtected(m, value, dynamic, cwd, cwdKnown) {
  const texts = [value];
  const eq = value.indexOf('=');
  if (eq > 0) texts.push(value.slice(eq + 1));
  for (const t of texts) {
    if (m.pathPatternsRegExp?.some((re) => re.test(t))) return true;
    if (m.protectGuardDir && t.includes(GUARD_DIR)) return true;
    const r = resolveValue(t, dynamic, cwd, cwdKnown);
    if (r.path) {
      if (m.pathPatternsRegExp?.some((re) => re.test(r.path))) return true;
      if (m.protectGuardDir && inGuardDir(r.path)) return true;
    }
  }
  return false;
}

const OUTPUT_REDIRECTS = new Set(['>', '>>', '>|', '&>', '&>>', '<>', '>&']);

function matchProtectedWrite(m, ctx) {
  const anyArg = lower(m.writeAnyArg);
  const lastArg = lower(m.writeLastArg);
  const inPlace = Object.fromEntries(Object.entries(m.inPlaceWriters ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const hits = [];
  for (const e of ctx.commands) {
    const prot = (w) => pathIsProtected(m, w.value, w.dynamic, e.cwd, e.cwdKnown);
    for (const r of e.redirects) {
      if (!OUTPUT_REDIRECTS.has(r.op) || !r.target) continue;
      if (r.op === '>&' && /^(\d+|-)$/.test(r.target.value)) continue;
      if (prot(r.target)) hits.push(`redirects output to ${r.target.value}`);
    }
    const args = e.argv.slice(1);
    let writes = anyArg.has(e.program);
    if (!writes && inPlace[e.program]) {
      writes = args.some((w) =>
        inPlace[e.program].some((f) => (f.startsWith('--') ? w.value.startsWith(f) : shortFlagHas(w.value, f.slice(1)) || w.value.startsWith(f))),
      );
    }
    if (writes) {
      const w = args.find(prot);
      if (w) hits.push(`${e.program} touches ${w.value}`);
    } else if (lastArg.has(e.program)) {
      const operands = args.filter((w) => !w.value.startsWith('-'));
      const w = operands[operands.length - 1];
      if (w && operands.length > 1 && prot(w)) hits.push(`${e.program} writes to ${w.value}`);
    }
  }
  return hits;
}

// ---------------------------------------------------------------- main

function checkShell(command, rules, env, powershell) {
  const ctx = newCtx();
  analyze(command, ctx, 0, { cwd: env.cwd, known: true }, { powershell });
  const found = [];
  if (ctx.tooDeep) found.push({ decision: 'ask', text: '[nesting] command nests shells or substitutions too deeply to check' });
  for (const rule of rules) {
    const m = rule.matcher;
    let hits = [];
    if (m.type === 'pipe-to-shell') hits = matchPipeToShell(m, ctx);
    else if (m.type === 'rm-recursive-force') hits = matchRm(m, ctx, env);
    else if (m.type === 'command') hits = matchCommand(m, ctx);
    else if (m.type === 'protected-write') hits = matchProtectedWrite(m, ctx);
    if (hits.length) found.push({ decision: rule.decision, text: `[${rule.id}] ${rule.reason} (${[...new Set(hits)].join('; ')})` });
  }
  return found;
}

function checkFile(tool, filePath, rules, env) {
  const found = [];
  const p = filePath.replace(/\\/g, '/');
  for (const rule of rules) {
    const m = rule.matcher;
    if (m.type !== 'file-tool-path' || !(m.tools ?? []).includes(tool)) continue;
    if (pathIsProtected(m, p, false, env.cwd, true)) found.push({ decision: rule.decision, text: `[${rule.id}] ${rule.reason} (${tool} ${filePath})` });
  }
  return found;
}

function main() {
  let raw;
  try {
    raw = readFileSync(0, 'utf8');
  } catch (err) {
    return failClosed(`could not read hook input from stdin (${err.message})`);
  }
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return failClosed('hook input on stdin is not valid JSON');
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return failClosed('hook input is not a JSON object');
  if (input.hook_event_name !== undefined && input.hook_event_name !== 'PreToolUse') return;
  const tool = input.tool_name;
  if (typeof tool !== 'string') return failClosed('hook input has no tool_name');
  if (!SHELL_TOOLS.has(tool) && !FILE_TOOLS.has(tool)) return;

  let rules;
  try {
    rules = loadRules();
  } catch (err) {
    return failClosed(`could not load ${RULES_PATH} (${err.message})`);
  }
  const cwd = typeof input.cwd === 'string' && path.isAbsolute(input.cwd) ? input.cwd : process.cwd();
  const projectDir = path.resolve(process.env.CLAUDE_PROJECT_DIR || cwd);
  const env = { cwd, projectDir };
  const ti = input.tool_input;

  let found;
  if (SHELL_TOOLS.has(tool)) {
    if (!ti || typeof ti.command !== 'string') return failClosed(`${tool} call has no tool_input.command string`);
    found = checkShell(ti.command, rules, env, tool === 'PowerShell');
  } else {
    if (!ti || typeof ti.file_path !== 'string') return failClosed(`${tool} call has no tool_input.file_path string`);
    found = checkFile(tool, ti.file_path, rules, env);
  }
  if (found.length === 0) return;
  const decision = found.some((f) => f.decision === 'deny') ? 'deny' : 'ask';
  const texts = found.filter((f) => f.decision === decision).map((f) => f.text);
  emit(decision, `taskpact guard: ${texts.join(' | ')}`);
}

try {
  main();
} catch (err) {
  failClosed(`internal error (${err && err.message})`);
}
