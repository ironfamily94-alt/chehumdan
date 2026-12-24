// 지역 이름 정리: 제목에서 "시/도 + 시/군/구"를 찾아 통일된 이름으로 바꿔요.

const SIDO_ALIASES = {
  서울: ['서울', '서울시', '서울특별시'],
  경기: ['경기', '경기도'],
  인천: ['인천', '인천시', '인천광역시'],
  부산: ['부산', '부산시', '부산광역시'],
  대구: ['대구', '대구시', '대구광역시'],
  대전: ['대전', '대전시', '대전광역시'],
  광주: ['광주', '광주시', '광주광역시', '전남광주', '전남광주통합', '전남광주통합특별시'],
  울산: ['울산', '울산시', '울산광역시'],
  세종: ['세종', '세종시', '세종특별자치시'],
  강원: ['강원', '강원도', '강원특별자치도'],
  충북: ['충북', '충청북도'],
  충남: ['충남', '충청남도'],
  전북: ['전북', '전라북도', '전북특별자치도'],
  전남: ['전남', '전라남도'],
  경북: ['경북', '경상북도'],
  경남: ['경남', '경상남도'],
  제주: ['제주', '제주도', '제주특별자치도'],
};
export const SIDO_LIST = Object.keys(SIDO_ALIASES);

// 시/군/구 → 시/도 (이름 끝의 시·군·구는 빼고 적어요)
const SIGUNGU = {
  서울: '강남 강동 강북 강서 관악 광진 구로 금천 노원 도봉 동대문 동작 마포 서대문 서초 성동 성북 송파 양천 영등포 용산 은평 종로 중랑 홍대 신촌 이태원 잠실 건대 성수 여의도 압구정 신사 청담 합정 연남 망원 을지로 명동 혜화 대학로',
  경기: '수원 성남 분당 판교 의정부 안양 부천 광명 평택 동두천 안산 고양 일산 과천 구리 남양주 오산 시흥 군포 의왕 하남 용인 수지 기흥 파주 이천 안성 김포 화성 동탄 양주 포천 여주 연천 가평 양평 광교 위례 별내 다산',
  인천: '부평 계양 미추홀 연수 송도 남동 서구 강화 옹진 청라 검단 구월',
  부산: '해운대 수영 기장 사하 사상 동래 연제 금정 부산진 서면 남포 광안리 영도 북구 강서',
  대구: '수성 달서 달성 동성로 군위',
  대전: '유성 대덕 둔산',
  광주: '광산 상무',
  울산: '울주',
  세종: '세종',
  강원: '춘천 원주 강릉 동해 태백 속초 삼척 홍천 횡성 영월 평창 정선 철원 화천 양구 인제 고성 양양',
  충북: '청주 충주 제천 보은 옥천 영동 증평 진천 괴산 음성 단양 오창 오송',
  충남: '천안 공주 보령 아산 서산 논산 계룡 당진 금산 부여 서천 청양 홍성 예산 태안 내포',
  전북: '전주 군산 익산 정읍 남원 김제 완주 진안 무주 장수 임실 순창 고창 부안',
  전남: '목포 여수 순천 나주 광양 담양 곡성 구례 고흥 보성 화순 장흥 강진 해남 영암 무안 함평 영광 장성 완도 진도 신안',
  경북: '포항 경주 김천 안동 구미 영주 영천 상주 문경 경산 의성 청송 영양 영덕 청도 고령 성주 칠곡 예천 봉화 울진 울릉',
  경남: '창원 마산 진해 진주 통영 사천 김해 밀양 거제 양산 의령 함안 창녕 남해 하동 산청 함양 거창 합천',
  제주: '서귀포 애월 한림 성산 조천 구좌 표선 중문 협재 함덕',
};

/** 지역 검색어 목록: { 서울: ['강남', '강동', ...], ... } (사이트 검색창에 넣어 볼 이름들) */
export const SEARCH_TERMS = Object.fromEntries(Object.entries(SIGUNGU).map(([sido, list]) => [sido, list.split(' ').filter((w) => w !== sido)]));

const aliasToSido = new Map();
for (const [sido, names] of Object.entries(SIDO_ALIASES)) for (const n of names) aliasToSido.set(n, sido);

// 여러 시/도에 같은 이름이 있는 구 이름은 시/도가 같이 적혀 있을 때만 써요.
const AMBIGUOUS = new Set(['서구', '북구', '강서', '고성', '세종']);
const sigunguToSido = new Map();
for (const [sido, list] of Object.entries(SIGUNGU)) for (const n of list.split(' ')) if (!AMBIGUOUS.has(n)) sigunguToSido.set(n, sido);

const stripSuffix = (w) => w.replace(/(특별자치시|특별자치도|광역시|특별시)$/, '').replace(/(시|군|구|동|읍|면|역)$/, '');

function fromWords(words) {
  let sido = null, sigungu = null;
  for (const raw of words) {
    const w = raw.trim();
    if (!w) continue;
    if (!sido && aliasToSido.has(w)) { sido = aliasToSido.get(w); continue; }
    const base = stripSuffix(w);
    if (!sido && aliasToSido.has(base)) { sido = aliasToSido.get(base); continue; }
    if (!sigungu) {
      if (sigunguToSido.has(base) || sigunguToSido.has(w)) {
        const s = sigunguToSido.get(base) || sigunguToSido.get(w);
        if (!sido || sido === s) { sigungu = base || w; sido = sido || s; }
      } else if (sido && (AMBIGUOUS.has(base) || AMBIGUOUS.has(w)) ) {
        sigungu = w.replace(/(시|군)$/, ''); // 예: [대구 서구]
      } else if (sido && /^[가-힣]{1,4}(시|군|구)$/.test(w)) {
        sigungu = base; // 사전에 없는 동네 이름도 시/도와 같이 있으면 그대로 써요
      }
    }
  }
  return { sido, sigungu };
}

/** 제목 등에서 지역을 찾아요. 반환: { sido, sigungu, label } 또는 null */
export function extractRegion(...texts) {
  const text = texts.filter(Boolean).join(' ');
  // 1) [서울 강남], [경기/수원시], (충남 서산) 같은 괄호 표기
  for (const m of text.matchAll(/[\[(（【]([^\])）】]{1,25})[\])）】]/g)) {
    const words = m[1].split(/[\s/·,>]+/);
    const r = fromWords(words);
    if (r.sido) return finish(r);
  }
  // 2) 괄호가 없으면 제목 앞쪽 단어들에서 찾기 (예: "화성 동탄 온비프")
  const words = text.split(/[\s/·,()[\]]+/).slice(0, 8);
  const r = fromWords(words);
  if (r.sido) return finish(r);
  return null;
}

function finish({ sido, sigungu }) {
  if (sigungu === sido) sigungu = null;
  return { sido, sigungu, label: sigungu ? `${sido} ${sigungu}` : sido };
}
