// SDU Helpdesk load test (k6): many students using the site at the same time.
// Each virtual student logs in once (setup) and then, again and again, does
// something a real student does, with 1-5 s of reading between actions:
//   70% browse (home, forum + a question, courses + a course card, maps, search, FAQ),
//   15% ask the AI chat (a stand-in AI answers in 1-3 s, see llm_stub.py),
//   15% write (an answer, a like, a follow), which also runs the AI moderation.
// One load level per run (TARGET students, default 100): ramp up in 90 s, hold
// 3 min, ramp down in 30 s; up to 190 s more for answers still in flight.
// run-levels.ps1 runs it at 100, 250 and 500. See README.md.
import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Trend, Rate } from "k6/metrics";

const BASE = __ENV.BASE || "http://web";
const TARGET = Number(__ENV.TARGET || 100);
const USERS = Number(__ENV.USERS || TARGET);
const PASSWORD = "LoadTest-2026!";

const chatCompleted = new Rate("chat_completed");
const aiCompleted = new Rate("ai_completed");
const outcomes = new Counter("chat_outcomes");
const statuses = new Counter("response_statuses");
const aiTime = new Trend("ai_answer_time", true);
const faqTime = new Trend("faq_answer_time", true);
const attempts = new Counter("action_attempts");
const chatAnswer = new Trend("chat_answer_time", true);
const rateLimited = new Counter("rate_limited");

export const options = {
  setupTimeout: "10m",
  scenarios: {
    students: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: "90s", target: TARGET },
        { duration: "3m", target: TARGET },
        { duration: "30s", target: 0 },
      ],
      gracefulRampDown: "190s",
      gracefulStop: "190s",
    },
  },
  thresholds: {
    chat_completed: ["rate>0.99"],
    ai_answer_time: ["p(95)<8000"],
    "http_req_duration{kind:chat}": ["p(95)<8000"],
    http_req_failed: ["rate<0.01"],
    "http_req_duration{kind:read}": ["p(95)<800"],
    "http_req_duration{kind:write}": ["p(95)<1500"],
    chat_answer_time: ["p(95)<8000"],
  },
  summaryTrendStats: ["avg", "med", "p(90)", "p(95)", "p(99)", "max"],
};

const QUESTIONS = [
  "What is ECTS?", "How is GPA calculated?", "Где библиотека?", "Как получить справку с места учёбы?",
  "Академиялық демалысты қалай рәсімдеймін?", "What happens if I miss 30% of classes?",
  "Какой процент плагиата допустим в Turnitin?", "How do I reset my Moodle password?",
  "Can I study abroad for one semester?", "Жатақханаға қалай тіркелемін?",
];
const ANSWERS = [
  "Load test answer: thanks, this helped me too.", "Load test answer: ask the Student Service Center, they know.",
  "Нагрузочный тест: у меня было так же, помогло обращение в ЦОП.", "Жүктеме сынағы: рахмет, пайдалы болды.",
];
const COURSES = ["CSS-331", "INF-381", "CSS-280", "MDE-153", "INF-347", "CSS-216", "MAT-101", "INF-317"];
const SEARCHES = ["dorm", "exam", "столовая", "library", "grant", "кітапхана", "retake", "gpa"];
const PLACES = "LIBRARY,SSC,RED_CANTEEN,MEDICAL";

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const think = () => sleep(1 + Math.random() * 4);

export function setup() {
  // Log every student in once (paced: the login limit allows 100 at once, then 5 a second).
  const tokens = [];
  for (let start = 1; start <= USERS; start += 10) {
    const batch = [];
    for (let i = start; i < start + 10 && i <= USERS; i++) {
      const email = `loadtest${String(i).padStart(3, "0")}@sdu.edu.kz`;
      batch.push(["POST", `${BASE}/api/login`, JSON.stringify({ email, password: PASSWORD }),
        { headers: { "Content-Type": "application/json" }, tags: { kind: "login", name: "login" } }]);
    }
    for (const res of http.batch(batch)) {
      if (res.status === 200) tokens.push(res.json("token"));
    }
    sleep(2);
  }
  if (tokens.length !== USERS) throw new Error("not all test students logged in; refusing to share accounts");
  const auth = { headers: { Authorization: `Bearer ${tokens[0]}` } };
  const feed = http.get(`${BASE}/api/feed?sort=new&page_size=50`, auth).json();
  const threads = (Array.isArray(feed) ? feed : feed.threads || feed.items || []).map((t) => t.id);
  if (!threads.length) throw new Error("no forum threads available");
  return { tokens, threads };
}

