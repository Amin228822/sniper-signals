/**
 * Коммит состояния (state/state.json) в репозиторий.
 *
 * Основной путь в GitHub Actions — REST API (contents API): не зависит от git-истории,
 * shallow-клона и параллельных пушей (fast-forward делает сам GitHub, 409 — повтор с новым sha).
 * Фолбэк — git (локально / если API недоступен): commit + push, при отказе fetch + rebase
 * origin/main с явным user.* (без настроенного git identity `--autostash` падает).
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "./config.mjs";

const STATE_REL = "state/state.json";
const MESSAGE = "chore(state): update [skip ci]";
const BOT = { name: "signal-bot", email: "signal-bot@users.noreply.github.com" };

async function pushViaApi({ token, repo, log }) {
  const api = async (method, p, body) => {
    const res = await fetch(`https://api.github.com${p}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "content-type": "application/json",
        "user-agent": "signal-bot",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`${method} ${p} -> ${res.status} ${text.slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    return text ? JSON.parse(text) : null;
  };

  const local = readFileSync(path.join(ROOT, STATE_REL));
  for (let attempt = 0; attempt < 4; attempt++) {
    let cur = null;
    try {
      cur = await api("GET", `/repos/${repo}/contents/${STATE_REL}?ref=main`);
    } catch (e) {
      if (e.status !== 404) throw e;
    }
    if (cur) {
      const remote = Buffer.from(String(cur.content || "").replace(/\n/g, ""), "base64");
      if (remote.equals(local)) return { changed: false };
    }
    try {
      const res = await api("PUT", `/repos/${repo}/contents/${STATE_REL}`, {
        message: MESSAGE,
        content: local.toString("base64"),
        sha: cur ? cur.sha : undefined,
        branch: "main",
        committer: BOT,
        author: BOT,
      });
      return { changed: true, sha: res && res.commit ? res.commit.sha : null };
    } catch (e) {
      if (attempt === 3) throw e;
      log(`[state] конфликт/ошибка API (${e.status || "?"}) — повтор ${attempt + 2}/4`);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  return { changed: false };
}

function pushViaGit({ log }) {
  const attempt = (args) => {
    try {
      return { ok: true, out: execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) };
    } catch (e) {
      return { ok: false, err: String(e.stderr || e.stdout || e.message).replace(/\s+/g, " ").slice(0, 240) };
    }
  };
  attempt(["config", "user.name", BOT.name]);
  attempt(["config", "user.email", BOT.email]);
  attempt(["add", "state/"]);
  const commit = attempt(["-c", `user.name=${BOT.name}`, "-c", `user.email=${BOT.email}`, "commit", "-m", MESSAGE]);
  if (!commit.ok && !/nothing to commit/i.test(commit.err)) log(`[state] git commit: ${commit.err}`);
  for (let i = 0; i < 4; i++) {
    const push = attempt(["push", "--quiet"]);
    if (push.ok) return true;
    log(`[state] git push #${i + 1}: ${push.err}`);
    const fetch = attempt(["fetch", "origin", "main", "--quiet"]);
    if (!fetch.ok) log(`[state] git fetch: ${fetch.err}`);
    const rb = attempt(["rebase", "origin/main"]);
    if (!rb.ok) {
      log(`[state] git rebase: ${rb.err}`);
      attempt(["rebase", "--abort"]);
    }
  }
  return false;
}

/**
 * Закоммитить state/state.json в main.
 * @returns {Promise<boolean>} true — состояние в репозитории актуально
 */
export async function commitState({ log = console.log } = {}) {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || "";
  const repo = process.env.GITHUB_REPOSITORY || "";
  if (token && repo) {
    try {
      const r = await pushViaApi({ token, repo, log });
      if (r.changed) log(`[state] state закоммичен через API: ${String(r.sha || "").slice(0, 7)}`);
      return true;
    } catch (e) {
      log(`[state] API-коммит не удался: ${e.message} — пробую git`);
    }
  }
  return pushViaGit({ log });
}
