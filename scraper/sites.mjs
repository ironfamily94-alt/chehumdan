// 사이트별 수집 방법. 각 사이트는 공개된 목록 화면만, robots.txt가 허용한 주소만 읽어요.
import { fetchDoc, findCards, clean, sleep, absUrl } from './lib.mjs';
import { SIDO_LIST, SEARCH_TERMS } from './region.mjs';

const PAUSE = 1500; // 같은 사이트에 연달아 요청할 때 쉬는 시간(ms)

/** 한 페이지를 읽어 items에 더해요. 반환: { found: 그 페이지에 있던 글 수, added: 새로 더한 수 } */
async function readPage(url, linkRe, pick, items) {
  const $ = await fetchDoc(url);
  let found = 0, added = 0;
  for (const c of findCards($, linkRe)) {
    const it = pick($, c, url);
    if (!it || !it.title) continue;
    found++;
    if (items.has(c.id)) continue;
    items.set(c.id, { id: c.id, url: absUrl(c.href, url), text: clean(c.card.text()), ...it });
    added++;
  }
  return { found, added };
}

/** 여러 페이지를 차례로 읽으며, 새 글이 안 나오면 멈춰요 */
async function crawlPages(urls, linkRe, pick, { stopWhenNoNew = true, items = new Map() } = {}) {
  for (const url of urls) {
    const { added } = await readPage(url, linkRe, pick, items);
    if (stopWhenNoNew && added === 0) break;
    await sleep(PAUSE);
  }
  return [...items.values()];
}

/**
 * 목록을 page=1,2,3… 차례로 넘기며 읽어요. 그 목록에서 처음 보는 글이 하나도 없는 페이지가 나오면 끝으로 봐요.
 * (여왕 계열 사이트: 페이지마다 고정 추천글 몇 개가 반복돼서, 목록 자체 기준으로 새 글을 따져요)
 */
async function pagedList(urlForPage, linkRe, pick, items = new Map(), max = 500) {
  const seen = new Set();
  for (let p = 1; p <= max; p++) {
    const local = new Map();
    await readPage(urlForPage(p), linkRe, pick, local);
    const fresh = [...local.keys()].filter((id) => !seen.has(id));
    for (const [id, it] of local) { seen.add(id); if (!items.has(id)) items.set(id, it); }
    await sleep(PAUSE);
    if (fresh.length === 0) break;
  }
  return items;
}

/**
 * 지역 이름으로 사이트 검색창을 차례로 돌려요.
 * 시/도로 검색했는데 결과가 꽉 차서(cap) 잘렸으면, 그 시/도의 시/군/구 이름으로 나눠 다시 검색해요.
 * urlFor(검색어, 'big'|'small'), cap(종류) = 한 페이지 최대 개수
 */
async function regionSweep(urlFor, cap, linkRe, pick, items = new Map()) {
  let tries = 0, fails = 0;
  const read = async (term, size) => {
    tries++;
    try { return await readPage(urlFor(term, size), linkRe, pick, items); }
    catch { fails++; return { found: 0, added: 0 }; }
    finally { await sleep(PAUSE); }
  };
  for (const sido of SIDO_LIST) {
    const { found } = await read(sido, 'big');
    if (found >= cap('big') * 0.95) for (const term of SEARCH_TERMS[sido] || []) await read(term, 'small');
  }
  if (fails > tries * 0.3) throw new Error(`지역 검색 ${tries}번 중 ${fails}번 실패`);
  return items;
}
const enc = encodeURIComponent;
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1));
const txt = (el) => clean(el.first().text());

// 디너의여왕 계열(디너·택배): 같은 화면 구조
const queenPick = ($, c) => {
  const title = txt(c.card.find('p.ellipsis.color-title').not('.dday'));
  if (!title) return null;
  return { title, offer: txt(c.card.find('p.ellipsis.color-placeholder')) };
};

