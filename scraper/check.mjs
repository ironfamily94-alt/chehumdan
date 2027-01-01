// 오류 검사기: node scraper/check.mjs
// 수집 결과를 검사하고 docs/data/health.json 에 결과를 남겨요. 심각한 문제가 있으면 실패(exit 1)로 끝나요.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { SITES } from './sites.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'docs', 'data', 'campaigns.json');
const HEALTH = path.join(ROOT, 'docs', 'data', 'health.json');

// 사이트별 "이 정도는 나와야 정상" 최소 개수 (첫 수집 결과의 약 1/3)
const MIN_COUNT = { reviewnote: 5, seoulouba: 10, reviewplace: 5, storyn: 3, modublog: 10, dinnerqueen: 3000, tqueens: 40, bqueens: 40, gangnam: 1200, cometoplay: 100, odiya: 150, '4blog': 120, ringble: 10, cloudreview: 400, gaboja: 5, mrblog: 10 };

const d = JSON.parse(fs.readFileSync(DATA, 'utf8'));
const problems = []; // { level: 'error'|'warn', site, msg }
const add = (level, site, msg) => problems.push({ level, site, msg });

// 1) 사이트별 개수·실패 여부
for (const s of d.sources) {
  if (!s.ok) add('error', s.name, s.error || '수집 실패');
  else if (s.count < (MIN_COUNT[s.id] ?? 1)) add('warn', s.name, `글 수가 평소보다 적어요 (${s.count}개, 기준 ${MIN_COUNT[s.id]}개)`);
  if (s.stale) add('warn', s.name, '이번 수집 실패로 지난번 자료를 보여주는 중');
}
for (const site of SITES) if (!d.sources.find((s) => s.id === site.id)) add('error', site.name, '결과에 사이트가 없어요');

// 2) 글 하나하나 검사
const seen = new Set();
const bad = {};
for (const it of d.items) {
  const site = SITES.find((s) => s.id === it.source);
  const why = [];
  if (!it.title || it.title.length < 2) why.push('제목 없음');
  if (/^D'?-?day$|^배송형$|^방문형$/i.test(it.title)) why.push('제목이 이상함');
  if (!it.url || !/^https?:\/\//.test(it.url)) why.push('링크 없음');
  else if (site && new URL(it.url).hostname.replace(/^www\./, '') !== new URL(site.home).hostname.replace(/^www\./, '') &&
    !(site.id === 'tqueens' && /dinnerqueen\.net$/.test(new URL(it.url).hostname))) why.push('다른 사이트 링크');
  if (it.daysLeft != null && (it.daysLeft < 0 || it.daysLeft > 400)) why.push(`남은 날짜 이상(${it.daysLeft})`);
  if (it.applicants != null && it.applicants < 0) why.push('신청자 수 이상');
  if (it.type === '방문형' && !it.region) why.push('지역 못 찾음');
  if (seen.has(it.key)) why.push('중복');
  seen.add(it.key);
  for (const w of why) (bad[it.source] ??= {})[w] = ((bad[it.source] ??= {})[w] || 0) + 1;
}
for (const [src, counts] of Object.entries(bad)) {
  const name = SITES.find((s) => s.id === src)?.name || src;
  const total = d.items.filter((i) => i.source === src).length;
  for (const [w, n] of Object.entries(counts)) {
    const ratio = n / total;
    // 지역 못 찾음은 10% 넘을 때만, 나머지는 5% 넘으면 오류로 봐요
    const limit = w === '지역 못 찾음' ? 0.1 : 0.05;
    if (ratio > limit) add(w === '지역 못 찾음' ? 'warn' : 'error', name, `${w}: ${n}개 (${Math.round(ratio * 100)}%)`);
  }
}

// 3) 전체
if (d.total < 4000) add('error', '전체', `전체 글이 너무 적어요 (${d.total}개)`);
const ageH = (Date.now() - new Date(d.updatedAt)) / 3600000;
if (ageH > 30) add('warn', '전체', `마지막 업데이트가 ${Math.round(ageH)}시간 전이에요`);

const errors = problems.filter((p) => p.level === 'error');
const health = { checkedAt: new Date().toISOString(), ok: errors.length === 0, problems };
fs.writeFileSync(HEALTH, JSON.stringify(health, null, 1));

console.log(`검사 결과: ${health.ok ? '✅ 정상' : '❌ 문제 있음'} (전체 ${d.total}개)`);
for (const s of d.sources) console.log(`  ${s.ok ? '✅' : '❌'} ${s.name.padEnd(8)} ${String(s.count).padStart(5)}개${s.partial ? ' (일부만)' : ''}`);
for (const p of problems) console.log(`  ${p.level === 'error' ? '❌' : '⚠️'} [${p.site}] ${p.msg}`);
process.exit(health.ok ? 0 : 1);
