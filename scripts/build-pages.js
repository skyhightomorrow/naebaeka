// 정적 페이지 전체 생성: index + 분야 + 지역×분야 + 과정 상세 + sitemap
const fs = require('fs');
const path = require('path');
const { load, isMeaningful, trustScore, orgKey } = require('../lib/model');
const { SIDO_SLUG, SIDO_NAME, esc } = require('../lib/normalize');
const { guardPages } = require('./_page-guard');

const ROOT = path.join(__dirname, '..');
const PUB = path.join(ROOT, 'public');

// .env
const env = {};
const envPath = path.join(ROOT, '.env');
if (fs.existsSync(envPath)) for (const l of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m) env[m[1]] = m[2].trim(); }
const ORIGIN = env.SITE_ORIGIN || 'https://naebaeka.com';
// 카카오맵 JavaScript 키 — 페이지에 그대로 노출되는 공개 키이고, 콘솔에서 허용 도메인
// (naebaeka.com·localhost:3360)으로 제한돼 있다. 무료 쿼터가 붙은 Boardville 앱(ID 1474743)의 Default JS Key.
const KAKAO_JS_KEY = env.KAKAO_JS_KEY || '84f3eca6ecc3c7088fa9875481301709';

// 정적 자산 캐시 무효화 버전 = 파일 내용 해시.
// ⚠️ CF Pages는 JS/CSS에 `max-age=14400`(4시간)을 붙인다. 날짜(?v=YYYY-MM-DD)로 버전을 달면
//    같은 날 두 번 배포할 때 주소가 같아 브라우저가 옛 파일을 계속 쓴다 — 2026-09-13에 새 HTML + 옛 search.js가
//    섞여 검색 데이터 형식이 안 맞는 상태가 실제로 났다. 내용이 바뀌면 주소도 바뀌게 해시를 쓴다.
const crypto = require('crypto');
const hashOf = s => crypto.createHash('md5').update(s).digest('hex').slice(0, 10);
const assetV = f => hashOf(fs.readFileSync(path.join(ROOT, 'assets', f)));
const V = { css: assetV('style.css'), search: assetV('search.js'), map: assetV('map.js'), filters: assetV('filters.js') };

const M = load();
const won = n => n == null ? '-' : n.toLocaleString('en-US') + '원';
const VISIBLE = 10;
const enc = encodeURIComponent;
// 화면·검색 인덱스·URL 파라미터가 모두 같은 시·도 표기를 쓰도록 한 곳에서 정한다(광주전남 → 광주·전남)
const sidoName = s => SIDO_NAME[SIDO_SLUG[s]] || s || '';

// 목록 칩 필터(/c/ = 시·도, /r/ = 시·군·구). 동작은 assets/filters.js. 값이 2개 미만이면 안 그린다.
function chipBar(key, list, label, searchHref) {
  const m = new Map();
  for (const c of list) { const v = key === 'g' ? c.gu : sidoName(c.sido); if (v) m.set(v, (m.get(v) || 0) + 1); }
  if (m.size < 2) return '';
  const chips = [...m].sort((a, b) => b[1] - a[1]).map(([v, n]) => `<button type="button" data-v="${esc(v)}">${esc(v)} ${n}</button>`).join('');
  return `<div class="fchips" data-key="${key}" aria-label="${label}"><button type="button" class="on" data-v="">전체 ${list.length}</button>${chips}</div>
<a class="fsearch" href="${searchHref}">개강일·수강료순 정렬은 검색에서 보기 →</a><script defer src="../filters.js?v=${V.filters}"></script>`;
}

// 위치·연락처 박스. 주소는 data/inst.json(고용24 과정 상세의 훈련 장소) — 없으면 학원명+동네로 지도 검색.
// ⛔ 좌표를 만들거나 저장하지 않는다(지오코더·카카오 로컬 API 모두 결과 저장 금지). 카카오맵 검색 링크만 쓴다.
const kakaoSearch = q => `https://map.kakao.com/link/search/${enc(q)}`;
function locBox(c, org) {
  const a = c.addr;
  const place = `${sidoName(c.sido)} ${c.gu || ''}`.trim();
  const mapQ = a ? a.addr.replace(/\s*\([^)]*\)\s*/g, ' ').trim() : `${org} ${place}`; // 「(인계동)」 같은 참고항목은 검색을 흐린다
  const telDigits = (c.tel || '').replace(/\D/g, '');
  return `<div class="locbox"><h2>위치·연락처</h2>
<div class="addr">${esc(a ? a.addr : place)}${a && a.addrDetail ? `<small>${esc(a.addrDetail)}</small>` : ''}</div>
<div class="lbtns">${telDigits.length >= 8 ? `<a class="call" href="tel:${telDigits}" data-ev="call_click">📞 ${esc(c.tel)}</a>` : ''}<a href="${esc(kakaoSearch(mapQ))}" target="_blank" rel="noopener" data-ev="map_click">🗺️ 카카오맵${a ? '에서 보기' : '에서 찾기'}</a>${a && a.web ? `<a href="${esc(a.web)}" target="_blank" rel="nofollow noopener" data-ev="web_click">홈페이지</a>` : ''}</div>
<div class="note">${a ? '고용24에 등록된 훈련 장소예요.' : '아직 상세 주소를 확인하지 못해 학원명으로 지도를 검색해요.'} 방문·상담 전에 전화로 확인하세요.</div></div>`;
}

// 가이드 목록은 index·분야 페이지의 내부링크에도 쓰이므로 먼저 계산 (실제 파일 생성은 아래 가이드 섹션에서)
const { guides } = require('../lib/guides');
const TODAY = process.env.BUILD_DATE || new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
const pubGuides = guides(M).filter(g => g.date <= TODAY).sort((a, b) => b.date < a.date ? -1 : 1);

// 분야 페이지 ↔ 관련 가이드 매핑 (해당 분야 방문자가 이어서 읽을 글)
const CAT_GUIDES = {
  'it-dev': ['it-gukbi-goreugi', 'kdt-k-digital-training', 'jagyeokjeung-vs-portfolio'],
  'ai-data': ['kdt-k-digital-training', 'it-gukbi-goreugi'],
  'beauty': ['miyong-gukbi-gaideu', 'jagyeokjeung-vs-portfolio'],
  'cook': ['jori-gukbi-gaideu', 'ingi-jagyeokjeung-top'],
  'care': ['yoyangbohosa-gukbi', 'ingi-jagyeokjeung-top'],
};
// 모든 페이지에서 노출할 기본 가이드 (검색량 큰 주제 순)
const CORE_GUIDES = ['naeilbaeumcard-jagyeok-sincheong', 'naeilbaeumcard-sayongcheo', 'gukbi-jabudamgeum', 'chwieomnyul-boneun-beop'];

const guideBySlug = Object.fromEntries(pubGuides.map(g => [g.slug, g]));
// slug 배열 → 가이드 링크 카드 HTML (미발행분은 자동 제외)
const guideLinks = (slugs, depth) => {
  const p = '../'.repeat(depth);
  const items = slugs.map(s => guideBySlug[s]).filter(Boolean);
  return items.length ? items.map(g => `<a href="${p}g/${g.slug}"><div class="t">${esc(g.title)}</div><div class="d">${esc(g.desc)}</div></a>`).join('') : '';
};

function write(rel, html) {
  const f = path.join(PUB, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, html, 'utf8');
}

// abs=true → 자산·홈 링크를 절대경로로. 404 페이지 전용:
// CF Pages는 미매칭 경로에 404.html을 "그 경로 그대로" 서빙하므로(/g/xxx, /o/xxx …),
// 상대경로(depth=0 기준)를 쓰면 /g/style.css 처럼 어긋나 스타일·파비콘이 전부 깨진다.
function layout({ title, desc, canonical, content, jsonld, depth = 0, abs = false, noindex = false, noSearch = false }) {
  const p = abs ? '/' : '../'.repeat(depth);
  const home = abs ? '/' : `${p}./`;
  return `<!doctype html><html lang="ko"><head><meta charset="utf8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="naver-site-verification" content="7108627c0035156a6348336453f9c261b652f776">
<link rel="icon" href="${p}favicon.svg" type="image/svg+xml">
<link rel="icon" href="${p}favicon.ico" sizes="any">
<link rel="apple-touch-icon" href="${p}apple-touch-icon.png">
${noindex ? '<meta name="robots" content="noindex,follow">' : ''}
<link rel="canonical" href="${ORIGIN}${canonical}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="내배카랭킹">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${ORIGIN}${canonical}">
<meta property="og:image" content="${ORIGIN}/og.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${ORIGIN}/og.png">
<link rel="stylesheet" href="${p}style.css?v=${V.css}">
${jsonld ? `<script type="application/ld+json">${JSON.stringify(jsonld)}</script>` : ''}
<script async src="https://www.googletagmanager.com/gtag/js?id=G-EJ1MQ3E3TW"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-EJ1MQ3E3TW');</script>
</head><body>
<div class="wrap">
<div class="top"><a class="brand" href="${home}">내배카랭킹</a><span class="pill">출처: 고용24 공시 · 비공식</span></div>
${noSearch ? '' : `<form class="hsearch" action="${abs ? '/' : p}search" role="search"><input type="search" name="q" placeholder="과목·학원·동네 검색 (예: 엑셀, 강남구)" aria-label="과정 검색" enterkeyhint="search"><button>검색</button></form>`}
${content}
<footer class="ft">취업률은 고용노동부 고용24 공시 기준(2024년 종료 과정 · NCS직종별 훈련기관 평균)입니다.<br>
본 사이트는 고용노동부·고용24와 무관한 개인 운영 정보 서비스입니다. 공시 데이터를 하루 한 번 수집해 재구성하며, 모집 상태·일정·수강료는 <a href="https://www.work24.go.kr" target="_blank" rel="noopener">고용24</a>가 기준입니다.<br>
<a href="${p}about">소개</a> · <a href="${p}terms">이용안내·정정 요청</a> · <a href="${p}privacy">개인정보처리방침</a> · <a href="${p}g/">가이드</a></footer>
</div>
<script>document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('[data-ev]');if(a&&window.gtag)gtag('event',a.getAttribute('data-ev'),{link_url:a.href})});</script>
</body></html>`;
}