// 어디야: 글 상자가 링크가 아니라 "누르면 이동"으로 돼 있어서 따로 읽어요. 모집 중인 글(status-10)만 담아요
async function collectOdiya() {
  const items = new Map();
  const CATS = { 829: '방문형', 832: '방문형', 1016: '배송형', 834: '기자단', 1023: '방문형' }; // 맛집, 체험, 제품, 기자단, 사진촬영만
  for (const [cat, type] of Object.entries(CATS)) {
    for (let start = 0; start < 85 * 30; start += 85) { // 한 쪽에 85개. 모집 중인 글이 먼저 나와요
      const $ = await fetchDoc(`https://odiya.kr/category.php?start=${start}&category=${cat}`);
      let fresh = 0;
      $('.rows_margin').each((_, e) => {
        const el = $(e);
        if (!el.find('.odiya-status-icon.odiya-status-10').length) return;
        const m = (el.html() || '').match(/detail\.php\?number=(\d+)&(?:amp;)?category=(\d+)/);
        const cut = (t) => clean(t).replace(/\.{3}$/, '').trim();
        const title = cut(el.find('strong[style*="line-height"]').first().text()).replace(/\] *\+ */, '] ');
        if (!m || !title || items.has(m[1])) return;
        fresh++;
        const offer = cut(el.find('td.font_14').first().text());
        const dday = clean(el.find('.odiya-status-dday').first().text());
        const counts = clean(el.find('td.font_15').first().text());
        items.set(m[1], {
          id: m[1], url: `https://odiya.kr/detail.php?number=${m[1]}&category=${m[2]}`,
          title, offer: offer === title ? '' : offer, text: `${type} ${dday} ${counts}`,
        });
      });
      await sleep(PAUSE);
      if (!fresh) break;
    }
  }
  return [...items.values()];
}

