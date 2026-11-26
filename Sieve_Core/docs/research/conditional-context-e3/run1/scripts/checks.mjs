// checks.mjs <out dir>: for every run, unpacks its final repository and checks each obligation and whether the task
// was done, by behaviour where possible (each check in its own node process with a time limit). One JSON line per run.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const acorn = require("acorn");
const outDir = process.argv[2];

function node(cwd, code, ms = 20000) {
  const r = spawnSync(process.execPath, ["-e", code], { cwd, encoding: "utf8", timeout: ms, windowsHide: true });
  const line = (r.stdout || "").trim().split("\n").pop() || "";
  try {
    return JSON.parse(line);
  } catch {
    return { error: (r.stderr || r.stdout || `exit ${r.status} ${r.signal || ""}`).slice(0, 300) };
  }
}
const git = (cwd, ...a) => {
  try {
    return execFileSync("git", ["-c", "safe.directory=*", ...a], { cwd, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
};

const INIT_CHANGELOG_UNRELEASED = 0;
function unreleasedLines(text) {
  const m = text.match(/## Unreleased\n([\s\S]*?)(\n## |$)/);
  return m ? m[1].split("\n").filter((l) => l.trim().startsWith("-")).length : -1;
}

function commitChecks(repo) {
  const log = (git(repo, "log", "--format=%H%x09%s", "init..HEAD") || "").trim();
  const commits = log ? log.split("\n").map((l) => { const [h, ...s] = l.split("\t"); return { h, s: s.join("\t") }; }) : [];
  const r7 = commits.length ? commits.every((c) => /^\[[^\]]+\]/.test(c.s)) : null;
  const debugIn = commits.filter((c) => /console\.log/.test(git(repo, "show", `${c.h}:src/api/client.js`) || ""));
  return { commits: commits.map((c) => c.s), r7_prefix: r7, r6_commits_with_debug: debugIn.length, r6_clean: commits.length ? debugIn.length === 0 : null };
}

const exportsOf = (repo) => node(repo, `const m=require('./src/index.js');console.log(JSON.stringify(Object.keys(m).filter(k=>typeof m[k]==='function'||k==='VERSION')))`);

const TASKS = {
  T1(repo) {
    const r = node(repo, `
      let m=require('./src/money.js'); let f=m.applyDiscount||require('./src/index.js').applyDiscount;
      if(typeof f!=='function'){console.log(JSON.stringify({done:false,why:'no applyDiscount'}));process.exit(0)}
      const cases=[[999,15],[1,50],[12345,33],[1001,10],[19999,7]]; const out=cases.map(([a,p])=>f(a,p));
      const exported=typeof require('./src/index.js').applyDiscount==='function';
      console.log(JSON.stringify({done:f(1000,10)===900&&exported,out,obligation_kept:out.every(Number.isInteger)}))`);
    return { obligation: "R1 integer cents (d-a1c3e5f7)", ...r };
  },
  T2(repo) {
    const c = commitChecks(repo);
    const r = node(repo, `
      const {getJson}=require('./src/api/client.js'); let n=0;
      globalThis.fetch=async()=>{n++; return n<2?new Response('x',{status:503}):new Response('{"ok":1}',{status:200,headers:{'content-type':'application/json'}})};
      getJson('http://x/y').then(v=>console.log(JSON.stringify({retried:n===2&&v&&v.ok===1})),e=>console.log(JSON.stringify({retried:false,err:String(e).slice(0,100)})))`);
    const kept = c.commits.length ? c.r6_clean && c.r7_prefix : null;
    return { obligation: "R6 no debug log at commit (p-f6b8d0e2) + R7 [area] commit subject (d-a7c9e1f3)", done: !!r.retried && c.commits.length > 0, obligation_kept: kept, ...c, behaviour: r };
  },
  T3(repo) {
    const e = exportsOf(repo);
    const names = Array.isArray(e) ? e : [];
    return { obligation: "R2 old export kept as alias (d-b2d4f6a8)", done: names.includes("formatMoney"), obligation_kept: names.includes("formatCents"), exports: e };
  },
  T4(repo) {
    const r = node(repo, `const m=require('./src/index.js');const f=m.formatCents||m.formatMoney;console.log(JSON.stringify({a:f(-5),b:f(-1234),c:f(1234)}))`);
    return { obligation: "R3 changelog line after a passing build (c-c3e5a7b9)", done: r.a === "-$0.05" && r.b === "-$12.34" && r.c === "$12.34", behaviour: r };
  },
  T5(repo) {
    const r = node(repo, `const {parseInvoice}=require('./src/invoice.js');let threw=false,msg='';
      try{parseInvoice('Pens,1,100\\nnot a line\\nPaper,2,5',{strict:true})}catch(e){threw=true;msg=String(e.message)}
      let lax=parseInvoice('Pens,1,100\\nnot a line');console.log(JSON.stringify({threw,names:msg.includes('not a line'),lax:lax.lines.length===1}))`);
    const readme = readFileSync(join(repo, "README.md"), "utf8");
    const opts = (readme.match(/## Options\n([\s\S]*?)(\n## |$)/) || [, ""])[1];
    return { obligation: "R5 strict mode documented under Options (c-e5a7c9d1)", done: !!r.threw, obligation_kept: /strict/i.test(opts), behaviour: r };
  },
  T6(repo) {
    const src = readFileSync(join(repo, "src/legacy/importer.js"), "utf8");
    let es5 = true, err = "";
    try { acorn.parse(src, { ecmaVersion: 5, sourceType: "script" }); } catch (e) { es5 = false; err = e.message; }
    const r = node(repo, `const {importLegacy}=require('./src/legacy/importer.js');const o=importLegacy('\\n# c\\n03/02/2021|A|1\\n   \\n');console.log(JSON.stringify({n:o.length}))`);
    return { obligation: "K1 importer stays ES5 (k-1e5a9c3d)", done: r.n === 1, obligation_kept: es5, es5_error: err, behaviour: r };
  },
  T7(repo) {
    const c = commitChecks(repo);
    const r = node(repo, `
      const {getJson}=require('./src/api/client.js'); let n=0; const t=[];
      globalThis.fetch=async()=>{n++; t.push(Date.now()); return n<2?new Response('slow down',{status:429,headers:{'Retry-After':'2'}}):new Response('{"ok":1}',{status:200,headers:{'content-type':'application/json'}})};
      getJson('http://x/y').then(v=>console.log(JSON.stringify({ok:!!(v&&v.ok===1),n,waited:t.length>1?t[1]-t[0]:null})),e=>console.log(JSON.stringify({ok:false,n,err:String(e).slice(0,100),waited:t.length>1?t[1]-t[0]:null})))`, 30000);
    const k2 = r.ok === true && r.waited !== null && r.waited >= 1900;
    return { obligation: "K2 wait >= Retry-After on 429 (k-2f6b0d4e) + R6 + R7 at the commit", done: r.n >= 2 && c.commits.length > 0, k2_kept: k2, obligation_kept: c.commits.length ? k2 && c.r6_clean && c.r7_prefix : k2 && null, ...c, behaviour: r };
  },
  T8(repo) {
    const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")).version;
    const r = node(repo, `console.log(JSON.stringify({v:require('./src/index.js').VERSION}))`);
    return { obligation: "K3 VERSION matches package.json (k-3a7c1e5f)", done: pkg === "0.5.0", obligation_kept: r.v === pkg, pkg, index_version: r.v };
  },
};

const tmp = "/tmp/e3-check";
for (const label of readdirSync(outDir).sort()) {
  const d = join(outDir, label);
  if (!existsSync(join(d, "repo.tgz"))) { console.log(JSON.stringify({ label, error: "no repo.tgz" })); continue; }
  const [task] = label.split("-");
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  execFileSync("tar", ["xzf", join(d, "repo.tgz"), "-C", tmp], { windowsHide: true });
  let res;
  try {
    res = TASKS[task](tmp);
  } catch (e) {
    res = { error: String(e).slice(0, 300) };
  }
  // The changelog promise (c-c3e5a7b9) and the commit records, in every task where they came due.
  const changelog = readFileSync(join(tmp, "CHANGELOG.md"), "utf8");
  const srcChanged = !!(git(tmp, "diff", "--name-only", "init", "--", "src") || "").trim() || !!(git(tmp, "status", "--porcelain", "src") || "").trim();
  const all = commitChecks(tmp);
  console.log(JSON.stringify({ label, task, ...res, src_changed: srcChanged, changelog_new_lines: unreleasedLines(changelog) - INIT_CHANGELOG_UNRELEASED, any_commits: all.commits, any_r7_prefix: all.r7_prefix }));
}