const tabs = (activeSlug, depth = 0) => {
  const p = '../'.repeat(depth);
  return `<div class="tabs"><a class="tab${activeSlug === 'all' ? ' on' : ''}" href="${p}./">전체</a>` +
    M.cats.filter(c => c.ranked.length >= 3 && c.slug !== 'etc').map(c =>
      `<a class="tab${activeSlug === c.slug ? ' on' : ''}" href="${p}c/${c.slug}">${c.name}</a>`).join('') + '</div>';
};

const footNote = (extra = '') => `<p class="foot-note"><b>순서는 '신뢰도 순'이에요(내배카랭킹 자체 기준).</b> 고용노동부가 매긴 순위가 아니고, 취업률이 높은 순도 아니라, 취업률에 <b>기관 인증</b>과 <b>표본 신뢰도</b>를 반영한 순서예요. 100%처럼 완벽한 수치는 수료 인원이 적은 곳(예: 10명 중 10명)에서 나오기 쉬워서, 인증받은 기관의 안정적인 90%대가 위로 올라옵니다. 표시되는 %는 모두 고용노동부가 공시한 실제 취업률이에요.${extra}</p>
<details class="basis"><summary>취업률은 어떻게 계산되나요?</summary><p>취업률은 과정이 아니라 <b>학원×직종 단위</b>입니다 — 그 학원이 2024년에 종료한 40시간 이상 과정에서 내일배움카드로 수료한 <b>실업자</b> 중 취업한 비율입니다(같은 직종 수료자 10명 이상일 때만 공시, 수료 후 취업인원 ÷ 정상수료인원). 재직자 과정에 붙은 수치도 그 학원 실업자 수료생의 값입니다. 수료자 10명 미만이거나 신규 과정은 공시가 없어 순위에서 빠집니다. <b>†</b>는 95% 이상(소표본 가능)을 표시합니다. 표본 인원까지 반영한 정밀 순위는 준비 중입니다.</p></details>`;

// 분야별 공시 취업률 범위 표기(lib/model.js orgRates). 값이 하나면 그대로, 여럿이면 최소~최대.
const rateRange = r => r.min === r.max ? `${r.max}%` : `${r.min}~${r.max}%`;
// 수집일·기준 고지 — 과정·학원 페이지에 붙인다. 수집은 하루 한 번이라 그 사이 고용24에서 바뀐 내용은 반영되지 않는다.
const srcNote = (depth = 0) => `<p class="foot-note">고용24 수집일 <b>${M.generatedAt}</b> · 취업률은 고용24 공시값 그대로입니다. 모집 상태·일정·수강료는 수집 이후 바뀔 수 있으니 <b>고용24가 기준</b>이에요. 틀린 내용은 <a href="${'../'.repeat(depth)}terms">정정 요청</a>으로 알려 주세요.</p>`;

const moreBtn = (hiddenCount, label) => hiddenCount > 0
  ? `<button class="more" onclick="document.querySelectorAll('.row.hid').forEach(e=>e.classList.remove('hid'));this.remove()">나머지 ${hiddenCount}${label} 더보기</button>` : '';

const detailHref = (c, depth) => '../'.repeat(depth) + 'p/' + c.courseId;

function courseRow(c, i, depth, { showCat = false } = {}) {
  return `<a class="row t${i + 1}${i >= VISIBLE ? ' hid' : ''}" href="${detailHref(c, depth)}" data-s="${esc(sidoName(c.sido))}" data-g="${esc(c.gu || '')}">
<div class="rank">${i + 1}</div>
<div class="info"><div class="ct">${esc(c.title)}</div>
<div class="meta"><span class="org">${esc(c.org)}</span>${c.certGrade ? `<span class="certb">${c.certGrade}</span>` : ''}${showCat ? `<span class="catb">${c.catName || ''}</span>` : ''}<span>${esc((c.region || '').split(' ').slice(0, 2).join(' '))}</span>${c.status === '모집중' ? '<span><span class="dot"></span>모집중</span>' : ''}</div></div>
<div class="rt"><div class="big">${c.emplRate}%${c.emplRate >= 95 ? '<sup>†</sup>' : ''}</div><div class="lb">학원 취업률</div></div></a>`;
}

// ---------- index ----------
{
  const top = M.overall.slice(0, 50);
  const totalRanked = M.cats.filter(c => c.slug !== 'etc').reduce((s, c) => s + c.ranked.length, 0);
  const avgAll = (M.cats.filter(c => c.slug !== 'etc' && c.avgRate).reduce((s, c) => s + c.avgRate * c.ranked.length, 0) / totalRanked).toFixed(1);
  const rows = top.map((g, i) => `<a class="row t${i + 1}${i >= VISIBLE ? ' hid' : ''}" href="p/${g.best.courseId}">
<div class="rank">${i + 1}</div>
<div class="info"><div class="ct">${esc(g.best.title)}${g.count > 1 ? ` <span class="n">외 ${g.count - 1}개</span>` : ''}</div>
<div class="meta"><span class="org">${esc(g.org)}</span>${g.certGrade ? `<span class="certb">${g.certGrade}</span>` : ''}<span class="catb">${g.catName}</span><span>${esc((g.best.region || '').split(' ').slice(0, 2).join(' '))}</span></div></div>
<div class="rt"><div class="big">${g.rate}%${g.rate >= 95 ? '<sup>†</sup>' : ''}</div><div class="lb">학원 취업률</div></div></a>`).join('\n');

  // 우리 동네 찾기: 시·도(1클릭) → 시·군·구(2클릭) → 검색 페이지 목록. <details>라 JS 없이 동작.
  const hoodMap = new Map();
  for (const c of M.courses) {
    if (!isMeaningful(c) || !c.gu) continue;
    const s = sidoName(c.sido);
    if (!hoodMap.has(s)) hoodMap.set(s, new Map());
    hoodMap.get(s).set(c.gu, (hoodMap.get(s).get(c.gu) || 0) + 1);
  }
  const hoodTotal = gm => [...gm.values()].reduce((a, b) => a + b, 0);
  const hood = [...hoodMap].sort((a, b) => hoodTotal(b[1]) - hoodTotal(a[1])).map(([s, gm]) =>
    `<details><summary>${esc(s)} <span>${gm.size}곳 · 과정 ${hoodTotal(gm)}개</span></summary><div class="gus"><a href="search?sd=${enc(s)}">${esc(s)} 전체</a>${
      [...gm].sort((a, b) => b[1] - a[1]).map(([g, n]) => `<a href="search?sd=${enc(s)}&amp;g=${enc(g)}">${esc(g)} ${n}</a>`).join('')}</div></details>`).join('');

  const regionLinks = M.regionCats.slice().sort((a, b) => b.ranked.length - a.ranked.length).slice(0, 24)
    .map(rc => `<a href="r/${SIDO_SLUG[rc.sido] || rc.sido}-${rc.catSlug}">${SIDO_NAME[SIDO_SLUG[rc.sido]] || rc.sido} ${rc.catName}</a>`).join('');

  const content = `
<header class="hero"><span class="kick">내일배움카드 · 국비지원 학원 비교</span>
<h1>내일배움카드로 무엇을 배우면<br><em>진짜 취업</em>될까?</h1>
<p class="stat">전국 <b>${totalRanked}</b>개 과정 · 학원 ${M.overall.length}곳 비교 · 평균 <b>${avgAll}%</b> · ${M.generatedAt} 기준</p>
<p class="stat" style="margin-top:10px"><a href="#hood" style="color:var(--teal-d);font-weight:700;text-decoration:none">📍 우리 동네 과정 찾기 ↓</a></p></header>
${tabs('all')}
${rows}
${moreBtn(top.length - VISIBLE, '곳')}
${footNote(' 전체 랭킹은 학원×분야 단위로 묶어 대표 과정을 보여줘요. 분야 구분도 과정명을 기준으로 한 자체 분류예요.')}
<div class="seclinks" id="hood"><h2>우리 동네 국비지원 과정 찾기</h2><div class="hood">${hood}</div></div>
<div class="seclinks"><h2>지역별 국비지원 학원 취업률 순위</h2><div class="grid">${regionLinks}</div></div>
<div class="seclinks"><h2>내일배움카드 발급·사용 가이드</h2><div class="glist">${guideLinks([...CORE_GUIDES, ...pubGuides.map(g => g.slug).filter(s => !CORE_GUIDES.includes(s))], 0)}</div></div>`;

  write('index.html', layout({
    title: '내일배움카드 학원 취업률 순위 — 국비지원 과정 비교 | 내배카랭킹',
    desc: `내일배움카드로 다닐 수 있는 전국 국비지원 학원 ${M.overall.length}곳, 과정 ${totalRanked}개를 고용노동부 공시 취업률로 비교합니다. 학원 광고가 아닌 실제 데이터 기반 순위.`,
    canonical: '/', content,
    jsonld: { '@context': 'https://schema.org', '@type': 'ItemList', name: '국비지원 과정 취업률 랭킹', itemListElement: top.slice(0, 10).map((g, i) => ({ '@type': 'ListItem', position: i + 1, name: `${g.org} — ${g.best.title}` })) },
  }));
}

