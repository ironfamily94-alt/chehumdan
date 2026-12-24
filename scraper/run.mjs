// 전체 수집 실행: node scraper/run.mjs
// 결과: docs/data/campaigns.json (전체 보관용·다음 수집 때 비교용)
//       docs/data/summary.json + docs/data/r/지역코드.json (웹사이트용: 폰에서 빠르게 고른 지역만 받아요)
//       docs/ai.txt, docs/ai/*.txt (AI에게 주는 용도)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { SITES, LINK_SITES } from './sites.mjs';
import { parseDaysLeft, parseCounts, parseType, parseChannel, clean } from './lib.mjs';
import { extractRegion } from './region.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs', 'data', 'campaigns.json');
const AI_OUT = path.join(ROOT, 'docs', 'ai.txt');

// 한국 시간 기준 오늘 날짜
const kstNow = () => new Date(Date.now() + 9 * 3600 * 1000);
const ymd = (d) => d.toISOString().slice(0, 10);
const addDays = (n) => { const d = kstNow(); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };

function normalize(site, raw) {
  const all = `${raw.title} ${raw.offer} ${raw.text}`;
  const region = extractRegion(raw.title) || extractRegion(raw.offer);
  const type = parseType(raw.text, !!region);
  const parsed = parseDaysLeft(raw.text);
  const daysLeft = parsed == null ? null : Math.max(0, parsed + (site.daysOffset || 0));
  const { applicants, recruits } = parseCounts(raw.text);
  return {
    key: `${site.id}:${raw.id}`,
    source: site.id,
    sourceName: site.name,
    title: clean(raw.title),
    offer: clean(raw.offer).slice(0, 120),
    region: type === '방문형' && region ? region.label : null,
    sido: type === '방문형' && region ? region.sido : null,
    type,
    channel: parseChannel(all),
    daysLeft,
    deadline: daysLeft == null ? null : addDays(daysLeft),
    applicants,
    recruits,
    ratio: applicants != null && recruits ? Math.round((applicants / recruits) * 10) / 10 : null,
    url: /^https?:\/\//.test(raw.url || '') ? raw.url.replace(/\?search_keyword2=.*$/, '') : null, // http(s) 링크만 허용
  };
}

async function main() {
  const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : { items: [], sources: [] };
  const startedAt = new Date().toISOString();

  const results = await Promise.all(SITES.map(async (site) => {
    const t0 = Date.now();
    try {
      const raw = await site.collect();
      const items = raw.map((r) => normalize(site, r)).filter((it) => it.url && (it.daysLeft == null || it.daysLeft >= 0));
      console.log(`✅ ${site.name}: ${items.length}개 (${((Date.now() - t0) / 1000).toFixed(1)}초)`);
      return { site, items, ok: true };
    } catch (e) {
      console.log(`❌ ${site.name}: ${e.message}`);
      return { site, items: [], ok: false, error: e.message };
    }
  }));

  const sources = [];
  const items = [];
  for (const r of results) {
    const prevSrc = prev.sources.find((s) => s.id === r.site.id);
    let list = r.items, stale = false;
    // 이번에 실패했거나 0개면, 지난번 자료 중 마감 안 지난 것을 그대로 보여줘요
    if ((!r.ok || list.length === 0) && prevSrc) {
      const today = ymd(kstNow());
      list = prev.items.filter((it) => it.source === r.site.id && (!it.deadline || it.deadline >= today))
        .map((it) => ({ ...it, daysLeft: it.deadline ? Math.round((new Date(it.deadline) - new Date(today)) / 86400000) : null }));
      stale = true;
    }
    items.push(...list);
    sources.push({
      id: r.site.id, name: r.site.name, home: r.site.home, partial: !!r.site.partial,
      ok: r.ok && r.items.length > 0, count: list.length, stale,
      error: r.ok ? (r.items.length === 0 ? '가져온 글이 0개 (사이트 화면이 바뀌었을 수 있음)' : null) : r.error,
      lastSuccess: r.ok && r.items.length > 0 ? startedAt : prevSrc?.lastSuccess || null,
    });
  }

  // 처음 본 시각: 지난번에도 있던 글은 그대로, 새 글은 이번 시각 → 화면의 "최신 등록순"에 써요
  const seenBefore = new Map(prev.items.map((it) => [it.key, it.firstSeen || prev.updatedAt]));
  for (const it of items) it.firstSeen = seenBefore.get(it.key) || it.firstSeen || startedAt;
  items.sort((a, b) => (a.daysLeft ?? 999) - (b.daysLeft ?? 999));
  const data = { updatedAt: startedAt, total: items.length, sources, links: LINK_SITES, items };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(data));
  writeAiFiles(data);
  writeWebFiles(data);
  console.log(`\n총 ${items.length}개 저장 → ${path.relative(ROOT, OUT)}`);
}