const ALL_SITES = [
  {
    id: 'dinnerqueen', name: '디너의여왕', home: 'https://dinnerqueen.net',
    // 2026-12: 사이트가 바뀌어 한 화면에 30개씩만 보여줘요 → 종류별 목록을 page=1,2,3… 끝까지 넘겨 모아요
    collect: async () => {
      const items = new Map();
      for (const q of ['', 'ct=배송', 'ct=여가', 'ct=뷰티', 'ct=기자단', 'ct=페이백', 'ct=기타']) {
        await pagedList((p) => `https://dinnerqueen.net/taste?${q}${q ? '&' : ''}page=${p}`, /taste\/(\d+)/, queenPick, items);
      }
      return [...items.values()];
    },
  },
  {
    id: 'tqueens', name: '택배의여왕', home: 'https://tqueens.net',
    collect: async () => [...(await pagedList((p) => `https://tqueens.net/taste?page=${p}`, /taste\/(\d+)/, queenPick)).values()],
  },
  {
    id: 'bqueens', name: '뷰티의여왕', home: 'https://bqueens.net',
    collect: async () => [...(await pagedList((p) => `https://bqueens.net/taste?page=${p}`, /taste\/(\d+)/, ($, c) => ({
      title: txt(c.card.find('aside h5.ellipsis')),
      offer: txt(c.card.find('aside p')),
    }))).values()],
  },
  {
    id: 'gangnam', name: '강남맛집', home: 'https://xn--939au0g4vj8sq.net', partial: true,
    // 목록은 한 화면(28개)씩만 보여줘서 → 종류별 목록 + 지역 이름 검색으로 모아요
    collect: async () => {
      const re = /cp\/\?id=(\d+)/;
      const pick = ($, c) => ({ title: txt(c.card.find('dt.tit')), offer: txt(c.card.find('dd.sub_tit')) });
      const items = new Map();
      await crawlPages(['', '?ca=20', '?ca=30', '?ca=40', '?ch=clip', '?spc=50', '?rec=rc'].map((q) => 'https://xn--939au0g4vj8sq.net/cp/' + q),
        re, pick, { stopWhenNoNew: false, items });
      await regionSweep((t) => `https://xn--939au0g4vj8sq.net/cp/?stx=${enc(t)}`, () => 28, re, pick, items);
      return [...items.values()];
    },
  },
  {
    // 이 사이트의 "D-day N"은 실제 남은 날보다 하루 많게 표시돼요 (12/13 마감인데 12/6에 D-day 8)
    id: 'cometoplay', name: '놀러와체험단', home: 'https://www.cometoplay.kr', daysOffset: -1,
    collect: () => crawlPages(
      range(40, (p) => `https://www.cometoplay.kr/item_list.php?page=${p}`),
      /it_id=(\d+)/,
      ($, c) => ({ title: txt(c.card.find('.it_name')), offer: txt(c.card.find('.it_description')) }),
    ),
  },
  { id: 'odiya', name: '어디야', home: 'https://odiya.kr', collect: collectOdiya }, // 2027-01-01 추가
  {
    termsBlocked: '약관: 크롤러로 캠페인 목록 수집 금지', // 약관-확인결과.md 참고 → 수집하지 않음
    id: '4blog', name: '포블로그', home: 'https://4blog.net', partial: true,
    // 페이지 순서가 섞여서 나와요 → 종류별 목록 + 여러 페이지 + 시/도 이름 검색을 읽고 겹치는 글은 빼요
    collect: () => crawlPages(
      ['local', 'local?page=2', 'deliv', 'online', 'reporter'].map((k) => `https://4blog.net/list/all/${k}`)
        .concat(range(10, (p) => `https://4blog.net/list/all?page=${p}`))
        .concat(SIDO_LIST.map((s) => `https://4blog.net/?search=${enc(s)}`)),
      /campaign\/(\d+)/,
      ($, c) => ({ title: txt(c.card.find('.camp-name')), offer: txt(c.card.find('.emphasize')) }),
      { stopWhenNoNew: false },
    ),
  },
  {
    // 목록 페이지(category.php)는 사이트가 수집 금지 → 첫 화면만
    id: 'ringble', name: '링블', home: 'https://www.ringble.co.kr', partial: true,
    // 2026-12: 사이트가 새로 바뀌었어요 (글 주소 /campaign/숫자). 지금도 첫 화면만 읽어요
    collect: () => crawlPages(['https://www.ringble.co.kr/'], /^\/campaign\/(\d+)$/, ($, c) => {
      const title = clean(c.card.find('h3').first().text()).replace(/\[([가-힣]+)\/([^\]]+)\]/, '[$1 $2]');
      if (!title) return null;
      // 글자들이 붙어 있어서(예: "오늘 마감신청 138") 칸마다 띄어 써서 넘겨요
      const text = c.card.find('span, h3, p, b').map((i, e) => $(e).text()).get().join(' ').replace(/\[([가-힣]+)\/([^\]]+)\]/g, '[$1 $2]');
      return { title, offer: clean(c.card.find('p.rn-o').text()), text: clean(text) };
    }),
  },
  {
    termsBlocked: '약관: 사전 승낙 없이 정보 복제·유통 금지', // 약관-확인결과.md 참고 → 수집하지 않음
    id: 'cloudreview', name: '클라우드리뷰', home: 'https://www.cloudreview.co.kr',
    collect: async () => dedupe(await crawlPages(
      ['blog', 'instagram', 'short'].map((k) => `https://www.cloudreview.co.kr/campaign/${k}`),
      /campaign\/detail\/(\d+)/,
      ($, c) => {
        const head = txt(c.card.find('.campaign-blog-title .truncate'));
        return { title: head.replace(/^\[[^\]]*\]\s*/, ''), offer: '' };
      },
      { stopWhenNoNew: false },
    )),
  },
  {
    id: 'gaboja', name: '가보자체험단', home: 'https://www.xn--o39a04kpnjo4k9hgflp.com', partial: true,
    collect: () => crawlPages(['https://www.xn--o39a04kpnjo4k9hgflp.com/'], /cmp\/\?id=(\d+)/,
      ($, c) => ({ title: txt(c.card.find('dt')), offer: txt(c.card.find('dd')) })),
  },
  {
    termsBlocked: '약관: 개인 이용 외 복제·배포 금지', // 약관-확인결과.md 참고 → 수집하지 않음
    id: 'mrblog', name: '미블', home: 'https://www.mrblog.net', partial: true,
    collect: () => crawlPages(['https://www.mrblog.net/'], /campaigns\/(\d+)/, ($, c) => {
      const area = txt(c.card.find('.area')), subject = txt(c.card.find('.subject'));
      return { title: [area && `[${area}]`, subject].filter(Boolean).join(' '), offer: clean(c.card.find('.desc').text().split('\n')[0]) };
    }),
  },
  // ---- 아래는 사이트 규칙상 "첫 화면만" 허용된 곳 ----
  {
    termsBlocked: '약관: 동의 없이 정보 복제·제3자 제공 금지', // 약관-확인결과.md 참고 → 수집하지 않음
    id: 'reviewnote', name: '리뷰노트', home: 'https://www.reviewnote.co.kr', partial: true,
    collect: () => crawlPages(['https://www.reviewnote.co.kr/'], /campaigns\/(\d+)/,
      ($, c) => ({ title: txt(c.card.find('a.truncate')), offer: txt(c.card.find('a.truncate').next()) })),
  },
  {
    blocked: '2026-12부터 자동 프로그램 접속을 막음 (브라우저로만 열림) → 바로가기 버튼으로',
    id: 'seoulouba', name: '서울오빠', home: 'https://www.seoulouba.co.kr', partial: true,
    collect: () => crawlPages(['https://www.seoulouba.co.kr/'], /campaign\/\?c=(\d+)/,
      ($, c) => ({ title: txt(c.card.find('.s_campaign_title')), offer: txt(c.card.find('.t_basic')) })),
  },
  {
    id: 'reviewplace', name: '리뷰플레이스', home: 'https://www.reviewplace.co.kr', partial: true,
    collect: () => crawlPages(['https://www.reviewplace.co.kr/'], /pr\/\?id=(\d+)/,
      ($, c) => ({ title: txt(c.card.find('p.tit')), offer: txt(c.card.find('p.txt')) })),
  },
  {
    id: 'storyn', name: '스토리앤', home: 'https://storyn.kr', partial: true, daysOffset: -1, // 놀러와체험단처럼 하루 많게 표시
    collect: () => crawlPages(['https://storyn.kr/'], /cp_id=(\d+)/,
      ($, c) => ({ title: txt(c.card.find('.it_name')), offer: txt(c.card.find('.it_description')) })),
  },
  {
    id: 'modublog', name: '모블', home: 'https://www.modublog.co.kr', partial: true,
    collect: () => crawlPages(['https://www.modublog.co.kr/'], /product\/(\d+)/,
      ($, c) => ({ title: txt(c.card.find('.c_title')), offer: txt(c.card.find('.bn_text')) })),
  },
];