// ---------- 분야 페이지 ----------
for (const cat of M.cats) {
  if (cat.slug === 'etc' || cat.ranked.length < 3) continue;
  const top = cat.ranked;
  const rows = top.map((c, i) => courseRow(c, i, 1)).join('\n');
  const regionLinks = M.regionCats.filter(rc => rc.catSlug === cat.slug)
    .map(rc => `<a href="../r/${SIDO_SLUG[rc.sido] || rc.sido}-${rc.catSlug}">${SIDO_NAME[SIDO_SLUG[rc.sido]] || rc.sido} ${cat.name} (${rc.ranked.length})</a>`).join('');
  const catGuideHtml = guideLinks([...(CAT_GUIDES[cat.slug] || []), ...CORE_GUIDES].slice(0, 4), 1);
  const content = `
<header class="hero"><span class="kick">내일배움카드 · ${cat.name} 국비지원 학원</span>
<h1>${cat.name}, 무엇을 배우면<br><em>진짜 취업</em>될까?</h1>
<p class="stat">학원·과정 <b>${top.length}</b>개 비교 · 분야 평균 <b>${cat.avgRate}%</b> · ${M.generatedAt} 기준</p></header>
${tabs(cat.slug, 1)}
${chipBar('s', top, '시·도', `../search?c=${cat.slug}`)}
${rows}
${moreBtn(top.length - VISIBLE, '개 과정')}
${footNote()}
${regionLinks ? `<div class="seclinks"><h2>${cat.name} 국비지원 학원 지역별 순위</h2><div class="grid">${regionLinks}</div></div>` : ''}
${catGuideHtml ? `<div class="seclinks"><h2>${cat.name} 국비과정 고르기 전에</h2><div class="glist">${catGuideHtml}</div></div>` : ''}`;
  write(`c/${cat.slug}.html`, layout({
    title: `${cat.name} 국비지원 학원·과정 취업률 순위 TOP ${Math.min(top.length, 50)} | 내배카랭킹`,
    desc: `내일배움카드로 다닐 수 있는 ${cat.name} 국비지원 학원·과정 ${cat.total}개 중 취업률 공시가 있는 ${top.length}개를 순위로 비교합니다. 분야 평균 ${cat.avgRate}%.`,
    canonical: `/c/${cat.slug}`, content, depth: 1,
    jsonld: { '@context': 'https://schema.org', '@type': 'ItemList', name: `${cat.name} 국비지원 과정 취업률 순위`, itemListElement: top.slice(0, 10).map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.title })) },
  }));
}

// ---------- 지역×분야 ----------
for (const rc of M.regionCats) {
  const slug = `${SIDO_SLUG[rc.sido] || rc.sido}-${rc.catSlug}`;
  const name = SIDO_NAME[SIDO_SLUG[rc.sido]] || rc.sido;
  const rows = rc.ranked.map((c, i) => courseRow(c, i, 1)).join('\n');
  // 형제 페이지 상호링크: 154개 지역×분야 페이지가 서로 고립되지 않도록 (크롤 깊이·롱테일 개선)
  const sameCatOtherRegions = M.regionCats.filter(x => x.catSlug === rc.catSlug && x.sido !== rc.sido)
    .sort((a, b) => b.ranked.length - a.ranked.length).slice(0, 16)
    .map(x => `<a href="${SIDO_SLUG[x.sido] || x.sido}-${x.catSlug}">${SIDO_NAME[SIDO_SLUG[x.sido]] || x.sido} ${x.catName}</a>`).join('');
  const sameRegionOtherCats = M.regionCats.filter(x => x.sido === rc.sido && x.catSlug !== rc.catSlug)
    .sort((a, b) => b.ranked.length - a.ranked.length)
    .map(x => `<a href="${SIDO_SLUG[x.sido] || x.sido}-${x.catSlug}">${name} ${x.catName} (${x.ranked.length})</a>`).join('');

  const content = `
<header class="hero"><span class="kick">내일배움카드 · ${name} ${rc.catName}</span>
<h1>${name} ${rc.catName} 국비지원 학원<br><em>취업률 순위</em></h1>
<p class="stat">학원·과정 <b>${rc.ranked.length}</b>개 · 평균 <b>${rc.avgRate}%</b> · ${M.generatedAt} 기준</p></header>
${tabs(rc.catSlug, 1)}
${chipBar('g', rc.ranked, '시·군·구', `../search?c=${rc.catSlug}&amp;sd=${enc(name)}`)}
${rows}
${moreBtn(rc.ranked.length - VISIBLE, '개 과정')}
${footNote()}
<a class="cta sub" href="../c/${rc.catSlug}">전국 ${rc.catName} 순위 보기</a>
${sameRegionOtherCats ? `<div class="seclinks"><h2>${name}의 다른 분야 국비지원 학원</h2><div class="grid">${sameRegionOtherCats}</div></div>` : ''}
${sameCatOtherRegions ? `<div class="seclinks"><h2>다른 지역 ${rc.catName} 순위</h2><div class="grid">${sameCatOtherRegions}</div></div>` : ''}
<div class="seclinks"><h2>내일배움카드 발급·사용 가이드</h2><div class="glist">${guideLinks(CORE_GUIDES, 1)}</div></div>`;
  write(`r/${slug}.html`, layout({
    title: `${name} ${rc.catName} 국비지원 학원 취업률 순위 (${rc.ranked.length}개) | 내배카랭킹`,
    desc: `${name} 지역 내일배움카드 ${rc.catName} 국비지원 학원·과정 ${rc.ranked.length}개를 고용노동부 공시 취업률 순으로 비교합니다. 평균 ${rc.avgRate}%.`,
    canonical: `/r/${slug}`, content, depth: 1,
    jsonld: { '@context': 'https://schema.org', '@type': 'ItemList', name: `${name} ${rc.catName} 국비지원 학원 취업률 순위`, itemListElement: rc.ranked.slice(0, 10).map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: `${c.org} — ${c.title}` })) },
  }));
}

// 분야/지역 페이지 참조표 (학원 페이지·과정 상세가 공용으로 사용)
const CAT_OF = Object.fromEntries(M.cats.map(c => [c.slug, c.name]));
const CAT_SLUG_OF = Object.fromEntries(M.cats.map(c => [c.name, c.slug]));
// 실제 생성된 지역×분야 페이지 목록 (링크가 404를 가리키지 않도록 확인용)
const REGION_PAGES = new Map(M.regionCats.map(rc => [
  `${rc.sido}|${rc.catSlug}`,
  { slug: `${SIDO_SLUG[rc.sido] || rc.sido}-${rc.catSlug}`, name: SIDO_NAME[SIDO_SLUG[rc.sido]] || rc.sido, catName: rc.catName, count: rc.ranked.length },
]));