// AI용 텍스트: ai.txt(안내 + 추천 100개 + 지역별 파일 주소), ai/지역코드.txt(지역별 전체)
const SIDO_CODE = { 서울: 'seoul', 경기: 'gyeonggi', 인천: 'incheon', 부산: 'busan', 대구: 'daegu', 대전: 'daejeon', 광주: 'gwangju', 울산: 'ulsan', 세종: 'sejong', 강원: 'gangwon', 충북: 'chungbuk', 충남: 'chungnam', 전북: 'jeonbuk', 전남: 'jeonnam', 경북: 'gyeongbuk', 경남: 'gyeongnam', 제주: 'jeju' };
const HEAD = '마감일 | 남은일 | 플랫폼 | 유형 | 지역 | 신청/모집 | 경쟁률 | 제목 | 제공내용 | 링크';
const line = (it) => [
  it.deadline || '-', it.daysLeft == null ? '-' : `D-${it.daysLeft}`, it.sourceName, it.type, it.region || '-',
  it.applicants != null ? `${it.applicants}/${it.recruits ?? '?'}` : (it.recruits ? `?/${it.recruits}` : '-'),
  it.ratio ?? '-', it.title, it.offer || '-', it.url,
].join(' | ');

function writeAiFiles(data) {
  const kst = new Date(new Date(data.updatedAt).getTime() + 9 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
  const dir = path.join(ROOT, 'docs', 'ai');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const groups = {};
  for (const it of data.items) {
    const code = it.sido ? SIDO_CODE[it.sido] : (it.type === '방문형' ? 'etc' : 'delivery');
    (groups[code] ??= []).push(it);
  }
  const names = { ...Object.fromEntries(Object.entries(SIDO_CODE).map(([k, v]) => [v, k])), delivery: '배송형·기자단(전국)', etc: '지역 미표시 방문형' };
  for (const [code, list] of Object.entries(groups)) {
    fs.writeFileSync(path.join(dir, code + '.txt'),
      [`# ${names[code]} 체험단 ${list.length}개 (업데이트 ${kst} 한국 시간, 마감 임박순)`, `# ${HEAD}`, '', ...list.map(line)].join('\n') + '\n');
  }
  // 추천: 신청자 수가 공개된 것 중 마감 7일 이내, 경쟁률 낮은 순
  const picks = data.items.filter((it) => it.ratio != null && it.daysLeft != null && it.daysLeft <= 7)
    .sort((a, b) => a.ratio - b.ratio || a.daysLeft - b.daysLeft).slice(0, 100);
  const out = [
    '# 체험단 모집 목록 (AI용 안내)',
    `# 업데이트: ${kst} (한국 시간), 전체 ${data.total}개, 플랫폼 ${data.sources.length}곳`,
    '# 경쟁률 = 신청자 ÷ 모집 인원. 낮을수록 선정 가능성이 높아요. "-"는 신청자 수를 공개하지 않는 플랫폼이에요.',
    '# 신청은 각 줄 끝의 링크(원래 사이트)에서 해요.',
    '',
    '## 지역별 전체 목록 (필요한 지역 파일을 열어 보세요)',
    ...Object.entries(groups).sort((a, b) => b[1].length - a[1].length).map(([code, list]) => `- ${names[code]}: ai/${code}.txt (${list.length}개)`),
    '',
    '## 추천 100개: 마감 7일 이내 + 경쟁률 낮은 순 (전국)',
    `# ${HEAD}`,
    ...picks.map(line),
  ];
  fs.writeFileSync(AI_OUT, out.join('\n') + '\n');
}

// ── 웹사이트용 작은 파일들 ──
// 폰에서 처음 열 때 전체(5MB 넘음)를 받으면 느려서, 요약(summary.json)만 먼저 받고
// 지역을 고르면 그 지역 파일(r/지역코드.json)만 받아요. 글 하나는 칸 이름 없이 배열로 줄여 저장해요:
// [글번호, 플랫폼번호, 제목, 제공내용, 지역, 유형번호, 채널번호, 마감일, 신청자, 모집인원, 링크(사이트 주소 뒤쪽만), 처음 본 시각(분)]
function writeWebFiles(data) {
  const dir = path.join(ROOT, 'docs', 'data', 'r');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const srcIdx = new Map(data.sources.map((s, i) => [s.id, i]));
  const types = [...new Set(data.items.map((it) => it.type || ''))];
  const channels = [...new Set(data.items.map((it) => it.channel || ''))];
  const today = ymd(kstNow());
  const left = (it) => (it.deadline ? Math.round((Date.parse(it.deadline) - Date.parse(today)) / 86400000) : null);
  const row = (it) => {
    const home = data.sources[srcIdx.get(it.source)]?.home || '';
    const url = home && it.url.startsWith(home + '/') ? it.url.slice(home.length) : it.url;
    return [it.key.slice(it.source.length + 1), srcIdx.get(it.source), it.title, it.offer || '', it.region || '',
      types.indexOf(it.type || ''), channels.indexOf(it.channel || ''), it.deadline || '', it.applicants ?? null, it.recruits ?? null,
      url, it.firstSeen ? Math.round(Date.parse(it.firstSeen) / 60000) : 0];
  };
  const ver = Date.now().toString(36); // 이 번호가 바뀌면 폰이 새 파일을 받아요 (같으면 저장해 둔 걸 써요)
  const groups = new Map();
  for (const it of data.items) {
    // 배송형·기자단은 지역이 없어서 따로 묶어요 (화면의 배송형·기자단 탭이 이 파일만 받아요)
    const [code, name] = it.type === '배송형' ? ['ship', '배송형'] : it.type === '기자단' ? ['press', '기자단']
      : it.sido ? [SIDO_CODE[it.sido], it.sido] : ['nation', '지역 미표시'];
    if (!groups.has(code)) groups.set(code, { name, list: [] });
    groups.get(code).list.push(it);
  }
  const under = (it) => it.applicants != null && it.recruits && it.applicants < it.recruits;
  const soon = (it) => { const n = left(it); return n != null && n >= 0 && n <= 3; };
  const regions = [];
  for (const [code, g] of groups) {
    fs.writeFileSync(path.join(dir, code + '.json'), JSON.stringify({ ver, rows: g.list.map(row) }));
    const gu = {};
    for (const it of g.list) {
      const p = String(it.region || '').split(' ');
      if (p[1]) { const name = p[1].length === 1 ? p[1] + '구' : p[1]; gu[name] = (gu[name] || 0) + 1; }
    }
    const src = {};
    for (const it of g.list) src[it.source] = (src[it.source] || 0) + 1;
    regions.push({ name: g.name, code, src, n: g.list.length, under: g.list.filter(under).length, soon: g.list.filter(soon).length, gu });
  }
  // 첫 화면 추천: 마감 3일 이내 + 경쟁률 1.5 이하, 전국에서 12개 (지역 이름을 끝에 붙여요)
  const picks = data.items.filter((it) => it.type === '방문형' && soon(it) && it.ratio != null && it.ratio <= 1.5)
    .sort((a, b) => a.ratio - b.ratio || left(a) - left(b)).slice(0, 12)
    .map((it) => [...row(it), it.sido || '']);
  const summary = {
    v: 1, ver, updatedAt: data.updatedAt, total: data.total, types, channels, links: data.links,
    sources: data.sources.map(({ id, name, home, partial, ok, count, stale }) => ({ id, name, home, partial, ok, count, stale })),
    regions, picks,
  };
  fs.writeFileSync(path.join(ROOT, 'docs', 'data', 'summary.json'), JSON.stringify(summary));
}

// 수집 없이 웹사이트용 파일만 다시 만들기: node scraper/run.mjs --web-only
if (process.argv.includes('--web-only')) {
  const data = JSON.parse(fs.readFileSync(OUT, 'utf8'));
  writeWebFiles(data);
  console.log('웹사이트용 파일만 다시 만들었어요');
} else {
  main().catch((e) => { console.error(e); process.exit(1); });
}
