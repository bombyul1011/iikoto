# server/ — 이이코토 서버 쪽 보관본

앱(본앱·아카이브앱·이이타비)과 따로 배포되는 서버 코드와 DB 설정을 모아 둔 곳입니다.
**여기 있는 파일은 배포에 쓰이지 않습니다.** 실제 동작은 Supabase와 Cloudflare에 배포된 버전이 기준이고,
이 폴더는 프로젝트에 문제가 생겼을 때 기능을 다시 세우기 위한 복원용 사본입니다(감사 P2-14, 2026-11-16 작성).

| 위치 | 내용 | 배포처 |
|---|---|---|
| `functions/send-alerts/` | 알림 생성·푸시 발송 (v43, 예약 작업 비밀값 검사, 5분 여유 창·일시 실패 재시도, 할일 존재 확인·자정 넘긴 리듬) | Supabase Edge Function |
| `functions/materialize-recurring/` | 반복 할일·일정 실체화 (v6, 예약 작업 비밀값 검사, 한국 날짜 기준) | Supabase Edge Function |
| `functions/weekly-backup/` | 주간 자동 백업 → R2 `backups/` (v1, 아래 '자동 백업' 참고) | Supabase Edge Function |
| `functions/compare-calendars/` | 애플 캘린더 → 이이코토 일정 동기화 (v7, 예약 작업 비밀값 또는 앱 키 검사, `ics.ts` 포함) | Supabase Edge Function |
| `functions/scrap-title/` | 스크랩 링크의 제목 가져오기 (v2, 앱 키 검사, 외부 웹 주소만 허용. 단축어용 DB 함수 scrap_title_parse와 제목 규칙이 같으니 함께 고칠 것) | Supabase Edge Function |
| `workers/iikoto-img-proxy.js` | 포스터·표지 이미지 중계 | Cloudflare Worker |
| `workers/ocr-prox.js` | 구글 비전 OCR 중계 | Cloudflare Worker |
| `workers/aladin-book-proxy.js` | 책 페이지 수 조회 — 2026-12-02 알라딘 OpenAPI 종료로 국립중앙도서관 ISBN 서지정보 API로 교체(인증키는 워커 Secret `NL_CERT_KEY`, 워커 이름은 그대로) | Cloudflare Worker |
| `../worker-photo-proxy.js` (저장소 루트) | 사진 올리기·보기·지우기 (R2) | Cloudflare Worker |
| `db/schema.sql` | 표·제약·인덱스 (식사는 `meal_entries` 끼니당 1행, 먹고 싶은 메뉴·레시피는 `menu_library` 메뉴당 1행, 웰니스 허브 몸 측정 `body_records` 날짜당 1행·식재료 `pantry_items`, 스크랩 `scraps`) | Supabase DB |
| `db/policies.sql` | 접근 정책(RLS) — 3단계 전환 전 원래 상태 | Supabase DB |
| `db/functions.sql` | DB 함수·트리거 | Supabase DB |
| `db/cron.sql` | 예약 작업(pg_cron) | Supabase DB |

## 들어 있지 않은 것 (비밀값)

공개 저장소라 비밀값은 넣지 않았습니다. 복원할 때 각 배포처에 다시 등록해야 합니다.

- Supabase 함수 비밀값: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `ICAL_SCHEDULE`, `ICAL_TRAVEL`, `ICAL_WORK`
- Supabase vault: `anon_key_for_cron`, `briefing_fire_token`, `cron_secret`(예약 작업 전용, 복원 시 `vault.create_secret(encode(gen_random_bytes(32),'hex'),'cron_secret')`로 새로 만들면 됨), `app_key_hash`(앱 키의 sha256 = 앱 설정의 등록 코드)
- Cloudflare 워커 비밀값: `APP_KEY_HASH`(사진·OCR 둘 다, 앱 키 sha256), `GOOGLE_VISION_API_KEY`(OCR), R2 바인딩 `PHOTO_BUCKET`
- 파일 안에서 `<...>`로 가린 값: 알라딘 TTB 키, 이이타비 접근키 해시, 아침 브리핑 예약 실행 주소

## 갱신 규칙

서버 함수·워커·DB 정책을 바꿔 배포했으면 이 폴더의 해당 파일도 같은 내용으로 고쳐 둡니다.
기록 데이터 자체의 백업은 여기가 아니라 설정탭의 전체 백업 파일과 서버 안 사본(`backup_YYYYMMDD` 스키마)에 있습니다.