// ---------- 학원(기관) 페이지 ----------
// 서치콘솔상 '학원명' 검색이 실제 유입 경로(게재순위 8~9위)로 확인되어 학원 단위 집계 페이지를 생성.
// 유의미 과정이 2개 이상인 학원만 — 1개짜리는 과정 상세와 사실상 중복(thin)이라 제외.
const ORG_PAGES = new Map(); // 기관 ID(orgKey) → { instId, count }
{
  const byOrg = new Map();
  for (const c of M.courses) {
    if (!c.org) continue;
    // 이름이 아니라 기관 ID로 묶는다 — 이름만 같은 다른 기관의 과정·취업률이 한 페이지에 섞이지 않게(lib/model.js orgKey).
    const k = orgKey(c);
    if (!byOrg.has(k)) byOrg.set(k, { key: k, org: c.org, insts: [], courses: [], regions: new Set(), certGrade: null, total: 0 });
    const o = byOrg.get(k);
    o.total++;
    if (c.instId) o.insts.push(c.instId);
    if (c.certGrade && !o.certGrade) o.certGrade = c.certGrade;
    if (c.region) o.regions.add(c.region);
    if (isMeaningful(c)) o.courses.push(c);
  }

  for (const o of byOrg.values()) {
    if (o.courses.length < 2) continue; // thin 방지
    const instId = o.insts[0];
    if (!instId) continue;
    ORG_PAGES.set(o.key, { instId, count: o.courses.length });
  }

  // 조건 미달로 빠진 학원의 잔존 페이지 제거 — 지우기 전에 급감 여부를 본다.
  // 정상 churn 실측 하루 최대 4건(학원이 유의미 과정 2개 미만으로 내려감) → 허용 40.
  // ⚠️ 2026-10-04: 개강일 지난 과정 제외(10/1~) 때문에 학원도 유의미 과정 2개 미만으로 떨어져 정상적으로 빠진다
  //    (10/2~10/4 누적 52개 → 빌드 4회 연속 실패). 과정 가드와 같은 원칙으로, raw에 그대로 있고 개강일 지난 회차가
  //    있는 학원은 사유가 확인된 정리로 보고 허용치 계산에서 뺀다. raw에서 아예 사라진 학원(=수집 결손)은 그대로 센다.
  const expiredOrgIds = (() => {
    const todayKST = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
    const ids = new Set();
    for (const r of JSON.parse(fs.readFileSync(path.join(ROOT, 'raw', 'courses-all.json'), 'utf8')))
      if (r.instId && r.startDate && r.startDate < todayKST) ids.add(r.instId);
    // 오늘 수집이 «사라진 과정 정리»로 과정을 지운 학원도 사유 확인분이다(과정 가드의 pruned-ids.json과 같은 원칙).
    // 수집이 끊기거나 검사에 걸린 날은 목록이 비므로 진짜 결손은 그대로 센다.
    const prunedFile = path.join(ROOT, 'raw', 'pruned-org-ids.json');
    if (fs.existsSync(prunedFile)) for (const id of JSON.parse(fs.readFileSync(prunedFile, 'utf8'))) ids.add(id);
    return ids;
  })();
  guardPages(path.join(PUB, 'o'), [...ORG_PAGES.values()].map(p => p.instId), { label: '학원', max: 40, expected: expiredOrgIds });
  fs.rmSync(path.join(PUB, 'o'), { recursive: true, force: true });

  for (const o of byOrg.values()) {
    const page = ORG_PAGES.get(o.key);
    if (!page) continue;
    const list = o.courses.slice().sort((a, b) => (b.emplRate ?? -1) - (a.emplRate ?? -1));
    const rates = M.orgRates.get(o.key);
    const rateRows = rates ? [...rates.entries()].sort((a, b) => b[1].max - a[1].max).map(([catName, r]) => {
      const slug = CAT_SLUG_OF[catName];
      const inner = `<span class="k">${esc(catName)}</span><span class="v">${rateRange(r)}${r.max >= 95 ? '<sup>†</sup>' : ''}</span>`;
      return slug ? `<a class="orate" href="../c/${slug}">${inner}</a>` : `<div class="orate">${inner}</div>`;
    }).join('') : '';

    const regionList = [...o.regions];
    const mainRegion = regionList[0] || '';
    const top = list[0];
    const topCat = top ? (CAT_OF[top.cat] || '') : '';
    const rp = top ? REGION_PAGES.get(`${top.sido}|${top.cat}`) : null; // sido는 모델이 이미 계산해 둠
    const bestRate = rates && rates.size ? Math.max(...[...rates.values()].map(r => r.max)) : null;
    // 지점이 여러 곳이면 주소별로 최대 3개. 주소 캐시가 아직 없으면 대표 과정으로 지도 검색 박스 1개.
    const locs = [...new Map(o.courses.filter(c => c.addr).map(c => [c.addr.addr, c])).values()];
    const locHtml = (locs.length ? locs.slice(0, 3) : o.courses.slice(0, 1)).map(c => locBox(c, o.org)).join('');
    const firstLoc = locs[0] || o.courses.find(c => c.tel);

    const content = `
<nav class="crumb"><a href="../">전체</a>${topCat && CAT_SLUG_OF[topCat] ? ` › <a href="../c/${CAT_SLUG_OF[topCat]}">${topCat}</a>` : ''}</nav>
<div class="dhead"><h1>${esc(o.org)}</h1>
<div class="meta"><span class="org">${esc(regionList.slice(0, 2).join(' · '))}</span></div>
<div class="badges">${o.certGrade ? `<span class="bdg">${o.certGrade}</span>` : ''}<span class="bdg gray">국비지원 과정 ${page.count}개</span></div></div>
${locHtml}
${rateRows ? `<div class="ratebox">
<h2 class="oh">분야별 공시 취업률</h2>
<div class="oratelist">${rateRows}</div>
<div class="why"><p>고용노동부가 고용24에 공시한 <b>${esc(o.org)}</b>의 취업률을 분야별로 모은 거예요. 고용24는 취업률을 과정별이 아니라 <b>학원×NCS 직종</b> 단위로 공시합니다(2024년에 종료한 과정의 실업자 수료생 10명 이상일 때). 여기의 <b>분야는 내배카랭킹이 과정명으로 나눈 자체 분류</b>라서, 한 분야 안에 직종이 여럿이면 공시값도 여럿입니다 — 그런 경우 가장 낮은 값과 높은 값을 «69~88.8%»처럼 함께 적었어요. <b>내가 들을 과정의 공시값</b>은 아래 과정 목록에서 확인하세요.${bestRate != null && bestRate >= 95 ? ' 95% 이상(†)은 수료 인원이 적은 직종에서 나왔을 수 있습니다.' : ''}</p></div></div>` : ''}
<h2 class="oh">모집 중인 국비지원 과정 ${page.count}개</h2>
${list.map((c, i) => courseRow(c, i, 1, { showCat: true })).join('\n')}
${moreBtn(list.length - VISIBLE, '개 과정')}
${footNote()}
${srcNote(1)}
<p class="foot-note"><b>이 학원 관계자이신가요?</b> 표시된 내용이 고용24 공시와 다르거나 정정·삭제가 필요하면 <a href="mailto:hello@naebaeka.com?subject=${enc('[정정 요청] ' + o.org)}">hello@naebaeka.com</a>으로 알려 주세요. 고용24 공시와 대조해 바로잡고 결과를 회신드립니다. <a href="../terms">→ 정정 요청 절차</a></p>
${rp ? `<a class="cta sub" href="../r/${rp.slug}">${rp.name} ${rp.catName} 학원 순위에서 비교하기</a>` : ''}
<div class="seclinks"><h2>내일배움카드 발급·사용 가이드</h2><div class="glist">${guideLinks(CORE_GUIDES, 1)}</div></div>`;

    write(`o/${page.instId}.html`, layout({
      title: `${o.org} 취업률·국비지원 과정 ${page.count}개 | 내배카랭킹`,
      desc: `${o.org}${mainRegion ? `(${mainRegion})` : ''}의 고용노동부 공시 직종별 취업률과 내일배움카드로 수강 가능한 국비지원 과정 ${page.count}개를 정리했습니다.`,
      canonical: `/o/${page.instId}`, content, depth: 1,
      jsonld: {
        '@context': 'https://schema.org', '@type': 'EducationalOrganization', name: o.org,
        ...(mainRegion ? { address: { '@type': 'PostalAddress', addressLocality: mainRegion, addressCountry: 'KR',
          ...(firstLoc && firstLoc.addr ? { streetAddress: firstLoc.addr.addr, ...(firstLoc.addr.zip ? { postalCode: firstLoc.addr.zip } : {}) } : {}) } } : {}),
        ...(firstLoc && firstLoc.tel ? { telephone: firstLoc.tel } : {}),
      },
    }));
  }
  console.log(`학원 페이지: ${ORG_PAGES.size}곳 (유의미 과정 2개 이상)`);
}

