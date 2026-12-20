// 수집기 공통 도구: 예의 있게 페이지 가져오기, 허용 규칙(robots.txt) 지키기, 카드 글자 해석
import { load } from 'cheerio';

export const USER_AGENT =
  'Mozilla/5.0 (compatible; ChehumdanFinder/1.0; region search for campaign listings; respects robots.txt)';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- robots.txt ----------
const robotsCache = new Map();
async function getRules(origin) {
  if (robotsCache.has(origin)) return robotsCache.get(origin);
  let rules = [];
  try {
    const res = await fetch(origin + '/robots.txt', { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(15000) });
    if (res.ok) {
      const txt = await res.text();
      if (!/<html/i.test(txt)) rules = parseRobots(txt);
    }
  } catch { /* robots.txt 없으면 모두 허용으로 봐요 */ }
  robotsCache.set(origin, rules);
  return rules;
}
function parseRobots(txt) {
  // "User-agent: *" 묶음의 규칙만 사용
  const groups = [];
  let cur = null, lastWasAgent = false;
  for (let line of txt.split(/\r?\n/)) {
    line = line.replace(/#.*/, '').trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2].trim();
    if (key === 'user-agent') {
      if (!lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (cur && (key === 'allow' || key === 'disallow')) cur.rules.push({ allow: key === 'allow', path: val });
    }
  }
  return groups.filter((g) => g.agents.includes('*')).flatMap((g) => g.rules);
}
function toRegex(path) {
  const end = path.endsWith('$');
  const body = (end ? path.slice(0, -1) : path).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp('^' + body + (end ? '$' : ''));
}
export async function isAllowed(url) {
  const u = new URL(url);
  const rules = await getRules(u.origin);
  const target = decodeURI(u.pathname) + u.search;
  let best = null;
  for (const r of rules) {
    if (r.path === '') continue; // "Disallow:" 빈 값 = 모두 허용
    if (toRegex(r.path).test(target) || toRegex(r.path).test(u.pathname + u.search)) {
      if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
    }
  }
  return !best || best.allow;
}

// ---------- 페이지 가져오기 ----------
export async function fetchHtml(url, { tries = 3, timeout = 60000 } = {}) {
  if (!(await isAllowed(url))) throw new Error(`사이트 규칙상 수집 금지 주소: ${url}`);
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'ko-KR,ko;q=0.9' }, signal: AbortSignal.timeout(timeout) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      lastErr = e;
      await sleep(2000 * (i + 1));
    }
  }
  throw new Error(`${url} 가져오기 실패: ${lastErr?.message}`);
}
export async function fetchDoc(url, opts) {
  return load(await fetchHtml(url, opts));
}

/** 링크 모양(정규식)으로 모집글 카드를 찾아요. 카드 = 그 링크 하나만 품은 가장 큰 상자 */
export function findCards($, linkRe) {
  const key = (a) => ($(a).attr('href') || '').match(linkRe)?.[1];
  const out = [];
  const seen = new Set();
  $('a[href]').each((_, a) => {
    const id = key(a);
    if (!id || seen.has(id)) return;
    seen.add(id);
    let el = $(a);
    while (el.parent().length && el.parent()[0].type === 'tag') {
      const p = el.parent();
      const ids = new Set(p.find('a[href]').toArray().map(key).filter(Boolean));
      if (ids.size > 1) break;
      el = p;
    }
    out.push({ id, href: $(a).attr('href'), card: el });
  });
  return out;
}

export const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
const toInt = (s) => (s == null ? null : parseInt(String(s).replace(/,/g, ''), 10));

/** 남은 날짜(일) 찾기 */
export function parseDaysLeft(text) {
  const t = clean(text);
  if (/오늘\s*마감|D\s*-\s*day(?!\s*\d)|D-0\b/i.test(t)) return 0;
  if (/하루\s*전|내일\s*마감/.test(t)) return 1;
  let m = t.match(/D\s*-\s*day\s*(\d+)/i) || t.match(/D\s*-\s*(\d+)/i) || t.match(/(\d+)\s*일\s*(남음|남았)/);
  return m ? toInt(m[1]) : null;
}

/** 신청자 수 / 모집 인원 찾기 */
export function parseCounts(text) {
  const t = clean(text);
  let applicants = null, recruits = null, m;
  if ((m = t.match(/신청\s*([\d,]+)\s*명?\s*\/\s*(?:모집\s*)?([\d,]+)/))) { applicants = toInt(m[1]); recruits = toInt(m[2]); }
  else if ((m = t.match(/([\d,]+)\s*명\s*신청\s*([\d,]+)\s*명\s*모집/))) { applicants = toInt(m[1]); recruits = toInt(m[2]); }
  else {
    if ((m = t.match(/([\d,]+)\s*인\s*참여/))) applicants = toInt(m[1]);
    if ((m = t.match(/모집\s*([\d,]+)\s*명/) || t.match(/([\d,]+)\s*(?:인|명)\s*모집/))) recruits = toInt(m[1]);
  }
  return { applicants, recruits };
}

/** 방문형 / 배송형 / 기자단 등 */
export function parseType(text, hasRegion) {
  const t = clean(text);
  if (/방문/.test(t)) return '방문형';
  if (/배송|택배|구매평|구매형/.test(t)) return '배송형';
  if (/기자단/.test(t)) return '기자단';
  return hasRegion ? '방문형' : '배송형';
}

/** 블로그 / 인스타 / 릴스 / 유튜브 / 클립 */
export function parseChannel(text) {
  const t = clean(text);
  if (/릴스|reels/i.test(t)) return '릴스';
  if (/클립|clip/i.test(t)) return '클립';
  if (/유튜브|쇼츠|youtube|shorts/i.test(t)) return '유튜브';
  if (/인스타|instagram/i.test(t)) return '인스타';
  return '블로그';
}

export function absUrl(href, base) {
  try { return new URL(href, base).href; } catch { return null; }
}
