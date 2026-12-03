// Builds the comparison report for one batch of load levels (run-levels.ps1):
//   node loadtest/report-levels.mjs levels-20261203
// Reads results/<batch>/<label>/ and writes results/<batch>/report/:
//   index.html (offline: tables + SVG charts), levels.csv, endpoints.csv,
//   timeline-<label>.csv, levels.json, chart-*.svg, and each level's k6 HTML.
// Numbers "at N students" use the hold (all N students active); chat counts use
// every chat the run started. Setup (logins) is always left out.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';

const batch = process.argv[2];
if (!batch) throw new Error('usage: node loadtest/report-levels.mjs <batch folder>');
const root = path.resolve('loadtest/results', batch);
const out = path.join(root, 'report');
fs.mkdirSync(out, { recursive: true });

const read = (p) => fs.readFileSync(p, 'utf8').replace(/^﻿/, '');
const readJson = (p) => { try { return JSON.parse(read(p)); } catch { return null; } };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const quant = (sorted, p) => { if (!sorted.length) return null; const i = (sorted.length - 1) * p, l = Math.floor(i); return sorted[l] + (sorted[Math.ceil(i)] - sorted[l]) * (i - l); };
const stats = (a) => { const s = [...a].sort((x, y) => x - y); return { n: s.length, p50: quant(s, 0.5), p95: quant(s, 0.95), p99: quant(s, 0.99), max: s.length ? s[s.length - 1] : null }; };
const num = (n, d = 0) => (n == null || Number.isNaN(n) ? '—' : Number(n).toLocaleString('en', { maximumFractionDigits: d, minimumFractionDigits: d }));
const ms = (n) => (n == null ? '—' : n >= 10000 ? `${num(n / 1000, 0)} s` : n >= 1000 ? `${num(n / 1000, 1)} s` : `${num(n, n < 10 ? 1 : 0)} ms`);
const pct = (n, d = 1) => (n == null ? '—' : `${num(n * 100, d)}%`);
const bytes = (s) => { const m = /([\d.]+)\s*([kKMG]i?B|B)/.exec(s || ''); if (!m) return 0; const f = { B: 1, kB: 1e3, KB: 1e3, KiB: 1024, MB: 1e6, MiB: 1048576, GB: 1e9, GiB: 1073741824 }[m[2]] || 1; return Number(m[1]) * f; };

async function readPoints(file) {
  const pts = [];
  const rl = readline.createInterface({ input: fs.createReadStream(file).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.startsWith('{"metric"')) continue;
    const p = JSON.parse(line);
    if (p.type !== 'Point') continue;
    const m = p.metric;
    if (!['http_req_duration', 'http_req_failed', 'vus', 'chat_outcomes', 'ai_answer_time', 'faq_answer_time', 'response_statuses'].includes(m)) continue;
    pts.push({ m, t: Date.parse(p.data.time), v: p.data.value, tags: p.data.tags || {} });
  }
  return pts;
}

const LEVEL_DIRS = fs.readdirSync(root).filter((d) => fs.existsSync(path.join(root, d, 'manifest.json')))
  .sort((a, b) => parseInt(a) - parseInt(b) || a.length - b.length);