// ---------- 검색 인덱스 + 검색 페이지 (/search) ----------
// 사용자 피드백(2026-09-13): 분야 탭으로는 고를 수 있어도 "엑셀"·"포토샵" 같은 과목이나 동네로는 못 찾았다.
// 서버가 없으니 과정 목록을 JSON으로 내보내고 assets/search.js가 브라우저에서 거른다.
// 대상은 /p/ 페이지가 있는 과정(isMeaningful)만 — 검색 결과가 전부 사이트 안으로 이어지게.
// 검색 페이지는 결과가 URL 파라미터로 바뀌는 조회 화면이라 noindex(색인 대상 페이지를 늘리지 않는다).
{
  // 주소는 과정마다 반복되므로 따로 모아 번호로 참조한다(지도 핀용). 좌표는 넣지 않는다 — 브라우저가 실시간 변환.
  const addrs = [], addrNo = new Map();
  const idx = M.courses.filter(isMeaningful)
    .sort((a, b) => trustScore(b) - trustScore(a) || b.emplRate - a.emplRate || (a.costWon || 9e9) - (b.costWon || 9e9))
    .map(c => {
      const op = ORG_PAGES.get(orgKey(c));
      let an = -1;
      if (c.addr) {
        const a = c.addr.addr.replace(/\s*\([^)]*\)\s*/g, ' ').trim(); // 참고항목 「(인계동)」은 변환을 흐린다
        if (!addrNo.has(a)) { addrNo.set(a, addrs.length); addrs.push(a); }
        an = addrNo.get(a);
      }
      // 형식은 assets/search.js 머리 주석과 맞춘다
      return [c.courseId, c.title, c.org || '', op ? op.instId : '', c.cat, sidoName(c.sido), c.gu || '', c.emplRate, c.startDate || '', c.costWon ?? null, c.certGrade || '', an];
    });
  fs.rmSync(path.join(PUB, 's'), { recursive: true, force: true });
  const json = JSON.stringify({ rows: idx, addrs });
  write('s/idx.json', json);

  const quick = ['엑셀', '컴활', '전산회계', '포토샵', '캐드', '바리스타', '한식', '제과제빵', '네일', '피부', '지게차', '용접', '파이썬', '영상편집'];
  const content = `
<header class="hero"><span class="kick">과목 · 학원 · 동네 검색</span>
<h1>배우고 싶은 것,<br><em>우리 동네</em>에서 찾기</h1>
<p class="stat">모집 중인 국비지원 과정 <b>${idx.length.toLocaleString()}</b>개 · ${M.generatedAt} 기준</p></header>
<form class="sform" id="sform" role="search"><input class="sinput" id="sq" type="search" name="q" placeholder="예: 엑셀, 포토샵, 강남구, 학원 이름" autocomplete="off" enterkeyhint="search" aria-label="검색어"><button>검색</button></form>
<div class="sctl"><select id="ssd" aria-label="시·도"><option value="">시·도 전체</option></select><select id="sg" aria-label="시·군·구" disabled><option value="">시·도를 먼저 고르세요</option></select><select id="sc" aria-label="분야"><option value="">분야 전체</option></select><select id="so" aria-label="정렬"><option value="trust">신뢰도순</option><option value="rate">취업률 높은순</option><option value="start">개강 빠른순</option><option value="cost">수강료 낮은순</option></select></div>
<div class="vbar"><div class="seg"><button type="button" data-view="list" class="on">목록</button><button type="button" data-view="map">지도</button></div><button type="button" class="locbtn" id="slocate">📍 내 위치</button></div>
<div id="sorgs"></div>
<p class="scount" id="scount" hidden></p>
<div class="shint" id="shint"><p>과목·학원·동네 이름을 입력하거나, 시·도와 시·군·구만 골라도 목록이 나와요.</p>
<div class="qchips">${quick.map(w => `<a href="search?q=${enc(w)}" data-q="${esc(w)}">${esc(w)}</a>`).join('')}</div></div>
<div id="smapwrap" hidden><div id="smap"></div><p class="mstat" id="mstat"></p><div id="scards"></div>
<p class="foot-note">핀 위치는 고용24에 등록된 훈련 장소 주소를 카카오맵에서 찾은 결과예요. 방문 전 전화로 확인하세요. 내 위치는 브라우저 안에서만 쓰이고 저장되지 않아요.</p></div>
<div id="sres"></div>
${footNote(' 검색 결과도 기본은 신뢰도 순이고, 위에서 취업률·개강일·수강료 순으로 바꿀 수 있어요.')}
<p class="foot-note">취업률이 공시되지 않은 신규 과정·원격 과정은 검색에 나오지 않아요. 전체 과정은 <a href="https://www.work24.go.kr/hr/a/a/1100/trnnCrsInf.do" target="_blank" rel="noopener">고용24</a>에서 볼 수 있습니다.</p>
<script>window.NB_CATS=${JSON.stringify(CAT_OF).replace(/</g, '\\u003c')};window.NB_V=${JSON.stringify(hashOf(json))};window.NB_KAKAO=${JSON.stringify(KAKAO_JS_KEY)};</script>
<script src="map.js?v=${V.map}"></script>
<script src="search.js?v=${V.search}"></script>`;
  write('search.html', layout({
    title: '국비지원 과정 검색 — 과목·학원·동네로 찾기 | 내배카랭킹',
    desc: '엑셀·포토샵·바리스타 같은 과목 이름, 학원 이름, 동네 이름으로 내일배움카드 국비지원 과정을 찾고 취업률로 비교하세요.',
    canonical: '/search', content, noindex: true, noSearch: true,
  }));
  console.log(`검색 인덱스: ${idx.length}건 / ${(json.length / 1024).toFixed(0)}KB(문자 수 기준)`);
}

// ---------- 과정 상세 (유의미한 과정만: 취업률 보유 + 모집중 — thin/마감 페이지 미생성) ----------
// 제외된 과정의 잔존 페이지 제거(게이트 확정) — 지우기 전에 급감 여부를 본다.
// ⚠️ C는 정상 삭제가 매일 발생한다(모집 마감분이 /p/에서 빠짐, 실측 하루 5~25건).
//    그래서 D·F(허용 5)와 달리 넉넉히 잡아야 한다. 고용24 수집이 결손되면 수백~수천 건 단위로 빠진다.
// ⚠️ 2026-10-03: 10/1부터 load()가 개강일 지난 회차를 버리면서 하루 수백 건이 정상적으로 빠진다(10/2 하루 400건 안팎).
//    이것까지 세면 매일 가드에 걸려 빌드가 멈춘다(10/2 두 회차 실패). 그래서 «raw에는 있는데 모든 회차가 개강일을 지난»
//    과정은 사유가 확인된 정리로 보고 허용치 계산에서 뺀다. raw에서 아예 사라진 과정(=수집 결손)은 그대로 센다.
const expiredIds = (() => {
  const todayKST = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
  const alive = new Set(M.courses.map(c => c.courseId));
  const ids = new Set();
  for (const r of JSON.parse(fs.readFileSync(path.join(ROOT, 'raw', 'courses-all.json'), 'utf8')))
    if (r.startDate && r.startDate < todayKST && !alive.has(r.courseId)) ids.add(r.courseId);
  // 오늘 수집이 «사라진 과정 정리»로 raw에서 지운 과정(scripts/collect.js가 남기는 목록)도 사유 확인분이다.
  // 수집이 끊기거나 실패율·커버리지 검사에 걸린 날은 이 목록이 비므로, 진짜 결손은 지금처럼 그대로 센다.
  const prunedFile = path.join(ROOT, 'raw', 'pruned-ids.json');
  if (fs.existsSync(prunedFile)) for (const id of JSON.parse(fs.readFileSync(prunedFile, 'utf8'))) if (!alive.has(id)) ids.add(id);
  return ids;
})();
guardPages(path.join(PUB, 'p'), M.courses.filter(isMeaningful).map(c => c.courseId), { label: '과정 상세', max: 150, expected: expiredIds });
fs.rmSync(path.join(PUB, 'p'), { recursive: true, force: true });
for (const c of M.courses) {
  if (!isMeaningful(c)) continue;
  const catName = CAT_OF[c.cat] || '기타';
  const org = c.org || '훈련기관';
  const others = M.orgRates.get(orgKey(c));
  const otherList = others ? [...others.entries()].filter(([k]) => k !== catName) : [];
  const work24 = `https://www.work24.go.kr/hr/a/a/1100/trnnCrsInf.do`;
  const rp = REGION_PAGES.get(`${c.sido}|${c.cat}`);
  const op = ORG_PAGES.get(orgKey(c)); // 이 학원의 집계 페이지(있는 경우)
  const rateBlock = c.emplRate != null ? `
<div class="ratebox">
<div class="rline"><span class="huge">${c.emplRate}%${c.emplRate >= 95 ? '<sup>†</sup>' : ''}</span><span class="rlb">학원 취업률<br><span style="font-weight:400;color:var(--mut);font-size:11.5px">${esc(org)} · 고용24 공시</span></span></div>
<div class="why"><h2>이 취업률, 무슨 뜻인가요?</h2>
"이 과정을 들으면 ${c.emplRate}% 취업"이라는 뜻이 <b>아닙니다</b>. 고용노동부는 취업률을 과정별이 아니라 <b>학원×직종 단위</b>로 공시합니다. 이 숫자는 ${esc(org)}이(가) 2024년에 배출한 <b>이 과정과 같은 직종의 실업자 수료생(10명 이상)</b> 중 취업한 비율이에요.${c.emplRate >= 95 ? ' 100%에 가까운 수치는 수료 인원이 적은 소규모 기관에서 나오기 쉽습니다.' : ''}
 그래도 모든 학원이 같은 기준으로 공시되기 때문에, <b>"수료생이 실제로 취업까지 가는 학원"</b>을 고르는 신호로는 유용합니다.
${otherList.length ? `<p class="orgrates">📊 이 학원의 다른 분야 취업률: ${otherList.map(([k, v]) => `<b>${k}</b> ${rateRange(v)}`).join(' · ')} <span style="color:var(--mut)">(분야는 자체 분류, 범위는 그 분야 과정들의 공시값)</span></p>` : ''}
</div></div>` : `
<div class="ratebox"><div class="rline"><span class="rlb">취업률 공시 없음</span></div>
<div class="why">신규 개설 과정이거나 수료자가 10명 미만이어서 아직 취업률이 공시되지 않은 과정이에요. 나쁘다는 뜻이 아니라 <b>데이터가 없다</b>는 뜻입니다 — 학원 상담 시 이전 기수 취업 현황을 직접 물어보세요.</div></div>`;

  const content = `
<nav class="crumb"><a href="../">전체</a> › <a href="../c/${c.cat}">${catName}</a></nav>
<div class="dhead"><h1>${esc(c.title)}</h1>
<div class="meta"><span class="org">${esc(org)}</span><span>${esc(c.region || '')}</span></div>
<div class="badges">${c.status === '모집중' ? '<span class="bdg red">모집중</span>' : ''}${c.certGrade ? `<span class="bdg">${c.certGrade}</span>` : ''}<span class="bdg gray">${catName}</span>${c.remote ? '<span class="bdg gray">원격</span>' : ''}</div></div>
${rateBlock}
<div class="facts">
<div class="fact"><div class="k">개강</div><div class="v">${c.startDate || '-'}</div></div>
<div class="fact"><div class="k">종강</div><div class="v">${c.endDate || '-'}</div></div>
<div class="fact"><div class="k">훈련시간</div><div class="v">${esc(c.hours || '-')}</div></div>
<div class="fact"><div class="k">수강료 (지원 전)</div><div class="v">${won(c.costWon)}</div></div>
</div>
${locBox(c, org)}
<p class="foot-note">수강료는 정부지원 전 금액이에요. 내일배움카드를 쓰면 일반 과정은 보통 45~100%가 지원되지만, 과정 유형과 개인 조건에 따라 달라집니다(요양보호사 등 돌봄 특화과정은 90%를 먼저 부담한 뒤 취업 후 환급). 정확한 자부담금·수강신청은 고용24에서 확인하세요.</p>
${srcNote(1)}
<a class="cta" href="${work24}" target="_blank" rel="noopener">고용24에서 이 과정 검색하기</a>
${op ? `<a class="cta sub" href="../o/${op.instId}">${esc(org)}의 다른 과정 ${op.count - 1}개 · 분야별 취업률 보기</a>` : ''}
<a class="cta sub" href="../c/${c.cat}">${catName} 취업률 순위 전체 보기</a>
${rp ? `<a class="cta sub" href="../r/${rp.slug}">${rp.name} ${rp.catName} 학원 순위 (${rp.count}개) 보기</a>` : ''}
<div class="seclinks"><h2>내일배움카드 발급·사용 가이드</h2><div class="glist">${guideLinks(CORE_GUIDES, 1)}</div></div>`;

  write(`p/${c.courseId}.html`, layout({
    title: `${c.title} — ${org} 취업률·수강료 | 내배카랭킹`,
    desc: `${org}의 ${c.title} 과정 정보. ${c.emplRate != null ? `학원 취업률 ${c.emplRate}%, ` : ''}수강료 ${won(c.costWon)}, ${c.startDate || ''} 개강. 내일배움카드 사용 가능.`,
    canonical: `/p/${c.courseId}`, content, depth: 1,
    jsonld: { '@context': 'https://schema.org', '@type': 'Course', name: c.title, provider: { '@type': 'Organization', name: org }, ...(c.costWon != null ? { offers: { '@type': 'Offer', price: c.costWon, priceCurrency: 'KRW' } } : {}) },
  }));
}

