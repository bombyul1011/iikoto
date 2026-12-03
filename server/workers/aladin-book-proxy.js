// 책 페이지 수 프록시 — 카카오 책 검색으로 얻은 ISBN을 받아 페이지 수만 돌려줌. 응답 형식 {pageCount}는 예전과 같음(앱 수정 불필요).
// 2026-12-02: 알라딘 OpenAPI가 2026-10-30 종료되어 국립중앙도서관 ISBN 서지정보 API(seoji)로 교체.
//   - 인증키는 코드에 넣지 않고 Cloudflare 워커 설정의 비밀값(Secret) NL_CERT_KEY에 넣는다.
//     (대시보드: 이 워커 → Settings → Variables and Secrets → Add → Type: Secret, Name: NL_CERT_KEY)
//   - PAGE 값은 "376 p." 같은 글자라 숫자만 뽑아 씀. 못 찾으면 pageCount:null(앱은 수동 입력으로 둠).
// 사용 예: https://aladin-book-proxy.faith-003.workers.dev/?isbn=9791141691370

const ALLOWED_ORIGIN = '*';

export default {
  async fetch(request, env) {
    const corsHeaders = {
      'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    };
    const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
      status,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
    });

    if (request.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });

    const url = new URL(request.url);
    const isbn = (url.searchParams.get('isbn') || '').replace(/[^0-9Xx]/g, '');
    if (!isbn) return json({ error: 'isbn 파라미터가 필요합니다' }, 400);
    if (!env.NL_CERT_KEY) return json({ pageCount: null, error: '인증키(NL_CERT_KEY)가 설정되지 않음' }, 500);

    const api = `https://www.nl.go.kr/seoji/SearchApi.do?cert_key=${encodeURIComponent(env.NL_CERT_KEY)}`
      + `&result_style=json&page_no=1&page_size=1&isbn=${isbn}`;

    try {
      const res = await fetch(api);
      if (!res.ok) return json({ pageCount: null, error: `국립중앙도서관 조회 실패 (${res.status})` }, 502);
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); }
      catch (e) { return json({ pageCount: null, error: '응답을 읽지 못함', raw: text.slice(0, 300) }, 502); }
      const doc = (data.docs || [])[0];
      const m = doc && String(doc.PAGE || '').match(/\d+/);
      const pageCount = m ? parseInt(m[0], 10) : null;
      return json({ pageCount, found: !!doc, error: data.ERR_MESSAGE || data.RESULT || null });
    } catch (e) {
      return json({ pageCount: null, error: '프록시 요청 중 오류', detail: String(e) }, 500);
    }
  },
};