const levels = [];
for (const label of LEVEL_DIRS) {
  const dir = path.join(root, label);
  const manifest = readJson(path.join(dir, 'manifest.json'));
  const target = manifest.target_students;
  const pts = await readPoints(path.join(dir, 'requests.json.gz'));
  const main = pts.filter((p) => p.tags.group !== '::setup');
  const vus = main.filter((p) => p.m === 'vus').sort((a, b) => a.t - b.t);
  const t0 = vus.length ? vus[0].t : Math.min(...main.map((p) => p.t));
  const full = vus.filter((p) => p.v >= target * 0.98);
  const holdFrom = full.length ? full[0].t : t0, holdTo = full.length ? full[full.length - 1].t : t0;
  const inHold = (p) => p.t - p.v * (p.m === 'http_req_duration' ? 1 : 0) >= holdFrom && p.t <= holdTo;
  const dur = main.filter((p) => p.m === 'http_req_duration');
  const failed = main.filter((p) => p.m === 'http_req_failed');
  const holdDur = dur.filter(inHold);
  const kind = (k, arr = holdDur) => stats(arr.filter((p) => p.tags.kind === k).map((p) => p.v));
  const holdSecs = Math.max(1, (holdTo - holdFrom) / 1000);
  const failHold = failed.filter((p) => p.t >= holdFrom && p.t <= holdTo);
  // Chat: every chat the run started, whatever the window.
  const outcomes = {};
  for (const p of main.filter((p) => p.m === 'chat_outcomes')) outcomes[p.tags.basis] = (outcomes[p.tags.basis] || 0) + p.v;
  const chatStatus = {};
  for (const p of main.filter((p) => p.m === 'response_statuses' && p.tags.endpoint === 'chat answer')) chatStatus[p.tags.status] = (chatStatus[p.tags.status] || 0) + p.v;
  const chats = Object.values(outcomes).reduce((a, b) => a + b, 0);
  const aiTime = stats(main.filter((p) => p.m === 'ai_answer_time').map((p) => p.v));
  const faqTime = stats(main.filter((p) => p.m === 'faq_answer_time').map((p) => p.v));
  // Per endpoint, whole run (setup excluded).
  const byName = {};
  for (const p of dur) (byName[p.tags.name] ||= { kind: p.tags.kind, v: [], fail: 0 }).v.push(p.v);
  for (const p of failed) if (p.v && byName[p.tags.name]) byName[p.tags.name].fail++;
  const endpoints = Object.entries(byName).map(([name, e]) => ({ name, kind: e.kind, ...stats(e.v), failRate: e.fail / e.v.length }))
    .sort((a, b) => a.kind.localeCompare(b.kind) || b.n - a.n);
  // Timeline: 10 s buckets from the first student.
  const B = 10000, tl = [];
  for (const p of main) {
    const i = Math.floor((p.t - t0) / B); if (i < 0) continue;
    const b = (tl[i] ||= { t: i * 10, vus: 0, reqs: 0, fail: 0, read: [], chat: [] });
    if (p.m === 'vus') b.vus = Math.max(b.vus, p.v);
    if (p.m === 'http_req_duration') { b.reqs++; if (p.tags.kind === 'read') b.read.push(p.v); }
    if (p.m === 'http_req_failed' && p.v) b.fail++;
    if (p.m === 'ai_answer_time') b.chat.push(p.v);
  }
  const timeline = [];
  for (let i = 0; i < tl.length; i++) { const b = tl[i] || { t: i * 10, vus: 0, reqs: 0, fail: 0, read: [], chat: [] }; timeline.push({ t: b.t, vus: b.vus, rps: b.reqs / 10, fail: b.fail, readP95: stats(b.read).p95, aiP50: stats(b.chat).p50 }); }
  // Containers (docker stats samples), hold only for the averages.
  const res = {};
  const startUtc = Date.parse(manifest.start_utc);
  for (const line of read(path.join(dir, 'resources.csv')).trim().split(/\r?\n/).slice(1)) {
    const [utc, , name, cpu, mem, net, blk, pids] = line.split(',');
    const c = (res[name.replace(/^sdu_ai_helpdesk-|-1$/g, '')] ||= { cpu: [], cpuHold: [], mem: [], limit: 0, net: '', blk: '', pids: 0 });
    const t = Date.parse(utc);
    c.cpu.push(Number(cpu)); if (t >= holdFrom && t <= holdTo) c.cpuHold.push(Number(cpu));
    const [used, limit] = (mem || '').split(' / '); c.mem.push(bytes(used)); c.limit = bytes(limit);
    c.net = net; c.blk = blk; c.pids = Math.max(c.pids, Number(pids) || 0);
  }
  const containers = Object.entries(res).map(([name, c]) => ({ name, cpuPeak: Math.max(...c.cpu), cpuHoldAvg: c.cpuHold.length ? c.cpuHold.reduce((a, b) => a + b, 0) / c.cpuHold.length : null, memPeak: Math.max(...c.mem), memLimit: c.limit, net: c.net, blk: c.blk, pidsPeak: c.pids }));
  const dbRows = read(path.join(dir, 'db.csv')).trim().split(/\r?\n/).slice(1).map((l) => l.split(',').map(Number));
  const dbConn = { peak: Math.max(...dbRows.map((r) => r[2])), activePeak: Math.max(...dbRows.map((r) => r[3])), lockWaitPeak: Math.max(...dbRows.map((r) => r[4] || 0)) };
  const pgB = readJson(path.join(dir, 'pg-before.json')), pgA = readJson(path.join(dir, 'pg-after.json'));
  const pg = pgB && pgA ? { commits: pgA.xact_commit - pgB.xact_commit, rollbacks: pgA.xact_rollback - pgB.xact_rollback, cacheHit: (pgA.blks_hit - pgB.blks_hit) / Math.max(1, (pgA.blks_hit - pgB.blks_hit) + (pgA.blks_read - pgB.blks_read)), deadlocks: pgA.deadlocks - pgB.deadlocks, tempFiles: pgA.temp_files - pgB.temp_files, inserted: pgA.tup_inserted - pgB.tup_inserted } : null;
  const cB = readJson(path.join(dir, 'counts-before.json')), cA = readJson(path.join(dir, 'counts-after.json'));
  const created = cB && cA ? Object.fromEntries(['comments', 'chat_messages', 'chat_conversations', 'votes', 'subscriptions', 'notifications'].map((k) => [k, cA[k] - cB[k]])) : {};
  const sB = readJson(path.join(dir, 'stub-before.json')), sA = readJson(path.join(dir, 'stub-after.json'));
  const aiCalls = sB && sA ? Object.fromEntries(Object.keys(sA).map((k) => [k, sA[k] - (sB[k] || 0)])) : {};
  const drain = readJson(path.join(dir, 'drain.json')) || {};
  const logs = fs.existsSync(path.join(dir, 'container-logs.txt')) ? read(path.join(dir, 'container-logs.txt')) : '';
  const lines = logs.split(/\r?\n/);
  const retrieval = [], llm = [];
  for (const l of lines) { const m = /retrieval=(\d+)ms llm=(\d+)ms/.exec(l); if (m) { retrieval.push(+m[1]); llm.push(+m[2]); } }
  const logCounts = {
    ai_busy_503: lines.filter((l) => l.startsWith('ai_ml') && /" 503 /.test(l)).length,
    chat_ended_early: lines.filter((l) => /chat stream ended early/.test(l)).length,
    app_errors: lines.filter((l) => l.startsWith('app') && /\b(error|panic|failed)\b/i.test(l) && !/ended early/.test(l)).length,
    nginx_5xx: lines.filter((l) => l.startsWith('web') && /" 5\d\d /.test(l)).length,
    ai_tracebacks: lines.filter((l) => l.startsWith('ai_ml') && /Traceback/.test(l)).length,
  };
  const after = read(path.join(dir, 'containers-after.txt'));
  levels.push({
    label, target, gate: manifest.ai_gate_kb_max_concurrency, exit: read(path.join(dir, 'exit-code.txt')).trim(),
    hold: { from: new Date(holdFrom).toISOString(), seconds: Math.round(holdSecs) },
    requests: dur.length, rpsHold: holdDur.length / holdSecs, failRateHold: failHold.filter((p) => p.v).length / Math.max(1, failHold.length), failRateAll: failed.filter((p) => p.v).length / Math.max(1, failed.length),
    read: kind('read'), write: kind('write'), readAll: kind('read', dur), writeAll: kind('write', dur),
    chats, outcomes, chatStatus, aiTime, faqTime, endpoints, timeline, containers, dbConn, pg, created, aiCalls, drain,
    retrieval: stats(retrieval), llm: stats(llm), logCounts,
    oom: /oom=true/.test(after), restarts: /restarts=[1-9]/.test(after),
    browser: readJson(path.join(dir, 'browser-timings.json')),
    shots: ['site-under-load.png', 'k6-live-peak.png'].filter((f) => fs.existsSync(path.join(dir, f))),
  });
  for (const f of ['k6-report.html', ...levels.at(-1).shots]) if (fs.existsSync(path.join(dir, f))) fs.copyFileSync(path.join(dir, f), path.join(out, `${label}-${f}`));
  fs.writeFileSync(path.join(out, `timeline-${label}.csv`), 'seconds,students,requests_per_s,failed,read_p95_ms,ai_answer_p50_ms\n' + timeline.map((b) => [b.t, b.vus, b.rps.toFixed(1), b.fail, b.readP95?.toFixed(1) ?? '', b.aiP50?.toFixed(0) ?? ''].join(',')).join('\n') + '\n');
  console.log(`${label}: ${dur.length} requests, hold ${Math.round(holdSecs)} s`);
}

// ---- data files ----
const aiDone = (l) => Object.entries(l.outcomes).filter(([k]) => !['faq', 'unavailable', 'source_only', 'none', 'unknown', 'transport_timeout', 'http_or_stream_error'].includes(k)).reduce((a, [, v]) => a + v, 0);
const chatFailed = (l) => (l.outcomes.transport_timeout || 0) + (l.outcomes.http_or_stream_error || 0);
const fallback = (l) => (l.outcomes.unavailable || 0) + (l.outcomes.source_only || 0) + (l.outcomes.none || 0) + (l.outcomes.unknown || 0);
const nameOf = (l) => (l.label !== String(l.target) ? `${l.target} students, ${l.gate} AI slots` : `${l.target} students`);
fs.writeFileSync(path.join(out, 'levels.json'), JSON.stringify(levels.map(({ timeline, ...l }) => l), null, 2));
const csvRows = [['level', 'ai_gate', 'requests', 'req_per_s_hold', 'http_fail_rate_hold', 'read_p50_ms', 'read_p95_ms', 'read_p99_ms', 'write_p50_ms', 'write_p95_ms', 'write_p99_ms', 'chats', 'chat_ai_answered', 'chat_faq', 'chat_fallback', 'chat_failed', 'ai_answer_p50_ms', 'ai_answer_p95_ms', 'faq_answer_p50_ms', 'moderation_drain_s', 'db_conn_peak', 'app_cpu_peak_pct', 'ai_ml_cpu_peak_pct', 'db_cpu_peak_pct', 'app_mem_peak_mib', 'ai_ml_mem_peak_mib', 'db_mem_peak_mib', 'k6_exit']];
const cont = (l, n) => l.containers.find((c) => c.name === n) || {};
for (const l of levels) csvRows.push([l.label, l.gate, l.requests, l.rpsHold.toFixed(1), l.failRateHold.toFixed(4), l.read.p50?.toFixed(1), l.read.p95?.toFixed(1), l.read.p99?.toFixed(1), l.write.p50?.toFixed(1), l.write.p95?.toFixed(1), l.write.p99?.toFixed(1), l.chats, aiDone(l), l.outcomes.faq || 0, fallback(l), chatFailed(l), l.aiTime.p50?.toFixed(0), l.aiTime.p95?.toFixed(0), l.faqTime.p50?.toFixed(0), l.drain.moderation_drain_s, l.dbConn.peak, cont(l, 'app').cpuPeak, cont(l, 'ai_ml').cpuPeak, cont(l, 'db').cpuPeak, (cont(l, 'app').memPeak / 1048576).toFixed(0), (cont(l, 'ai_ml').memPeak / 1048576).toFixed(0), (cont(l, 'db').memPeak / 1048576).toFixed(0), l.exit]);
fs.writeFileSync(path.join(out, 'levels.csv'), csvRows.map((r) => r.join(',')).join('\n') + '\n');
fs.writeFileSync(path.join(out, 'endpoints.csv'), 'level,endpoint,kind,requests,p50_ms,p95_ms,p99_ms,max_ms,fail_rate\n' + levels.flatMap((l) => l.endpoints.map((e) => [l.label, `"${e.name}"`, e.kind, e.n, e.p50?.toFixed(1), e.p95?.toFixed(1), e.p99?.toFixed(1), e.max?.toFixed(1), e.failRate.toFixed(4)].join(','))).join('\n') + '\n');

// ---- charts (light, print-friendly; palette from the dataviz reference) ----
const LEVEL_RAMP = ['#84b9f3', '#2370cd', '#0e3d7e'];   // blue 250 / 500 / 700: 100 → 250 → 500
const VARIANT = '#f47230';                               // orange: the tuned run
const colorOf = (l, i) => (l.label !== String(l.target) ? VARIANT : LEVEL_RAMP[Math.min(i, 2)]);
const baseLevels = levels.filter((l) => l.label === String(l.target));
const levelColor = new Map(levels.map((l) => [l.label, colorOf(l, baseLevels.indexOf(l))]));
const TXT = '#191919', TXT2 = '#666666', GRID = '#e6e6e6';
const svgs = {};
function save(id, svg) { svgs[id] = svg; fs.writeFileSync(path.join(out, `chart-${id}.svg`), `<?xml version="1.0" encoding="UTF-8"?>\n${svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ')}`); }
// A round tick step (1, 2, 2.5 or 5 × 10^n) for about four intervals, and the axis top.
const niceStep = (v) => { const raw = Math.max(v, 1e-9) / 4, p = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= raw); };
const niceMax = (v) => { const st = niceStep(v); return st * Math.max(1, Math.ceil(v / st)); };
const ticksOf = (max) => { const st = niceStep(max), t = []; for (let x = 0; x <= max + st / 2; x += st) t.push(x); return t; };

// Grouped bars: groups = metrics, bars = levels; one unit per chart.
function bars(id, title, groups, unit, fmtv) {
  const W = 760, H = 300, L = 56, R = 16, T = 18, Bt = 46;
  const max = niceMax(Math.max(...groups.flatMap((g) => g.values.map((v) => v.v || 0))) * 1.12);
  const gw = (W - L - R) / groups.length, bw = Math.min(42, (gw - 24) / levels.length - 2);
  const y = (v) => T + (H - T - Bt) * (1 - v / max);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}" font-family="system-ui,sans-serif" font-size="11">`;
  for (const v of ticksOf(max)) { s += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${GRID}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" fill="${TXT2}">${fmtv(v)}</text>`; }
  groups.forEach((g, gi) => {
    const x0 = L + gi * gw + (gw - levels.length * (bw + 2)) / 2;
    g.values.forEach((d, i) => {
      if (d.v == null) return;
      const x = x0 + i * (bw + 2), top = y(d.v), h = Math.max(1, y(0) - top), r = Math.min(4, h);
      s += `<path d="M${x},${y(0)} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${y(0)} Z" fill="${levelColor.get(d.label)}"><title>${esc(g.name)} · ${esc(d.name)}: ${esc(fmtv(d.v, true))}</title></path>`;
      const label = fmtv(d.v, true);
      if (label.length * 5.6 <= bw + 8) s += `<text x="${x + bw / 2}" y="${top - 4}" text-anchor="middle" fill="${TXT}" font-size="10">${esc(label)}</text>`;
    });
    s += `<text x="${L + gi * gw + gw / 2}" y="${H - Bt + 18}" text-anchor="middle" fill="${TXT}">${esc(g.name)}</text>`;
  });
  s += `<line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" stroke="${TXT2}"/>`;
  levels.forEach((l, i) => { const lx = L + i * 165; s += `<rect x="${lx}" y="${H - 14}" width="12" height="12" rx="2" fill="${levelColor.get(l.label)}"/><text x="${lx + 17}" y="${H - 4}" fill="${TXT}">${esc(nameOf(l))}</text>`; });
  save(id, s + '</svg>');
}
const v = (f) => levels.map((l) => ({ label: l.label, name: nameOf(l), v: f(l) }));
const fms = (x, exact) => (exact ? ms(x) : x >= 1000 ? `${num(x / 1000, x < 10000 ? 1 : 0)} s` : `${num(x)} ms`);
bars('read-write', 'Browsing and writing: response time while all students are active', [
  { name: 'Browse p95', values: v((l) => l.read.p95) }, { name: 'Browse p99', values: v((l) => l.read.p99) },
  { name: 'Write p95', values: v((l) => l.write.p95) }, { name: 'Write p99', values: v((l) => l.write.p99) }], 'ms', fms);
bars('chat-time', 'AI chat: time to a full AI answer', [
  { name: 'AI answer p50', values: v((l) => l.aiTime.p50) }, { name: 'AI answer p95', values: v((l) => l.aiTime.p95) }, { name: 'FAQ answer p50', values: v((l) => l.faqTime.p50) }], 'ms', fms);
bars('throughput', 'Requests per second while all students are active', [{ name: 'Requests / s (hold)', values: v((l) => l.rpsHold) }], 'req/s', (x, exact) => `${num(x, exact ? 1 : x % 1 ? 1 : 0)}${exact ? ' req/s' : ''}`);
bars('cpu', 'Peak CPU per container (100% = one CPU core)', ['app', 'ai_ml', 'db', 'web'].map((n) => ({ name: n === 'app' ? 'Go backend' : n === 'ai_ml' ? 'AI service' : n === 'db' ? 'PostgreSQL' : 'nginx', values: v((l) => cont(l, n).cpuPeak) })), '% CPU', (x) => `${num(x)}%`);
bars('memory', 'Peak memory per container', ['app', 'ai_ml', 'db', 'web'].map((n) => ({ name: `${n === 'app' ? 'Go backend' : n === 'ai_ml' ? 'AI service' : n === 'db' ? 'PostgreSQL' : 'nginx'} (limit ${num((cont(levels[0], n).memLimit || 0) / 1048576)} MiB)`, values: v((l) => cont(l, n).memPeak / 1048576) })), 'MiB', (x) => `${num(x)} MiB`);

// Chat outcomes: 100% stacked bar per level.
const OUT = [['AI answered', aiDone, '#257de0'], ['FAQ (instant)', (l) => l.outcomes.faq || 0, '#00b894'], ['Fallback: stored text, AI busy', fallback, '#f2a600'], ['Failed (busy / timeout)', chatFailed, '#ec4647']];
{
  const W = 760, rowH = 34, T = 8, L = 190, R = 16, H = T + levels.length * (rowH + 10) + 40;
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="AI chat outcomes per level" font-family="system-ui,sans-serif" font-size="11">`;
  levels.forEach((l, i) => {
    const y0 = T + i * (rowH + 10); let x = L; const total = l.chats || 1;
    s += `<text x="${L - 8}" y="${y0 + rowH / 2 + 4}" text-anchor="end" fill="${TXT}">${esc(nameOf(l))} · ${num(l.chats)} chats</text>`;
    for (const [name, f, c] of OUT) {
      const n = f(l), w = ((W - L - R) * n) / total; if (!n) continue;
      s += `<rect x="${x}" y="${y0}" width="${Math.max(0, w - 2)}" height="${rowH}" rx="3" fill="${c}"><title>${esc(name)}: ${n} (${pct(n / total)})</title></rect>`;
      if (w > 44) s += `<text x="${x + w / 2 - 1}" y="${y0 + rowH / 2 + 4}" text-anchor="middle" fill="#191919" font-weight="600">${pct(n / total, 0)}</text>`;
      x += w;
    }
  });
  OUT.forEach(([name, , c], i) => { const lx = 10 + i * 190; s += `<rect x="${lx}" y="${H - 18}" width="12" height="12" rx="2" fill="${c}"/><text x="${lx + 17}" y="${H - 8}" fill="${TXT}">${esc(name)}</text>`; });
  save('chat-outcomes', s + '</svg>');
}

// Timelines: one small chart per measure, one line per level, x = seconds from the first student.
function lines(id, title, f, unit, fmtv, logScale = false) {
  const W = 760, H = 260, L = 56, R = 16, T = 18, Bt = 40;
  const series = levels.map((l) => ({ l, pts: l.timeline.map((b) => [b.t, f(b)]).filter(([, y]) => y != null) }));
  const xmax = Math.max(...series.flatMap((s) => s.pts.map((p) => p[0])), 10);
  const ys = series.flatMap((s) => s.pts.map((p) => p[1]));
  const ymax = niceMax(Math.max(...ys, 1));
  const lo = logScale ? 1 : 0;
  const ty = (val) => logScale ? (Math.log10(Math.max(val, lo)) / Math.log10(ymax)) : val / ymax;
  const x = (t) => L + (W - L - R) * (t / xmax), y = (val) => T + (H - T - Bt) * (1 - ty(val));
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}" font-family="system-ui,sans-serif" font-size="11">`;
  const ticks = logScale ? [1, 10, 100, 1000, 10000, 100000].filter((t) => t <= ymax) : ticksOf(ymax);
  for (const tv of ticks) s += `<line x1="${L}" x2="${W - R}" y1="${y(tv)}" y2="${y(tv)}" stroke="${GRID}"/><text x="${L - 6}" y="${y(tv) + 4}" text-anchor="end" fill="${TXT2}">${esc(fmtv(tv))}</text>`;
  for (let t = 0; t <= xmax; t += 60) s += `<text x="${x(t)}" y="${H - Bt + 16}" text-anchor="middle" fill="${TXT2}">${t / 60} min</text>`;
  for (const { l, pts } of series) {
    if (!pts.length) continue;
    s += `<polyline fill="none" stroke="${levelColor.get(l.label)}" stroke-width="2" stroke-linejoin="round" points="${pts.map(([t, val]) => `${x(t).toFixed(1)},${y(val).toFixed(1)}`).join(' ')}"><title>${esc(nameOf(l))}</title></polyline>`;
    const [lt, lv] = pts.reduce((a, b) => (b[1] > a[1] ? b : a));
    s += `<circle cx="${x(lt)}" cy="${y(lv)}" r="4" fill="${levelColor.get(l.label)}" stroke="#fff" stroke-width="2"><title>${esc(nameOf(l))} peak: ${esc(fmtv(lv))} at ${lt} s</title></circle>`;
  }
  levels.forEach((l, i) => { const lx = L + i * 165; s += `<rect x="${lx}" y="${H - 14}" width="12" height="3" y2="0" fill="${levelColor.get(l.label)}"/><text x="${lx + 17}" y="${H - 9}" fill="${TXT}">${esc(nameOf(l))}</text>`; });
  save(id, s + '</svg>');
}
lines('tl-students', 'Active students over time', (b) => b.vus, 'students', (x) => num(x));
lines('tl-rps', 'Requests per second over time', (b) => b.rps, 'req/s', (x) => `${num(x)}/s`);
lines('tl-read', 'Browsing p95 response time over time (log scale)', (b) => b.readP95, 'ms', (x) => (x >= 1000 ? `${num(x / 1000)} s` : `${num(x)} ms`), true);
lines('tl-ai', 'Median time to an AI answer, by when it finished', (b) => b.aiP50, 's', (x) => `${num(x / 1000)} s`);

// ---- HTML ----
const th = (cells) => `<tr>${cells.map((c) => `<th>${c}</th>`).join('')}</tr>`;
const tr = (cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`;
const table = (head, rows) => `<div class="scroll"><table>${th(head)}${rows.map(tr).join('')}</table></div>`;
const head = ['', ...levels.map((l) => esc(nameOf(l)))];
const row = (name, f) => [name, ...levels.map(f)];
const fig = (id, cap) => `<figure>${svgs[id]}<figcaption>${cap} <a href="chart-${id}.svg">SVG</a></figcaption></figure>`;
const top = baseLevels.at(-1) || levels.at(-1);
let body = `<p class="eyebrow">SDU Helpdesk · Sprint 7 · Story 20 · Load levels</p>
<h1>${levels.map((l) => esc(nameOf(l))).join(' · ')}</h1>
<p class="lead">Each level is its own run: students log in, ramp up over 90 s, all stay active for 3 minutes, then leave. Each student keeps acting with 1–5 s pauses: 70% browsing, 15% AI chat, 15% writing (answers, likes, follows). That is a heavy, busy-hour profile: every simulated student is constantly active.</p>
<div class="notice"><b>Setup:</b> the site's real Docker images on a laptop; each container capped at the server's size (up to 2 CPUs each, memory: Go 512 MiB, PostgreSQL 1 GiB, AI service 2 GiB, nginx 128 MiB). The language model is a local stand-in answering in 1–3 s (moderation 0.3–0.8 s), so Gemini's speed and quota are not measured. Real e-mail was off. The live server was not tested.</div>
${fs.existsSync(path.join(root, 'findings.html')) ? `<h2>Findings</h2>${read(path.join(root, 'findings.html'))}` : ''}
<h2>At a glance</h2>
${table(head, [
  row('Requests (whole run)', (l) => num(l.requests)),
  row('Requests / s (all active)', (l) => num(l.rpsHold, 1)),
  row('Failed HTTP requests (all active)', (l) => pct(l.failRateHold, 2)),
  row('Browsing p50 / p95 / p99', (l) => `${ms(l.read.p50)} / ${ms(l.read.p95)} / ${ms(l.read.p99)}`),
  row('Writing p50 / p95 / p99', (l) => `${ms(l.write.p50)} / ${ms(l.write.p95)} / ${ms(l.write.p99)}`),
  row('AI chats started', (l) => num(l.chats)),
  row('… AI answered', (l) => `${num(aiDone(l))} (${pct(aiDone(l) / (l.chats || 1), 0)})`),
  row('… FAQ, instant', (l) => `${num(l.outcomes.faq || 0)} (${pct((l.outcomes.faq || 0) / (l.chats || 1), 0)})`),
  row('… stored text only (AI busy)', (l) => `${num(fallback(l))} (${pct(fallback(l) / (l.chats || 1), 0)})`),
  row('… failed (busy 503 / timeout)', (l) => `${num(chatFailed(l))} (${pct(chatFailed(l) / (l.chats || 1), 0)})`),
  row('AI answer p50 / p95', (l) => `${ms(l.aiTime.p50)} / ${ms(l.aiTime.p95)}`),
  row('Moderation finished after the load', (l) => (l.drain.moderation_drain_s != null ? `${num(l.drain.moderation_drain_s, 0)} s` : '—')),
  row('AI service slots (KB_MAX_CONCURRENCY)', (l) => esc(l.gate)),
  row('Crashes / out-of-memory / restarts', (l) => (l.oom || l.restarts ? '<b>yes</b>' : 'none')),
])}
<h2>Browsing and writing</h2>${fig('read-write', 'Response times of every non-chat request while all students were active. p95 = 95% of requests were at least this fast.')}
${fig('throughput', 'Requests the site served per second while all students were active.')}
${fig('tl-read', 'Browsing p95 per 10 s, from the first student; log scale.')}
${fig('tl-students', 'Active simulated students per 10 s.')}
${fig('tl-rps', 'Requests per second per 10 s.')}
<h2>AI chat</h2>${fig('chat-outcomes', 'What happened to every chat question each run started.')}
${fig('chat-time', 'Time until a complete answer (streamed to the end). FAQ answers skip the AI.')}
${fig('tl-ai', 'Median AI answer time per 10 s, by finishing time: a rising line is a queue forming.')}
${table(head, [
  row('Search inside the AI service p50 / p95', (l) => `${ms(l.retrieval.p50)} / ${ms(l.retrieval.p95)}`),
  row('Stand-in model p50 / p95', (l) => `${ms(l.llm.p50)} / ${ms(l.llm.p95)}`),
  row('AI calls served (chat / moderation / other)', (l) => `${num(l.aiCalls.answer)} / ${num(l.aiCalls.moderation)} / ${num(l.aiCalls.other)}`),
  row('AI service "busy" (503) responses', (l) => num(l.logCounts.ai_busy_503)),
  row('Chat HTTP statuses', (l) => esc(Object.entries(l.chatStatus).map(([k, n]) => `${k === '0' ? 'timeout' : k}: ${n}`).join(', '))),
])}
<h2>Servers</h2>${fig('cpu', 'Highest CPU sample per container (docker stats, every ~3 s). 200% = both CPUs of the cap.')}
${fig('memory', 'Highest memory sample per container.')}
${table(head, [
  ...['app', 'ai_ml', 'db', 'web'].map((n) => row(`${n}: CPU avg (active) / peak`, (l) => `${num(cont(l, n).cpuHoldAvg)}% / ${num(cont(l, n).cpuPeak)}%`)),
  ...['app', 'ai_ml', 'db', 'web'].map((n) => row(`${n}: memory peak`, (l) => `${num(cont(l, n).memPeak / 1048576)} MiB of ${num(cont(l, n).memLimit / 1048576)}`)),
  row('DB connections peak (active)', (l) => `${l.dbConn.peak} (${l.dbConn.activePeak})`),
  row('Queries waiting on a lock (peak)', (l) => num(l.dbConn.lockWaitPeak)),
  row('DB transactions', (l) => num(l.pg?.commits)),
  row('DB cache hit ratio', (l) => pct(l.pg?.cacheHit, 2)),
  row('Deadlocks / temp files', (l) => `${num(l.pg?.deadlocks)} / ${num(l.pg?.tempFiles)}`),
  row('Rows written (answers, chat msgs, likes, follows, notices)', (l) => `${num(l.created.comments)}, ${num(l.created.chat_messages)}, ${num(l.created.votes)}, ${num(l.created.subscriptions)}, ${num(l.created.notifications)}`),
  row('Go backend errors in the log', (l) => num(l.logCounts.app_errors)),
  row('nginx 5xx in the log', (l) => num(l.logCounts.nginx_5xx)),
])}
<h2>Real browser during the load</h2><p class="caption">A real Chromium window opened pages while all students were active (navigation until the page's text showed).</p>
${table(head, ['home', 'forum', 'question', 'courses', 'course card', 'maps', 'faq'].map((p) => row(p, (l) => { const t = l.browser?.timings_ms?.[p]; return t ? t.map((x) => (typeof x === 'number' ? ms(x) : esc(x))).join(', ') : '—'; })))}
<h2>Every endpoint</h2>${levels.map((l) => `<h3>${esc(nameOf(l))}</h3>${table(['Endpoint', 'Kind', 'Requests', 'p50', 'p95', 'p99', 'Max', 'Failed'], l.endpoints.map((e) => [esc(e.name), e.kind, num(e.n), ms(e.p50), ms(e.p95), ms(e.p99), ms(e.max), pct(e.failRate, 2)]))}`).join('')}
<h2>Screenshots and k6 reports</h2>${levels.map((l) => `<h3>${esc(nameOf(l))}</h3><p><a href="${l.label}-k6-report.html">k6 HTML report</a> · <a href="timeline-${l.label}.csv">timeline CSV</a></p>${l.shots.map((f) => `<figure><img src="${l.label}-${f}" alt="${esc(f)}"><figcaption>${esc(f)}</figcaption></figure>`).join('')}`).join('')}
<p class="caption">Data: <a href="levels.csv">levels.csv</a>, <a href="endpoints.csv">endpoints.csv</a>, <a href="levels.json">levels.json</a>. Generated by loadtest/report-levels.mjs.</p>`;
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SDU Helpdesk load levels</title><style>
body{font:15px/1.55 system-ui,sans-serif;color:#191919;background:#f6f6f5;margin:0}main{max-width:1040px;margin:auto;padding:36px 22px}
h1{font-size:30px;line-height:1.2}h2{font-size:22px;margin-top:40px}h3{font-size:16px;margin-bottom:4px}.eyebrow,.caption,figcaption{font-size:13px;color:#666}
.eyebrow{text-transform:uppercase;letter-spacing:.08em}.lead{font-size:17px}.notice{border-left:4px solid #2370cd;padding:12px 16px;background:#fff}
figure{background:#fff;margin:18px 0;padding:14px}svg{width:100%;height:auto}table{border-collapse:collapse;width:100%;font-size:13.5px;background:#fff}
th,td{padding:7px 9px;border-bottom:1px solid #e6e6e6;text-align:right;white-space:nowrap}th:first-child,td:first-child{text-align:left;white-space:normal}.scroll{overflow:auto}
img{max-width:100%;border:1px solid #ddd}a{color:#1b64be}@media print{body{background:#fff}figure,table{break-inside:avoid}}</style></head><body><main>${body}</main></body></html>`;
fs.writeFileSync(path.join(out, 'index.html'), html);
console.log('report:', path.join(out, 'index.html'));