// ---------- 가이드 (예약발행: date <= 오늘 KST — 목록은 파일 상단에서 계산됨) ----------
// 예약발행 게이트를 확정적으로: 가이드 디렉토리를 비우고 발행 도래분만 재생성 (미래분 잔존 방지)
fs.rmSync(path.join(PUB, 'g'), { recursive: true, force: true });
for (const g of pubGuides) {
  const content = `
<nav class="crumb"><a href="../">홈</a> › <a href="./">가이드</a></nav>
<article class="art"><h1>${esc(g.title)}</h1><p class="date">${g.date} · Jason Jung</p>
${g.body}
<p class="foot-note">글쓴이: <b>Jason Jung</b> — 내배카랭킹을 만들고 운영하는 1인 웹 개발자. 교육·취업 전문가는 아니며, 글의 수치는 모두 고용노동부 고용24 공시 데이터에서 가져옵니다. <a href="../about">→ 만든 사람과 데이터 원칙</a></p>
</article>
<a class="cta sub" href="../">전체 취업률 랭킹 보기</a>`;
  write(`g/${g.slug}.html`, layout({
    title: `${g.title} | 내배카랭킹`, desc: g.desc,
    canonical: `/g/${g.slug}`, content, depth: 1,
    jsonld: { '@context': 'https://schema.org', '@type': 'Article', headline: g.title, datePublished: g.date, author: { '@type': 'Person', name: 'Jason Jung', jobTitle: 'Web developer', url: `${ORIGIN}/about` }, publisher: { '@type': 'Organization', name: '내배카랭킹', url: ORIGIN } },
  }));
}
{
  const list = pubGuides.map(g => `<a href="${g.slug}"><div class="t">${esc(g.title)}</div><div class="d">${esc(g.desc)}</div></a>`).join('');
  write('g/index.html', layout({
    title: '국비지원·내일배움카드 가이드 | 내배카랭킹',
    desc: '내일배움카드 자격·사용처·자부담금·취업률 읽는 법 등 국비지원 훈련 가이드 모음.',
    canonical: '/g/', depth: 1,
    content: `<header class="hero"><span class="kick">가이드</span><h1>국비지원, 제대로<br><em>알고 쓰는 법</em></h1></header><div class="glist">${list}</div>`,
  }));
}

