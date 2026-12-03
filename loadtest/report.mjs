// Offline, dependency-free analysis. Never includes setup_data (login tokens).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
const root = path.resolve('loadtest/results');
const out = path.join(root, 'demo');
fs.mkdirSync(out, {recursive:true});
const read = p => fs.readFileSync(p,'utf8').replace(/^\uFEFF/,'');
const json = p => JSON.parse(read(p));
const esc = s => String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const quant = (a,p) => { if(!a.length)return null; const b=[...a].sort((x,y)=>x-y), i=(b.length-1)*p, l=Math.floor(i); return b[l]+(b[Math.ceil(i)]-b[l])*(i-l); };
const stats = a => ({n:a.length,median:quant(a,.5),p95:quant(a,.95),max:a.length?Math.max(...a):null});
const fmt = n => n == null ? '—' : Number(n).toLocaleString('en',{maximumFractionDigits:1});
const csv = (p) => read(p).trim().split(/\r?\n/).slice(1).map(l=>l.split(','));
function resources(dir,legacy=false) {
  const rows=csv(path.join(dir,'resources.csv')).map(r=>{
    if(legacy) return {t:+r[0],name:r[1],cpu:+r[2],mem:+r[3]};
    const m=r[4].match(/([\d.]+)([GMK]iB|B)/);
    return {t:+r[1],name:r[2].replace('sdu_ai_helpdesk-',''),cpu:+r[3],mem:m?+m[1]*({GiB:1024,MiB:1,KiB:1/1024,B:1/1048576}[m[2]]):0};
  }).filter(r=>!legacy||r.t<=440);
  const by={}; for(const r of rows) (by[r.name]??=[]).push(r);
  const mem={}; const cpu={}; for(const [n,a] of Object.entries(by)){mem[n]=Math.max(...a.map(r=>r.mem));cpu[n]=Math.max(...a.map(r=>r.cpu));}
  const db=csv(path.join(dir,'db.csv')).map(r=>legacy?{t:+r[0],connections:+r[1],active:+r[2]}:{t:+r[1],connections:+r[2],active:+r[3]}).filter(r=>!legacy||r.t<=440);
  return {rows,mem,cpu,db,maxConnections:Math.max(...db.map(r=>r.connections))};
}
const baseline=json(path.join(root,'summary.json')); delete baseline.setup_data;
fs.writeFileSync(path.join(out,'baseline-summary.json'),JSON.stringify(baseline,null,2));
const runs=[{name:'Original baseline · 60s client timeout',id:'baseline',s:baseline,r:resources(root,true),endpoints:[],buckets:[],outcomes:{}}];
for(const dirName of fs.readdirSync(root).filter(n=>n.startsWith('followup-'))){
 const dir=path.join(root,dirName); if(!fs.existsSync(path.join(dir,'summary.json')))continue;
 const s=json(path.join(dir,'summary.json'));delete s.setup_data;
 fs.writeFileSync(path.join(out,`${dirName}-summary.json`),JSON.stringify(s,null,2));
 const eps={},outs={},bks={},actions={};let origin=Infinity; const durations=[];const vu=[];let completed={yes:0,no:0};
 const input=fs.createReadStream(path.join(dir,'requests.json.gz')).pipe(zlib.createGunzip());
 for await(const line of readline.createInterface({input,crlfDelay:Infinity})) {
  const p=JSON.parse(line);if(p.type!=='Point')continue; const d=p.data,tags=d.tags||{},time=Date.parse(d.time);
  if(p.metric==='http_req_duration'&&tags.scenario==='students'){
   origin=Math.min(origin,time-d.value);
   durations.push({time,start:time-d.value,value:d.value,name:tags.name,kind:tags.kind,status:tags.status});
   const ep=eps[tags.name]??={name:tags.name,kind:tags.kind,total:0,failed:0,latencies:[],statuses:{}};
   ep.total++;ep.failed+=!(+tags.status>=200&&+tags.status<400);ep.latencies.push(d.value);ep.statuses[tags.status]=(ep.statuses[tags.status]||0)+1;
  }
  if(p.metric==='chat_outcomes')outs[tags.basis]=(outs[tags.basis]||0)+d.value;
  if(p.metric==='chat_completed')completed[d.value?'yes':'no']++;
  if(p.metric==='action_attempts')actions[tags.kind]=(actions[tags.kind]||0)+d.value;
  if(p.metric==='vus')vu.push({time,value:d.value});
 }
 for(const d of durations){ const idx=Math.floor((d.start-origin)/30000); const b=bks[idx]??={t:idx*30,n:0,fail:0,read:[],write:[],chat:[]};b.n++;b.fail+=!(+d.status>=200&&+d.status<400);if(b[d.kind])b[d.kind].push(d.value);}
 const buckets=Object.values(bks).sort((a,b)=>a.t-b.t).map(b=>({seconds:b.t,requestStartsPerSecond:b.n/30,httpFailurePct:100*b.fail/b.n,readP95:quant(b.read,.95),writeP95:quant(b.write,.95),chatP95:quant(b.chat,.95),vus:Math.max(0,...vu.filter(v=>v.time>=origin+b.t*1000&&v.time<origin+(b.t+30)*1000).map(v=>v.value))}));
 const endpoints=Object.values(eps).map(e=>({...e,...stats(e.latencies),latencies:undefined}));
 const r=resources(dir);
 const logs=fs.existsSync(path.join(dir,'container-logs.txt'))?read(path.join(dir,'container-logs.txt')):'';
 const logCounts={earlyChatEnds:(logs.match(/chat stream ended early/g)||[]).length,moderationUnavailable:(logs.match(/reason=moderation_unavailable/g)||[]).length,tracebacks:(logs.match(/Traceback \(most recent call last\)/g)||[]).length};
 const run={name:'Follow-up · 190s client timeout',id:dirName,s,r,endpoints,buckets,outcomes:outs,completed,actions,logCounts,originUtc:new Date(origin).toISOString()};runs.push(run);
 fs.writeFileSync(path.join(out,`${dirName}-endpoints.csv`),'endpoint,kind,requests,http_failures,median_ms,p95_ms,max_ms\n'+endpoints.map(e=>[e.name,e.kind,e.total,e.failed,e.median,e.p95,e.max].join(',')).join('\n'));
 fs.writeFileSync(path.join(out,`${dirName}-timeline.csv`),Object.keys(buckets[0]||{}).join(',')+'\n'+buckets.map(b=>Object.values(b).join(',')).join('\n'));
}
let chartPrefix='baseline';
function chart(title, xs, series, yLabel, caption) {
 const values=series.flatMap(s=>s.data.filter(v=>v!=null)); if(!values.length)return '';
 const max=Math.max(1,...values)*1.08,W=900,H=250,L=70,R=20,T=20,B=45;
 const x=i=>L+(Number(xs[i])-Number(xs[0]))*(W-L-R)/Math.max(1,Number(xs.at(-1))-Number(xs[0])), y=v=>H-B-v/max*(H-B-T);
 const colors=['#176b89','#c55235','#666','#807541'];
 let svg=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}"><title>${esc(title)}</title>`;
 for(let i=0;i<=4;i++){let v=max*i/4;svg+=`<path d="M${L} ${y(v)}H${W-R}" stroke="#ddd"/><text x="${L-8}" y="${y(v)+4}" text-anchor="end">${fmt(v)}</text>`;}
 svg+=`<text x="18" y="${H/2}" transform="rotate(-90 18 ${H/2})" text-anchor="middle">${esc(yLabel)}</text>`;
 for(let i=0;i<xs.length;i+=Math.max(1,Math.ceil(xs.length/10)))svg+=`<text x="${x(i)}" y="${H-26}" text-anchor="middle">${esc(xs[i])}</text>`;
 svg+=`<text x="${W/2}" y="${H-5}" text-anchor="middle">Elapsed time (seconds)</text>`;
 series.forEach((s,j)=>{let d='';s.data.forEach((v,i)=>{if(v==null){d+=' ';return;} d+=`${i===0||s.data[i-1]==null?'M':'L'}${x(i)},${y(v)} `;});svg+=`<path d="${d}" fill="none" stroke="${colors[j%4]}" stroke-width="2.5"/>`;});svg+='</svg>';
 const graphFile=`${chartPrefix}-${title.toLowerCase().replace(/[^a-z0-9]+/g,'-')}.svg`;
 // Standalone SVG includes its title, legend and caption for use in demo slides.
 const header=`<text x="70" y="24" font-size="16">${esc(title)}</text><text x="70" y="48" font-size="11">${series.map(s=>esc(s.name)).join(' / ')}</text>`;
 fs.writeFileSync(path.join(out,graphFile),`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 350" style="font:11px system-ui;background:white"><rect width="900" height="350" fill="white"/>${header}<g transform="translate(0 60)">${svg.replace(/^<svg[^>]*>/,'').replace(/<\/svg>$/,'')}</g><text x="70" y="340" font-size="9">${esc(caption)}</text></svg>`);
 return `<section><h3>${esc(title)}</h3><p class="legend">${series.map((s,j)=>`<span style="color:${colors[j%4]}">${esc(s.name)}</span>`).join(' · ')}</p>${svg}<p class="caption">${esc(caption)}</p></section>`;
}
const metric=(r,n,key='p(95)')=>r.s.metrics[n]?.values[key];
let body=`<p class="eyebrow">SDU Helpdesk · Sprint 7 · Story 20 · Local performance evidence</p><h1>Browsing stayed responsive.<br>AI chat reached its queue limit.</h1><p class="lead">Two local tests, preserved measurements, and an honest capacity boundary for the demo. This measures nginx, Go, PostgreSQL and AI retrieval with a delayed stand-in language model.</p><div class="notice"><b>Scope:</b> laptop Docker, per-container CPU caps (up to 7 CPUs across the main services), 3.625 GiB total main-service memory limits; stub and load generator are additional. This is <b>not a shared 2-vCPU Azure B2s benchmark</b>. No live-server capacity or Gemini quota claim follows from these runs.</div>`;
for(const r of runs){
 chartPrefix=r.id;
 const m=r.s.metrics,req=m.http_reqs.values.count,fail=m.http_req_failed.values.rate*100;
 body+=`<article><h2>${esc(r.name)}</h2><p class="caption">${esc(r.id)} · ${r.originUtc||'Baseline started 2026-12-02 around 20:27 UTC; see k6 output for exact timestamps'} · 70% browse / 15% chat / 15% writes selected per action; 1–5s think time.</p><div class="stats"><div><strong>${fmt(req)}</strong>HTTP requests, including setup</div><div><strong>${fail.toFixed(3)}%</strong>HTTP failures</div><div><strong>${fmt(metric(r,'http_req_duration{kind:read}'))} ms</strong>Read API p95</div><div><strong>${fmt(metric(r,'http_req_duration{kind:write}'))} ms</strong>Write API p95</div></div>`;
 const chk=r.s.root_group.checks.find(c=>c.name==='chat answered');
 body+=`<p><b>Chat stream completion:</b> ${chk?.passes||0} passed / ${(chk?.passes||0)+(chk?.fails||0)} checked responses. Completed-chat p95: ${fmt(metric(r,'chat_answer_time')/1000)} s. This percentile excludes failed and interrupted chat requests and mixes instant FAQ replies with AI answers. A completed stream can contain a no-answer response or a source-only fallback.</p>`;
 if(r.endpoints.length){
  body+=`<p><b>Final chat outcomes:</b> ${Object.entries(r.outcomes).map(([k,v])=>`${esc(k)}: ${v}`).join(' · ')}. <b>Answered AI replies p95:</b> ${fmt(metric(r,'ai_answer_time')/1000)} s (general/retrieved replies; excludes FAQ, no-answer and outage fallbacks). The stub's content is synthetic: these counts do not evaluate answer quality.</p>`;
  body+='<p><b>Threshold results:</b> '+Object.entries(r.s.metrics).filter(([,m])=>m.thresholds).flatMap(([name,m])=>Object.entries(m.thresholds).map(([condition,v])=>`${esc(name)} ${esc(condition)}: <b>${v.ok?'PASS':'FAIL'}</b>`)).join(' · ')+'</p>';
  const bs=r.buckets,xs=bs.map(b=>b.seconds);
  body+=chart('Active simulated students',xs,[{name:'Observed active VUs (maximum in each 30s bucket)',data:bs.map(b=>b.vus)}],'Students','Source: k6 raw vus points; elapsed time begins with first workload request.');
  body+=chart('Request arrival rate',xs,[{name:'HTTP requests started per second (30s average)',data:bs.map(b=>b.requestStartsPerSecond)}],'Requests / second','Source: k6 raw request completion time minus measured request duration; includes all workload endpoints, excludes setup.');
  body+=chart('Read and write response latency',xs,[{name:'Read p95',data:bs.map(b=>b.readP95)},{name:'Write p95',data:bs.map(b=>b.writeP95)}],'Latency (ms)','Source: k6 http_req_duration; assigned to request-start buckets, p95 by linear interpolation; empty buckets are gaps.');
  body+=chart('Chat response latency, including HTTP failures',xs,[{name:'Chat p95',data:bs.map(b=>b.chatP95)}],'Latency (ms)','Source: k6 http_req_duration for chat; full response duration, not time to first token.');
  body+=chart('HTTP failure rate by request start',xs,[{name:'HTTP failures',data:bs.map(b=>b.httpFailurePct)}],'Failed requests (%)','Source: k6 request status outside 200–399, including transport status 0; stream-level failure can also occur with HTTP 200.');
  body+='<h3>Endpoint evidence</h3><div class="scroll"><table><thead><tr><th>Endpoint</th><th>Requests</th><th>HTTP failures</th><th>Median ms</th><th>p95 ms</th><th>Max ms</th></tr></thead><tbody>'+r.endpoints.map(e=>`<tr><td>${esc(e.name)}</td><td>${e.total}</td><td>${e.failed}</td><td>${fmt(e.median)}</td><td>${fmt(e.p95)}</td><td>${fmt(e.max)}</td></tr>`).join('')+'</tbody></table></div>';
  body+=`<p class="caption">Post-run log counts (test time window): early chat endings ${r.logCounts.earlyChatEnds}; moderation-unavailable decisions ${r.logCounts.moderationUnavailable}; Python tracebacks ${r.logCounts.tracebacks}. These count log events, not unique users.</p>`;
 }
 const rows=r.r.rows;const times=[...new Set(rows.map(a=>a.t))];const names=Object.keys(r.r.cpu).filter(n=>n!=='llmstub-1');
 body+=chart('Container CPU usage',times,names.map(n=>({name:n,data:times.map(t=>rows.find(a=>a.t===t&&a.name===n)?.cpu??null)})),'CPU (%; 100% = one core)','Source: docker stats; sampled roughly every 3–5s including command overhead. Main containers can collectively exceed 200%.');
 body+=chart('Container memory usage',times,names.map(n=>({name:n,data:times.map(t=>rows.find(a=>a.t===t&&a.name===n)?.mem??null)})),'Memory (MiB)','Source: docker stats memory usage, converted from GiB/MiB; not the host’s total memory.');
 body+=chart('PostgreSQL connection count',r.r.db.map(d=>d.t),[{name:'All database connections',data:r.r.db.map(d=>d.connections)},{name:'Active queries (includes monitor)',data:r.r.db.map(d=>d.active)}],'Connections','Source: pg_stat_activity for campus_forum; includes monitoring and background listeners, not just the app pool.');
 body+=`<p><b>Peak observed connections:</b> ${r.r.maxConnections}. <b>Peak memory by container:</b> ${Object.entries(r.r.mem).map(([n,v])=>`${esc(n)} ${fmt(v)} MiB`).join(' · ')}.</p>${r.id==='baseline'?'<p class="caption">Baseline resource plots show only the first 440 monitor seconds, approximately covering setup and the original run. Its inherited monitor continued running afterward; all original rows remain in the raw CSV. Monitor time is not precisely synchronized with k6.</p>':''}</article>`;
}
fs.copyFileSync(path.join(root,'k6-report.html'),path.join(out,'baseline-k6.html'));
for(const r of runs.filter(r=>r.id!=='baseline'))fs.copyFileSync(path.join(root,r.id,'k6-report.html'),path.join(out,`${r.id}-k6.html`));
for(const r of runs.filter(r=>r.id!=='baseline')){
 const dir=path.join(root,r.id);
 for(const n of ['manifest.json','containers-before.txt','containers-after.txt','host.txt','exit-code.txt','database-after.txt','database-cleaned.txt','cleanup-output.txt'])if(fs.existsSync(path.join(dir,n)))fs.copyFileSync(path.join(dir,n),path.join(out,`${r.id}-${n}`));
 if(fs.existsSync(path.join(dir,'database-cleaned.txt')))body+='<p class="notice"><b>Local test cleanup:</b> all 200 generated accounts were removed. Remaining original data: 27 comments, 35 votes and 35 subscriptions; no inconsistent question or comment scores. Aggregate AI-call counters retain test activity because they have no per-account attribution. All measured evidence remains saved.</p>';
}
body+=`<article><h2>What to say at the demo</h2><ol><li>“We tested 200 concurrent simulated students locally, using realistic pauses and a mix of browsing, chat and writes.”</li><li>“The normal website APIs stayed responsive in the original stress run: read p95 14 ms, write p95 89 ms. Those are local API timings, not page rendering or internet latency.”</li><li>“AI chat is our capacity boundary. The original test completed 437 of 783 checked chat responses; 346 failed and 77 overall iterations were interrupted at ramp-down.”</li><li>“We recorded raw requests, CPU, memory, database connections, outcomes and logs. The follow-up uses a longer timeout to expose queue behavior.”</li><li>“Next: bound the AI queue, improve overload feedback, and measure on the actual server with explicit permission.”</li></ol><h3>Interpretation limits</h3><p>The language model is a local stand-in: chat delay 1–3s, moderation 0.3–0.8s, always allowing posts. This validates neither real model quality nor Gemini rate limits. k6 drives JSON APIs; it does not render 200 browsers, fetch every static asset, open live SSE connections or upload photos. The action proportions are random selection probabilities, not concurrent-user shares. These short closed-loop ramps are stress tests, not a long stability certification. Later requests can queue and closed-loop throughput can fall. Both runs reuse the local dataset and accounts; the second run begins with the first run’s writes present. No application feature code was changed.</p><h3>Evidence files</h3><p><a href="baseline-k6.html">Original k6 interactive HTML report</a> · <a href="baseline-summary.json">Sanitized baseline summary</a> · <a href="analysis.json">Structured analysis</a></p>${runs.filter(r=>r.id!=='baseline').map(r=>`<p><a href="${r.id}-k6.html">Follow-up k6 report</a> · <a href="${r.id}-endpoints.csv">Endpoint CSV</a> · <a href="${r.id}-timeline.csv">Timeline CSV</a></p>`).join('')}<h3>Original run screenshots</h3><p>Captured by Claude during the original run; retained as supporting evidence, not new measurements.</p>${['k6-live-ramp.png','k6-live-peak.png','site-under-load.png'].map(n=>{const p=path.resolve('.playwright-mcp/audit',n);if(!fs.existsSync(p))return '';fs.copyFileSync(p,path.join(out,n));return `<figure><img src="${n}" alt="${esc(n)}"><figcaption>${esc(n)}</figcaption></figure>`;}).join('')}</article>`;
const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sprint 7 · SDU Helpdesk load test</title><style>body{font:16px/1.6 system-ui,sans-serif;color:#18252b;background:#f5f6f5;margin:0}main{max-width:1080px;margin:auto;padding:40px 24px}h1{font-size:38px;line-height:1.16;max-width:900px}h2{font-size:25px;margin-top:0}h3{font-size:18px;margin-bottom:4px}.eyebrow,.caption,figcaption{font-size:13px;color:#59666c}.eyebrow{text-transform:uppercase;letter-spacing:.1em}.lead{font-size:19px;max-width:900px}.notice{border-left:4px solid #c55235;padding:16px 20px;background:#fff}article{background:white;margin-top:28px;padding:26px}.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:20px;border-block:1px solid #ddd;padding:20px 0;margin:20px 0}.stats strong{display:block;font-size:29px;color:#176b89}.stats div{font-size:13px}section{margin:32px 0}svg{width:100%;font:11px system-ui}.legend{font-size:13px;margin:0}table{border-collapse:collapse;width:100%;font-size:14px}th,td{padding:9px;border-bottom:1px solid #ddd;text-align:right}th:first-child,td:first-child{text-align:left}.scroll{overflow:auto}a{color:#176b89}img{max-width:100%;border:1px solid #ddd}figure{margin:24px 0}@media(max-width:650px){.stats{grid-template-columns:1fr 1fr}h1{font-size:29px}main{padding:20px 12px}article{padding:16px}}@media print{article{break-before:page}section{break-inside:avoid}body{background:white}main{padding:0}.notice{border:1px solid}}</style></head><body><main>${body}</main></body></html>`;
fs.writeFileSync(path.join(out,'index.html'),html);
fs.writeFileSync(path.join(out,'analysis.json'),JSON.stringify(runs.map(({s,r,...v})=>({...v,metrics:s.metrics,resources:r})),null,2));
console.log(JSON.stringify(runs.map(r=>({run:r.id,requests:r.s.metrics.http_reqs.values.count,httpFailurePct:r.s.metrics.http_req_failed.values.rate*100,readP95:metric(r,'http_req_duration{kind:read}'),writeP95:metric(r,'http_req_duration{kind:write}'),outcomes:r.outcomes,peakConnections:r.r.maxConnections})),null,2));
console.log('Report: '+path.join(out,'index.html'));

