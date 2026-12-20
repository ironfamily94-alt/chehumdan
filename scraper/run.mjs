// 전체 수집 실행: node scraper/run.mjs
// 결과: docs/data/campaigns.json (웹사이트용), docs/ai.txt (AI에게 주는 용도)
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

main().catch((e) => { console.error(e); process.exit(1); });