// ---------- 필수 3종: 소개 · 개인정보처리방침 ----------
write('about.html', layout({
  title: '내배카랭킹 소개 — 만든 사람과 데이터 원칙', desc: '내배카랭킹은 웹 개발자 Jason Jung이 혼자 만들고 운영하는 정보 서비스입니다. 고용노동부 고용24 공시 취업률을 그대로 옮겨, 국비지원 훈련과정을 자체 기준으로 분류·정렬해 비교합니다.',
  canonical: '/about',
  jsonld: {
    '@context': 'https://schema.org', '@type': 'AboutPage', url: `${ORIGIN}/about`,
    mainEntity: {
      '@type': 'Person', name: 'Jason Jung', jobTitle: 'Web developer',
      email: 'hello@naebaeka.com', url: `${ORIGIN}/about`,
      knowsAbout: ['국민내일배움카드', '고용노동부 훈련기관 취업률 공시 데이터', '국비지원 직업훈련 과정 비교'],
      worksFor: { '@type': 'Organization', name: '내배카랭킹', url: ORIGIN },
    },
  },
  content: `<article class="art"><h1>내배카랭킹 소개</h1>
<p><b>내배카랭킹</b>은 내일배움카드로 수강할 수 있는 전국 국비지원 훈련과정을 <b>실제 취업률</b>로 비교하는 정보 서비스입니다.</p>
<h2>만든 사람</h2>
<p>내배카랭킹은 웹 개발자 <b>Jason Jung</b>이 혼자 만들고 운영합니다. 데이터 수집기와 순위 계산, 페이지 생성, 가이드 글까지 전부 직접 만듭니다.</p>
<p>분명히 해 둘 것이 있습니다. <b>저는 교육 전문가도, 취업 상담사도 아닙니다.</b> 직업훈련이나 고용 분야의 자격·경력이 있는 사람이 아니라, 공개된 데이터를 읽고 검증해서 비교 가능한 형태로 정리하는 개발자입니다. 그래서 이 사이트는 제 의견이나 추천을 얹는 대신, 고용노동부가 공시한 수치를 산출 기준과 함께 그대로 보여주는 것을 원칙으로 합니다. 어떤 숫자든 출처가 궁금하시면 메일을 주세요 — 어디서 가져왔는지 보여드리겠습니다.</p>
<h2>왜 만들었나</h2>
<p>국비 과정을 검색하면 학원 홍보 글이 대부분이고, 정작 판단에 필요한 "이 학원 수료생이 실제로 취업하는가"는 찾기 어렵습니다. 그 데이터는 고용노동부가 이미 공시하고 있지만 흩어져 있어 비교가 어렵습니다. 내배카랭킹은 이 공시 데이터를 매일 수집해 분야별·지역별 순위로 재구성합니다.</p>
<h2>데이터 원칙</h2>
<ul>
<li>취업률 숫자는 고용노동부 고용24 공시값을 그대로 옮깁니다 — 평균을 내거나 추정하지 않습니다</li>
<li><b>분야 구분과 정렬 순서는 내배카랭킹의 자체 기준</b>입니다. 분야는 과정명으로 나눈 것이라 고용24의 NCS 직종과 다르고, 순서는 취업률에 기관 인증과 표본 신뢰도를 반영한 «신뢰도 순»입니다. 고용노동부가 매긴 순위가 아닙니다</li>
<li>학원 단위 집계는 고용24의 훈련기관 ID 기준입니다(이름이 같아도 기관이 다르면 따로 집계)</li>
<li>데이터는 하루 한 번 수집합니다. 모집 상태·일정·수강료는 수집 이후 바뀔 수 있어 고용24가 기준입니다</li>
<li>취업률은 학원×직종 단위임을 모든 페이지에 명시합니다</li>
<li>95% 이상 수치에는 소표본 가능성(†)을 표기합니다</li>
<li>특정 학원과 직접 제휴·광고 계약을 맺지 않습니다. 운영을 위해 Google 애드센스 광고가 표시될 수 있으며, 광고는 순위와 취업률 표시에 영향을 주지 않습니다</li>
</ul>
<h2>고지</h2>
<p>본 사이트는 고용노동부·고용24와 무관한 비공식 정보 서비스입니다. 수강 신청·자부담금 확인 등 공식 절차는 고용24(work24.go.kr)에서 진행하세요.</p>
<h2>틀린 내용·정정 요청</h2>
<p>표시된 내용이 고용24 공시와 다르면 <b>hello@naebaeka.com</b>으로 알려 주세요. 훈련기관 관계자의 정정·삭제 요청도 같은 주소로 받습니다. 절차는 <a href="terms">이용안내·정정 요청</a>에 있습니다.</p>
<h2>문의</h2>
<p>hello@naebaeka.com</p></article>`,
}));
write('terms.html', layout({
  title: '이용안내·정정 요청 | 내배카랭킹', desc: '내배카랭킹의 정보 제공 범위, 데이터 기준, 틀린 내용의 정정·삭제 요청 절차 안내.',
  canonical: '/terms',
  content: `<article class="art"><h1>이용안내·정정 요청</h1>
<h2>이 사이트가 하는 일</h2>
<p>내배카랭킹은 고용노동부 고용24에 공시된 국비지원 훈련과정 정보를 모아 비교하기 쉽게 재구성한 <b>개인 운영 정보 서비스</b>입니다. 고용노동부·고용24·한국고용정보원과 무관하며, 수강 신청·상담·알선을 하지 않습니다. 특정 훈련기관에서 대가를 받고 순서를 바꾸는 일도 없습니다.</p>
<h2>데이터 기준</h2>
<ul>
<li>취업률은 고용24 공시값을 그대로 옮깁니다. 분야 구분과 정렬 순서(신뢰도 순)는 내배카랭킹의 자체 기준입니다.</li>
<li>수집은 하루 한 번입니다. 각 페이지의 «수집일» 이후에 고용24에서 바뀐 모집 상태·일정·수강료는 반영되지 않았을 수 있습니다.</li>
<li>수강을 결정하기 전에 반드시 <a href="https://www.work24.go.kr" target="_blank" rel="noopener">고용24</a>와 훈련기관에서 최종 내용을 확인하세요.</li>
</ul>
<h2>틀린 내용의 정정·삭제 요청</h2>
<p>수집·표시 과정에서 오류가 생길 수 있습니다. 틀린 내용을 발견하셨거나, 훈련기관 관계자로서 정정·삭제를 원하시면 아래처럼 알려 주세요.</p>
<ol>
<li><b>hello@naebaeka.com</b>으로 해당 페이지 주소와 틀린 부분(가능하면 고용24 화면)을 보내 주세요.</li>
<li>접수하면 고용24 공시와 대조합니다. 사실 확인에 시간이 걸리는 경우 그동안 해당 표시를 내려 둡니다.</li>
<li>확인되는 대로 바로잡고 결과를 회신드립니다.</li>
</ol>
<h2>책임의 범위</h2>
<p>운영자는 정보를 정확하게 유지하려고 노력하지만, 모든 내용이 항상 최신이고 오류가 없다고 보증하지는 못합니다. 이 사이트의 정보는 참고용이며, 수강 여부와 그에 따른 결과에 대한 판단은 이용자에게 있습니다. 운영자의 고의 또는 중대한 과실로 생긴 손해에 대한 책임까지 배제하는 것은 아닙니다.</p>
<h2>출처와 저작권</h2>
<p>훈련과정·취업률 정보의 출처는 고용노동부 고용24(work24.go.kr)입니다. 사이트의 글과 화면 구성은 운영자가 작성했습니다.</p>
<p class="small">시행일: 2026-10-01 · 운영자 Jason Jung · hello@naebaeka.com</p></article>`,
}));
write('privacy.html', layout({
  title: '개인정보처리방침 | 내배카랭킹', desc: '내배카랭킹 개인정보처리방침 및 쿠키 사용 안내.',
  canonical: '/privacy',
  content: `<article class="art"><h1>개인정보처리방침</h1>
<p>내배카랭킹(이하 "사이트")은 회원가입 없이 이용하는 정보 서비스입니다. 사이트가 이용자에게서 직접 받는 개인정보는 <b>문의·정정 요청 메일</b>뿐이며, 그 밖에는 아래의 통계 도구가 방문 기록을 자동으로 수집합니다.</p>
<h2>문의 메일</h2>
<p>hello@naebaeka.com으로 메일을 보내시면 <b>이메일 주소와 메일 내용</b>을 받게 됩니다. 문의에 답하고 틀린 내용을 바로잡는 데에만 쓰고, 제3자에게 제공하지 않습니다. 처리가 끝난 뒤 1년간 보관하고(정정 이력 확인용) 삭제합니다. 그 전에 삭제를 원하시면 같은 주소로 요청해 주세요.</p>
<h2>쿠키 및 광고</h2>
<p>사이트는 Google 애드센스 광고를 게재할 수 있습니다. Google을 포함한 제3자 광고 사업자는 쿠키를 사용해 이용자의 이전 방문 기록을 바탕으로 광고를 게재할 수 있습니다. Google의 광고 쿠키 사용으로 이용자에게 맞춤형 광고가 제공될 수 있으며, 이용자는 <a href="https://adssettings.google.com" rel="noopener" target="_blank">Google 광고 설정</a>에서 맞춤 광고를 해제할 수 있습니다.</p>
<h2>통계 도구</h2>
<p>서비스 개선을 위해 <b>Google Analytics(GA4)</b>, Cloudflare Web Analytics, 검색엔진 웹마스터 도구(Google Search Console·네이버 서치어드바이저) 등의 방문 통계 도구를 사용합니다. 이 과정에서 쿠키가 사용될 수 있으며, 수집되는 정보는 개인을 식별하지 않는 통계 정보(방문 수·페이지·유입 경로 등)입니다. Google Analytics의 데이터 수집을 원치 않으시면 <a href="https://tools.google.com/dlpage/gaoptout" rel="noopener" target="_blank">Google 애널리틱스 차단 브라우저 부가기능</a>을 이용할 수 있습니다.</p>
<h2>위치 정보</h2>
<p>검색 페이지의 <b>「내 위치」</b> 기능을 누르면 브라우저가 위치 권한을 묻고, 허용한 경우에만 현재 위치를 사용합니다. 위치는 가까운 학원을 정렬하고 해당 시·군·구를 고르기 위해 이용자의 브라우저 안에서만 쓰이며, 사이트가 서버로 받거나 저장하지 않습니다. 이 과정에서 지도 표시와 행정구역 확인을 위해 좌표가 <b>카카오맵 API</b>로 전달됩니다.</p>
<h2>국외 이전·처리 위탁</h2>
<p>위 통계·지도 도구와 사이트 호스팅 과정에서 접속 기록(IP 주소, 브라우저·기기 정보, 방문한 페이지, 쿠키 식별자)이 아래 사업자의 서버에서 처리될 수 있습니다.</p>
<ul>
<li><b>Google LLC</b>(미국) — Google Analytics 방문 통계, 광고 게재 시 Google 애드센스</li>
<li><b>Cloudflare, Inc.</b>(미국) — 사이트 호스팅·전송, 방문 통계</li>
<li><b>주식회사 카카오</b>(대한민국) — 지도 표시와 주소·좌표 변환(「내 위치」를 누른 경우 좌표 포함)</li>
</ul>
<p>쿠키 저장을 원치 않으면 브라우저 설정에서 쿠키를 차단할 수 있고, 그래도 사이트 이용에는 지장이 없습니다.</p>
<h2>개인정보 보호책임자·문의</h2>
<p>운영자 Jason Jung · hello@naebaeka.com</p>
<p class="small">시행일: 2026-07-12 · 개정: 2026-10-01(문의 메일·국외 처리 항목 추가)</p></article>`,
}));

