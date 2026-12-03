// Derive an instrumented follow-up without overwriting Claude's baseline script.
import fs from 'node:fs';
let s = fs.readFileSync('loadtest/students.js', 'utf8');
s = s.replace('Counter, Trend', 'Counter, Trend, Rate');
s = s.replace('const chatAnswer =', `const chatCompleted = new Rate("chat_completed");
const aiCompleted = new Rate("ai_completed");
const outcomes = new Counter("chat_outcomes");
const statuses = new Counter("response_statuses");
const aiTime = new Trend("ai_answer_time", true);
const faqTime = new Trend("faq_answer_time", true);
const attempts = new Counter("action_attempts");
const chatAnswer =`);
s = s.replace('stages: [', 'stages: [\n        { duration: "1m", target: 10 },');
s = s.replace('duration: "1m30s", target: 200', 'duration: "1m", target: 200');
s = s.replace('gracefulRampDown: "30s"', 'gracefulRampDown: "190s",\n      gracefulStop: "190s"');
s = s.replace('http_req_failed: [', 'chat_completed: ["rate>0.99"],\n    ai_answer_time: ["p(95)<8000"],\n    "http_req_duration{kind:chat}": ["p(95)<8000"],\n    http_req_failed: [');
s = s.replace('if (tokens.length === 0)', 'if (tokens.length !== USERS)');
s = s.replace('no test student could log in: run users.py first', 'not all test students logged in; refusing to share accounts');
s = s.replace('  return { tokens, threads };', `  if (!threads.length) throw new Error("no forum threads available");
  return { tokens, threads };`);
s = s.replace('    check(res, { [`${name} ok`]', '    statuses.add(1, { endpoint: name, status: String(res.status) });\n    check(res, { [`${name} ok`]');
// Both reads and writes need a status ledger.
s = s.replace('    check(res, { [`${name} ok`]: (r) => r.status >=', '    statuses.add(1, { endpoint: name, status: String(res.status) });\n    check(res, { [`${name} ok`]: (r) => r.status >=');
s = s.replace('  const r = Math.random();', '  const r = Math.random();\n  attempts.add(1, { kind: r < 0.70 ? "browse" : r < 0.85 ? "chat" : "write" });');
s = s.replace('timeout: "60s"', 'timeout: "190s"');
s = s.replace('    if (ok) chatAnswer.add(Date.now() - started);', `    statuses.add(1, { endpoint: "chat answer", status: String(res.status) });
    chatCompleted.add(ok);
    let done;
    for (const line of String(res.body || "").split("\\n")) {
      try { const ev = JSON.parse(line); if (ev.type === "done") done = ev; } catch (_) {}
    }
    const basis = done ? (done.basis || "unknown") : (res.status === 0 ? "transport_timeout" : "http_or_stream_error");
    outcomes.add(1, { basis });
    if (basis !== "faq") aiCompleted.add(ok && !["unavailable", "source_only", "none", "unknown"].includes(basis));
    if (ok) {
      chatAnswer.add(Date.now() - started);
      if (basis === "faq") faqTime.add(Date.now() - started);
      else if (!["unavailable", "source_only", "none"].includes(basis)) aiTime.add(Date.now() - started);
    }`);
s = s.replace('JSON.stringify(data, null, 2)', 'JSON.stringify({ ...data, setup_data: undefined }, null, 2)');
fs.writeFileSync('loadtest/followup.js', s);
console.log('Created instrumented followup.js');