## 서버 전체 잠금 (2026-11-20)
- 웰니스 몸 탭 목표선은 ai_cache `body_goal`(JSON: label·fat_pct·muscle·weight_lo·weight_hi·waist) — 인바디 갱신 때 Claude가 고쳐 씀.
- 모든 REST 요청은 `public.require_app_key()`(pre-request)를 거침. 앱 키 없으면 401.
- 서버 함수(service_role)는 통과. 새 기기는 설정 → 앱 키를 먼저 넣어야 기록이 보임.
- 비상 해제: `alter role authenticator reset pgrst.db_pre_request; notify pgrst, 'reload config';`

## 자동 백업 (2026-11-20, 감사 4단계)
- `functions/weekly-backup/` — 매주 일요일 04:00 KST(cron `weekly-backup-sun-0400kst`). 모든 표를 `iikoto-backup` v1 형식(앱 수동 백업과 동일)으로 gzip해 R2 `backups/iikoto-YYYY-MM-DD.json.gz`에 저장. 결과는 `backup_log`, 실패 시 alerts(`backup_failed`) 푸시.
- 보관: 최근 8개 + 그 이전은 달마다 1개씩 12개월(워커가 저장 직후 정리). 1회 약 0.35MB.
- 내려받기: `GET https://iikoto-photo-proxy.faith-003.workers.dev/backup/<파일명>` + 헤더 `X-Backup-Secret`(vault `backup_secret`, 워커 `BACKUP_SECRET`). 목록은 `/backup/`. `/photo/backups/...`로는 읽을 수 없음.
- 복원 확인(11/20): 첫 백업 24개 표 3,518행, 내려받아 표별 행 수·해시 전부 일치.

## 뒷정리 (2026-11-22)
- 사진 워커의 옛 업로드 비밀값(`UPLOAD_SECRET`, 헤더 `X-Upload-Secret`) 폐기 — 워커 코드·비밀값·app.js 모두에서 삭제. 이제 앱 키만 받음.
- 0단계 서버 안 사본(`backup_20261116` 스키마) 삭제 — 자동 백업(R2 backups/)이 대신함.

## 5단계 마무리 (2026-11-23)
- send-alerts v43: 할일·스누즈·일정 알림은 발송 직전 todos에 그 cid가 있는지 확인(없거나 완료면 안 보냄), 새벽 6시 전엔 어제 시작한 진행 중 리듬도 리마인드.
- materialize-recurring v6: '오늘'을 한국 날짜 기준으로 계산(예약이 00:05 KST=전날 15:05 UTC라 하루 밀려 있었음).
- 주의: send-alerts를 배포할 땐 반드시 이 저장소의 최신 파일 그대로 올릴 것(11/23 다른 세션 수정분이 옛 사본 배포로 한 번 되돌아간 적 있음 — 바로 복구).

## 옛 식사 표 삭제 (2026-12-01)
- `meals`(하루 1행) 표 삭제. 425끼니 모두 `meal_entries`에 있는 것을 확인한 뒤 지움. 마지막 내용(144행)은 R2 자동 백업 `iikoto-2026-11-29.json.gz` 등에 1년간 남음. 앱 수동 백업 목록에서도 뺌.

## 바뀐 것만 받는 동기화 (2026-12-29)
- 기록 표 17개에 `sync_mark` 트리거 3개씩(추가·수정·삭제). 바뀔 때마다 `sync_state.ver`를 올리고 `sync_marks`에 (표, 날짜·달·이름)별 번호를 남김. 어디서 고쳐도(앱·이이타비·맥 위젯·단축어·예약 작업) 잡힘.
- 앱은 `rpc/sync_changes(p_since)` 한 번으로 바뀐 목록만 받아 그것만 내려받음(app.js `_syncDown`·`SYNC_DOWN`). 하루의 첫 실행, 앱 파일이 바뀐 뒤, 번호표를 못 읽을 때는 전부 받음.
- 새 표를 동기화에 넣을 때: 서버 트리거 목록(functions.sql)과 app.js `SYNC_DOWN` 두 곳에 추가.
- 비상시: `drop function public.sync_changes(bigint)`만 하면 앱은 예전처럼 전부 받기로 돌아감.