export default function (data) {
  const token = data.tokens[(__VU - 1) % data.tokens.length];
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const get = (url, name) => {
    const res = http.get(`${BASE}${url}`, { headers, tags: { kind: "read", name } });
    if (res.status === 429) rateLimited.add(1);
    statuses.add(1, { endpoint: name, status: String(res.status) });
    check(res, { [`${name} ok`]: (r) => r.status === 200 });
    return res;
  };
  const post = (url, body, name) => {
    const res = http.post(`${BASE}${url}`, body ? JSON.stringify(body) : null, { headers, tags: { kind: "write", name } });
    if (res.status === 429) rateLimited.add(1);
    statuses.add(1, { endpoint: name, status: String(res.status) });
    check(res, { [`${name} ok`]: (r) => r.status >= 200 && r.status < 300 });
    return res;
  };
  const thread = pick(data.threads);
  const r = Math.random();
  attempts.add(1, { kind: r < 0.70 ? "browse" : r < 0.85 ? "chat" : "write" });

  if (r < 0.25) {
    // Home page: what it loads.
    get("/api/me", "me");
    get("/api/feed?sort=top&page_size=20", "feed");
    get("/api/faq", "faq");
    get("/api/leaderboard?period=week", "leaderboard");
    get("/api/notifications/unread-count", "unread");
    get("/api/chat/status", "chat status");
  } else if (r < 0.42) {
    // Forum: the list, then a question with its answers.
    get("/api/feed?sort=new&page_size=20", "feed");
    get("/api/tags/trending?limit=12", "tags");
    think();
    get(`/api/threads/${thread}`, "thread");
  } else if (r < 0.54) {
    // Courses: the program, then a course card with its reviews.
    get("/api/me/program", "my program");
    get("/api/curriculum?program=10103&year=2024", "curriculum");
    think();
    const code = pick(COURSES);
    get(`/api/courses/${code}`, "course");
    get(`/api/courses/${code}/reviews?sort=new`, "reviews");
  } else if (r < 0.63) {
    // Maps: every point of the plans, and place photos.
    get("/api/map/points", "map points");
    get(`/api/map/photos?codes=${PLACES}`, "map photos");
  } else if (r < 0.70) {
    // Search and the FAQ page.
    get(`/api/search?q=${encodeURIComponent(pick(SEARCHES))}`, "search");
    get(`/api/threads/similar?q=${encodeURIComponent(pick(SEARCHES))}`, "similar");
  } else if (r < 0.85) {
    // The AI chat (streamed answer, read to the end).
    const started = Date.now();
    const res = http.post(`${BASE}/api/chat/ask/stream`, JSON.stringify({ question: pick(QUESTIONS) }),
      { headers, timeout: "190s", tags: { kind: "chat", name: "chat answer" } });
    if (res.status === 429) rateLimited.add(1);
    const ok = check(res, { "chat answered": (x) => x.status === 200 && String(x.body).includes('"type":"done"') });
    statuses.add(1, { endpoint: "chat answer", status: String(res.status) });
    chatCompleted.add(ok);
    let done;
    for (const line of String(res.body || "").split("\n")) {
      try { const ev = JSON.parse(line); if (ev.type === "done") done = ev; } catch (_) {}
    }
    const basis = done ? (done.basis || "unknown") : (res.status === 0 ? "transport_timeout" : "http_or_stream_error");
    outcomes.add(1, { basis });
    if (basis !== "faq") aiCompleted.add(ok && !["unavailable", "source_only", "none", "unknown"].includes(basis));
    if (ok) {
      chatAnswer.add(Date.now() - started);
      if (basis === "faq") faqTime.add(Date.now() - started);
      else if (!["unavailable", "source_only", "none"].includes(basis)) aiTime.add(Date.now() - started);
    }
  } else {
    // Writing: an answer (moderated by the AI), a like or a follow.
    const w = Math.random();
    if (w < 0.4) post(`/api/threads/${thread}/comments`, { body: pick(ANSWERS) }, "post answer");
    else if (w < 0.8) post(`/api/threads/${thread}/vote`, { value: 1 }, "like");
    else post(`/api/threads/${thread}/subscribe`, null, "follow");
  }
  think();
}

export function handleSummary(data) {
  return {
    "/results/summary.json": JSON.stringify({ ...data, setup_data: undefined }, null, 2),
    stdout: textSummary(data),
  };
}

// A short text summary (k6's own needs a remote import; this keeps the test offline).
function textSummary(data) {
  const m = data.metrics;
  const fmt = (v) => (v === undefined ? "-" : `${Math.round(v)} ms`);
  const lines = [
    `requests: ${m.http_reqs.values.count} (${m.http_reqs.values.rate.toFixed(1)}/s)`,
    `failed: ${(m.http_req_failed.values.rate * 100).toFixed(2)}%`,
    `all requests  p50 ${fmt(m.http_req_duration.values.med)}  p95 ${fmt(m.http_req_duration.values["p(95)"])}  max ${fmt(m.http_req_duration.values.max)}`,
  ];
  for (const kind of ["read", "write", "chat"]) {
    const t = m[`http_req_duration{kind:${kind}}`];
    if (t) lines.push(`${kind.padEnd(13)} p50 ${fmt(t.values.med)}  p95 ${fmt(t.values["p(95)"])}  max ${fmt(t.values.max)}`);
  }
  if (m.chat_answer_time) lines.push(`chat answer   p50 ${fmt(m.chat_answer_time.values.med)}  p95 ${fmt(m.chat_answer_time.values["p(95)"])}`);
  lines.push(`rate limited (429): ${m.rate_limited ? m.rate_limited.values.count : 0}`);
  lines.push(`max students at once: ${m.vus_max.values.max}`);
  return lines.join("\n") + "\n";
}