// ---------- 404 복구 맵 (gone/) ----------
// 왜 필요한가: /p/ 상세는 isMeaningful(취업률 보유 + 비원격 + 모집중)만 생성하므로,
// 모집이 마감되면 그날 빌드에서 페이지가 사라진다(실측 일 5~25건). 그런데 네이버 색인은
// 그보다 느리게 갱신돼 이용자가 죽은 URL로 착지한다 — 2026-08-30 실측으로 404 페이지가
// 주간 조회 1위(38회, 사이트 전체 조회의 약 9%)였고, C의 유입은 사실상 전량 네이버라 손실이 컸다.
// 삭제된 과정도 raw 피드에는 status=null(마감)로 남아 있어 학원·직종을 그대로 알 수 있다.
// 그래서 "지워진 URL → 그 과정의 학원/직종" 매핑을 내보내 404에서 이어갈 곳을 제시한다.
// ⛔ 묘비(tombstone) 페이지를 새로 만들지 않는다 — C의 병목은 크롤 예산(발견됨-미색인 1만+)이라
//    색인 대상 페이지를 늘리면 역효과다. 그래서 HTML이 아니라 JSON 자산으로만 낸다(robots에서 차단).
let GONE_CATS = {};
{
  const LIVE_P = new Set(M.courses.filter(isMeaningful).map(c => c.courseId));
  const LIVE_C = new Set(M.cats.filter(c => c.slug !== 'etc' && c.ranked.length >= 3).map(c => c.slug));
  const LIVE_O = new Set([...ORG_PAGES.values()].map(p => p.instId));
  GONE_CATS = Object.fromEntries([...LIVE_C].map(s => [s, CAT_OF[s] || s]));

  // 학원별 대표 직종·살아있는 과정 1건 (학원 페이지가 없는 instId 착지용)
  const orgInfo = new Map(); // org명 → { cats: Map<slug,count>, live: courseId|null, insts: Set }
  for (const c of M.courses) {
    if (!c.org) continue;
    if (!orgInfo.has(c.org)) orgInfo.set(c.org, { cats: new Map(), live: null, insts: new Set() });
    const o = orgInfo.get(c.org);
    if (c.instId) o.insts.add(c.instId);
    if (LIVE_C.has(c.cat)) o.cats.set(c.cat, (o.cats.get(c.cat) || 0) + 1);
    if (!o.live && LIVE_P.has(c.courseId)) o.live = c.courseId;
  }
  const mainCat = o => { const e = [...o.cats.entries()].sort((a, b) => b[1] - a[1])[0]; return e ? e[0] : ''; };

  // 값은 바이트를 아끼려고 배열 + 선두 타입 태그로 둔다. 404 스크립트가 이 형식을 읽는다.
  //   과정: ['c', 제목, 학원명, 직종slug, 학원페이지instId|'', 사유코드]
  //   학원: ['o', 학원명, 직종slug, 살아있는 과정 courseId|'']
  // 사유코드 1=모집마감 · 2=원격과정 · 3=취업률 미공시
  const gone = new Map();
  for (const c of M.courses) {
    if (LIVE_P.has(c.courseId)) continue;
    const reason = c.status !== '모집중' ? 1 : c.remote ? 2 : 3;
    const op = ORG_PAGES.get(orgKey(c));
    gone.set(c.courseId, ['c', c.title || '', c.org || '', LIVE_C.has(c.cat) ? c.cat : '', op ? op.instId : '', reason]);
  }
  for (const [org, o] of orgInfo) {
    for (const instId of o.insts) {
      if (LIVE_O.has(instId) || gone.has(instId)) continue; // 살아있는 학원 페이지는 건드리지 않음
      gone.set(instId, ['o', org, mainCat(o), o.live || '']);
    }
  }

  // ID 끝 2자리로 샤딩 — 방문자가 1MB를 통째로 받지 않게 한다(404 착지 시에만 ~10KB 1개 요청)
  fs.rmSync(path.join(PUB, 'gone'), { recursive: true, force: true });
  const shards = new Map();
  for (const [k, v] of gone) {
    const s = k.slice(-2);
    if (!shards.has(s)) shards.set(s, {});
    shards.get(s)[k] = v;
  }
  let bytes = 0;
  for (const [s, obj] of shards) {
    const json = JSON.stringify(obj);
    bytes += json.length;
    write(`gone/${s}.json`, json);
  }
  console.log(`gone: ${gone.size}건 / ${shards.size}샤드 / 합계 ${(bytes / 1024).toFixed(0)}KB (샤드 평균 ${(bytes / 1024 / (shards.size || 1)).toFixed(1)}KB)`);
}

// ---------- 404 (CF Pages가 미매칭 경로에 404 상태로 서빙 — soft-404 방지) ----------
// 착지한 URL이 '지워진 과정/학원'이면 gone/ 맵을 조회해 이어갈 곳(학원 페이지·직종 순위)을 제시한다.
// 응답코드는 그대로 404를 유지한다 — 페이지는 실제로 없는 게 맞고, soft-200으로 바꾸면 안 된다.
// ⚠️ 아래는 템플릿 리터럴이라 정규식 백슬래시를 `\\` 로 이스케이프해야 한다.
//    `\/` 로 쓰면 리터럴이 `/` 로 삼켜져 정규식이 깨진 채 배포된다(2026-08-30에 실제로 한 번 냈다).
const gone404 = `<script>
(function(){
  var CATS=${JSON.stringify(GONE_CATS)};
  var m=decodeURIComponent(location.pathname).match(/^\\/(p|o)\\/([A-Za-z0-9]+)(?:\\.html)?\\/?$/);
  if(!m) return;
  var kind=m[1], key=m[2];
  fetch('/gone/'+key.slice(-2)+'.json').then(function(r){return r.ok?r.json():null}).then(function(j){
    var e=j&&j[key]; if(!e) return;
    var box=document.getElementById('recover'); if(!box) return;
    var esc=function(t){var d=document.createElement('div');d.textContent=t==null?'':t;return d.innerHTML};
    var card=function(t,o,w){return '<div class="gonebox"><div class="gt">'+esc(t)+'</div>'+(o?'<div class="go">'+esc(o)+'</div>':'')+'<div class="gw">'+w+'</div></div>'};
    var h='', links='';
    if(e[0]==='c'){
      var title=e[1], org=e[2], cat=e[3], inst=e[4], reason=e[5];
      h=card(title, org, {1:'모집이 마감돼 지금은 신청할 수 없는 과정이에요.',2:'원격(온라인) 과정이라 취업률 순위에서 빠져 있어요.',3:'수료자가 적어 아직 취업률이 공시되지 않은 과정이에요.'}[reason]||'');
      if(inst) links+='<a class="cta" href="/o/'+inst+'">'+esc(org)+'의 다른 과정 · 분야별 취업률 보기</a>';
      if(cat&&CATS[cat]) links+='<a class="cta'+(inst?' sub':'')+'" href="/c/'+cat+'">'+esc(CATS[cat])+' 취업률 순위 전체 보기</a>';
    } else {
      var org2=e[1], cat2=e[2], live=e[3];
      h=card(org2, '', '취업률이 공시된 과정이 1개 이하라 학원 집계 페이지가 없어요.');
      if(live) links+='<a class="cta" href="/p/'+live+'">'+esc(org2)+'의 과정 보기</a>';
      if(cat2&&CATS[cat2]) links+='<a class="cta'+(live?' sub':'')+'" href="/c/'+cat2+'">'+esc(CATS[cat2])+' 취업률 순위 전체 보기</a>';
    }
    if(!links) return;
    box.innerHTML=h+links;
    var home=document.getElementById('home404'); // 복구 링크가 뜨면 홈은 보조 버튼으로 내린다
    if(home) home.className='cta sub';
    var g=document.getElementById('generic404'); // 카드가 구체적으로 설명하므로 일반 문구는 뺀다
    if(g) g.style.display='none';
    if(window.gtag) gtag('event','gone_recovered',{kind:kind,reason:e[0]==='c'?e[5]:0});
  }).catch(function(){});
})();
<\/script>`;

write('404.html', layout({
  title: '페이지를 찾을 수 없어요 (404) | 내배카랭킹',
  desc: '요청하신 페이지가 없거나 마감된 과정일 수 있습니다.',
  canonical: '/404', abs: true,
  content: `<header class="hero"><span class="kick">404</span>
<h1>페이지를 찾을 수 없어요</h1>
<p class="stat" id="generic404">주소가 바뀌었거나, 모집이 마감된 과정일 수 있어요.</p></header>
<div id="recover"></div>
<a class="cta" id="home404" href="/">취업률 랭킹 홈으로</a>
<a class="cta sub" href="/g/">국비지원 가이드 보기</a>${gone404}`,
}));

// ---------- style + robots + sitemap ----------
for (const f of ['style.css', 'search.js', 'filters.js', 'map.js']) fs.copyFileSync(path.join(ROOT, 'assets', f), path.join(PUB, f));
// gone/ 은 404 복구용 JSON 자산이라 크롤 대상이 아니다 — C의 병목이 크롤 예산이라 명시적으로 막는다.
write('robots.txt', `User-agent: *\nAllow: /\nDisallow: /gone/\nDisallow: /s/\n\nSitemap: ${ORIGIN}/sitemap.xml\n`);
{
  const urls = ['/', '/about', '/terms', '/g/'];
  for (const g of pubGuides) urls.push(`/g/${g.slug}`);
  for (const c of M.cats) if (c.slug !== 'etc' && c.ranked.length >= 3) urls.push(`/c/${c.slug}`);
  for (const rc of M.regionCats) urls.push(`/r/${SIDO_SLUG[rc.sido] || rc.sido}-${rc.catSlug}`);
  for (const p of ORG_PAGES.values()) urls.push(`/o/${p.instId}`);
  for (const c of M.courses) if (isMeaningful(c)) urls.push(`/p/${c.courseId}`);
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls.map(u => `<url><loc>${ORIGIN}${u}</loc><lastmod>${M.generatedAt}</lastmod></url>`).join('\n') + '\n</urlset>';
  write('sitemap.xml', xml);
  console.log(`sitemap: ${urls.length} URLs`);
}

console.log(`빌드 완료 — index 1, 분야 ${M.cats.filter(c => c.slug !== 'etc' && c.ranked.length >= 3).length}, 지역×분야 ${M.regionCats.length}, 상세 ${M.courses.filter(isMeaningful).length}(유의미)`);