// 약관에서 금지한 사이트는 빼고 수집해요
export const SITES = ALL_SITES.filter((s) => !s.termsBlocked && !s.blocked);

/**
 * 수집이 막혀 있거나 일부만 되는 사이트: 우리 화면에서 "이 사이트에서 바로 검색" 버튼으로 연결해요.
 * {q} 자리에 검색어가 들어가요. (내용을 가져오지 않고 링크만 걸어요)
 */
export const LINK_SITES = [
  // 글을 하나도 못 가져오는 곳만 바로가기로 보여줘요
  { name: '레뷰', url: 'https://www.revu.net/search?keyword={q}', login: true },
  { name: '포포몬', url: 'https://popomon.com/next/search/result?keyword={q}' },
  { name: '체험뷰', url: 'https://chvu.co.kr/campaign?searchString={q}' },
  { name: '티블', url: 'https://www.tble.kr/?keyword={q}' },
  { name: '오마이블로그', url: 'https://ohmyblog.co.kr/user/search?keyword={q}' },
  // 약관에서 수집을 금지한 곳
  { name: '리뷰노트', url: 'https://www.reviewnote.co.kr/campaigns?search={q}' },
  { name: '서울오빠', url: 'https://www.seoulouba.co.kr/campaign/?q={q}' },
  { name: '클라우드리뷰', url: 'https://www.cloudreview.co.kr/campaign/blog' },
  { name: '포블로그', url: 'https://4blog.net/?search={q}' },
  { name: '미블', url: 'https://www.mrblog.net/campaigns/search?query={q}', login: true },
  { name: '체허미', url: 'https://chehumy.io/review_search_list.php?keyword={q}' },
  { name: '후키', url: 'https://www.huki.co.kr/theme/huki/skin/board/gallery/search.php?stx={q}' },
];

function dedupe(list) {
  const m = new Map();
  for (const it of list) if (!m.has(it.id)) m.set(it.id, it);
  return [...m.values()];
}
