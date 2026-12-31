# BNCP Fleet — 운행 현황

비스마야 BNCP 캠프의 차량·중장비 운행 현황 대시보드와 작업자 체크인(TCN) 화면입니다. 단일 HTML · 실시간 Google 시트 연동(오프라인 시 이 기기의 로컬 저장 표시) · Leaflet + Google Maps 타일.

- **운행 현황 (대시보드)**: https://deadlift1114.github.io/bncp-fleet/
- **현장 입력 화면 (TCN · 작업자 개인 폰)**: https://deadlift1114.github.io/bncp-fleet/tcn-vehicle-checkin.html

## 2026-12-27 개편 (v2)

- 작업자 기본 목록: `ABDUL KHALEK`, `SAHID KHAN`, `HASSAN ISMAIL MUGHER`, `기타 (직접 입력)`
- 차량·장비 관리번호: `WT-014~018`, `SW-001~004`, `BUS-001~130`, `EX-109/116`(굴착기), `CN-041`(크레인), `WL-048`(휠로더), `FK-048/062`(지게차), `기타 (직접 입력)` — 차량 종류·세부 장비와 자동 연동 + 빠른 검색
- 출발·복귀 구역: 직접 입력 텍스트칸(드롭다운 제거)
- 공종·상태 입력칸 제거(시트 호환용 내부 값은 `type:'other'`, `status:'done'`)
- 다중 경유지: `도착 → 사진 촬영/자동 압축(1000px JPEG) → 도착 내용 기록 보내기 → 다시 출발` 반복, 도착 내용 누적 표시
- 차량별 작업 내용 예문 칩(한국어·영어·방글라어)
- 지도: 실제 비스마야 BNCP 캠프 좌표 기반 Leaflet + Google Maps 위성/일반 타일, 타일 실패·오프라인 시 `assets/camp-satellite.jpg` 캠프 위성 사진으로 자동 폴백, 핀 상세·타임라인마다 `Google 지도로 열기` 링크

## 2026-12-27 수정 — 데모 제거 · 운행 삭제

- 데모(예시) 운행 데이터를 완전히 제거했습니다. 화면에는 **실제 구글 시트 기록 + 이 브라우저의 현장 입력(localStorage)** 만 표시됩니다.
- 날짜 드롭다운에는 기록이 있는 날짜 + 오늘(이라크 바그다드 기준)이 항상 들어가며, 기록이 없으면 오늘만 표시됩니다. 0건 날짜에는 위성 지도는 그대로 보이고 타임라인에 `이 날짜에 등록된 운행 기록이 없습니다` 안내가 나옵니다.
- 타임라인 각 운행 카드에 `🗑️ 삭제` 버튼 추가 — 확인 창에서 작업자·차량번호·날짜·경유지 수를 보여 준 뒤 삭제합니다. 시트에서 온 기록은 `POST { action:'deleteTrip', tripId }` 로 시트 행을 지우고, 이 브라우저의 임시 기록은 바로 지웁니다.
- 상단 `로컬 임시 기록 지우기` 버튼은 이 브라우저의 현장 입력만 비웁니다(시트는 그대로).
- **시트 기록 삭제를 쓰려면 아래 `Code.gs`(deleteTrip 포함)를 Apps Script에 붙여넣고 새 버전으로 배포해야 합니다.** 구버전 배포가 응답하면 기록은 지우지 않고 안내 토스트만 표시합니다.

## 2026-12-28 업그레이드 — 방글라어 자동 번역 + 한화 20행 일일 운행 일지

- **자동 번역 (Code.gs · `LanguageApp.translate`, 무료·API 키 불필요)**: TCN에서 방글라어(`bn`)·한글(`ko`)·영문(`en`)으로 입력한 구역·건물(Course) · 작업 내용(Issue) · 비고(Remark)를 저장할 때 한국어·영어로 번역해 함께 저장합니다. 번역이 실패해도 원문 저장은 절대 실패하지 않습니다(원문 폴백).
  - `VehicleTrips` 시트에는 기존 16개 컬럼을 그대로 두고 끝에 8개 컬럼을 추가합니다: `remark`(원문) · `courseKo` · `courseEn` · `issueKo` · `issueEn` · `remarkKo` · `remarkEn` · `srcLang`(`bn`/`ko`/`en`/`other`).
  - 경유지 1건별 번역은 `stopsJson` 안의 stop 객체에 `remark` · `courseKo/En` · `issueKo/En` · `remarkKo/En` · `srcLang` 으로 저장됩니다.
  - 기존 행(번역 컬럼이 빈 행)도 `listTrips`가 그대로 반환합니다. 기존 행까지 번역을 채우려면 Apps Script 편집기에서 `translateExistingTrips()`를 한 번 수동 실행하세요.
  - **이 기능을 쓰려면 새 `Code.gs`를 Apps Script에 붙여넣고 `배포 → 배포 관리 → 수정 → 새 버전`으로 다시 배포해야 합니다.** 구버전 배포에서도 화면은 오류 없이 원문을 그대로 표시합니다.
- **TCN (`tcn-vehicle-checkin.html`)**: 2단계 도착 기록에 `Remark`(비고 / 탱커 수량) 입력칸 + 차종별 빠른 칩 추가 — WT `=`, `½ Tank`, `1 Tank`, `2 Tank`, `Loading`, `UnLoading` / SW `=`, `1~5-TANKER` + `MANHOL CLEAN`·`DRAIN CLEAN`(Issue 칸에 들어감) / BUS `=`, `출근`, `퇴근`, `왕복`, `추가 운행`(KR/EN/BN 라벨) / EQ·OTHER `=` + 직접 입력. 입력값은 변형 없이 그대로 전송되고 번역은 Code.gs가 합니다. 방글라어 입력 시 자동 번역 저장 안내 문구를 전송 전·후 표시합니다.
- **대시보드 (`index.html`)**:
  - 타임라인·상세 카드가 KR 모드면 `*Ko`, EN 모드면 `*En`을 우선 표시하고, 번역본이 원문과 다르면 작은 배지(`BN→KO` / `BN→EN` 등) + 원문 회색 줄을 함께 보여 줍니다.
  - **`📋 일일 운행 일지`** 버튼: 한화 양식 그대로 `No. | Course | Issue | Time | Remark` 20행 고정(20건 초과 시 다음 장 + 헤더 반복), 차종별 헤더 색·제목(SW 주황 `Daily waste water recovery vehicle operation` / WT 초록 `Daily Water tank transport vehicle operation` / BUS 파랑 `Daily Bus operation` / EQ 앰버 `Daily Heavy Equipment operation` / OTHER 슬레이트 `Daily Vehicle operation`), 날짜·차종·차량번호·표시 언어(EN/KO) 필터, Hanwha 로고, 하단 차량번호·운전자 요약, **`🖨️ A4 인쇄`**(A4 세로 1장 꽉 채움, UI 숨김).

## 2026-12-31 수정 — ✏️ 장소 수정 (관리자 · 코스 장소·출발 장소)

- 타임라인 각 행(출발 / 번호 스톱 ① ② ③… / 운행 중 · 마지막 기록) 오른쪽에 **`✏️ 장소 수정`** 버튼을 추가했습니다(좁은 폭 ≤460px 에서는 ✏️ 아이콘만).
- 버튼을 누르면 현재 사진 썸네일·시각·작업자·차량·원문을 보며 **장소명(필수)·한국어 표시명(선택)·작업 메모(선택)** 를 고치는 모달이 열립니다. 장소명은 캠프 장소 14곳 프리셋(datalist)에서 고르거나 직접 입력할 수 있습니다.
- 저장하면 구글 시트에 반영되고 타임라인(출발·번호 스톱·마지막 기록)·지도 마커 툴팁·상세 카드·일일 운행 일지(EN/KO)에 즉시 다시 그려집니다. 관리자가 고친 값은 자동 번역이 덮어쓰지 않고 초록 **`수정됨`** 배지로 구분되며, 원문(`원문 · Course …`)은 함께 남습니다.
- `Code.gs` 에 **`updateStopPlace`**(스톱 장소·메모만 수정, 사진 URL·photoFileId·좌표·시각·구역·거리 등 나머지 필드 보존) · **`updateStartPlace`**(출발 장소 표시만 수정 — 지도 좌표용 `startZone` 은 그대로) 두 액션과 시트 열 4개(`startPlace` · `startPlaceKo` · `startPlaceEn` · `startPlaceKoUser`)를 추가했습니다(뒤에 붙으므로 기존 24열 행과 호환).
- **새 `Code.gs`를 Apps Script에 붙여넣고 새 버전으로 배포해야 출발 장소 수정·`수정됨` 표시·한국어 표시명 고정이 켜집니다.** 구버전 배포에서는 스톱 장소 수정만 `vehicleSync`(같은 stop.id 덮어쓰기, 나머지 필드 보존)로 간이 저장되고(자동 번역으로 표시), 출발 장소 수정은 재배포 안내로 막힙니다.

## 2026-12-31 (2) 관리자 장소·메모 수정 → 작업자 폰(TCN) 자동 반영

- 관리자가 `index.html` 타임라인에서 고친 **코스 장소·한국어 표시명·작업 메모**와 **출발 장소**가 **작업자 개인 폰(`tcn-vehicle-checkin.html`)에도 자동으로 보입니다.**
- TCN은 앱을 열 때 · 화면으로 돌아올 때(다른 앱에서 복귀) · 온라인 복귀 시 · 3분마다 · 상단 `☁️ 관리자 수정 확인` 배지를 누를 때 **읽기 전용 `GET ?action=listTrips`** 로 수정분만 받아 옵니다.
- 수정된 항목은 **EN/BN/KR 모두** 배지(`Edited by admin` / `অ্যাডমিন সংশোধিত` / `관리자 수정됨`)와 함께 표시되고, **원문(작업자가 입력한 값)도 작은 회색 글씨로 병기**되어 자기 실수를 바로 알아볼 수 있습니다.
- **유실 금지**: 사진(폰 썸네일)·GPS 좌표·시각·진행 상태·오프라인 대기함은 절대 덮어쓰지 않습니다. 저장은 **표시용 짧은 텍스트만**(`bncp.vehicleAdminSync.v1`, 1건당 수백 바이트) → `Storage error` 재발 없음. 서버에서 수정이 사라지면 폰 표시도 원래 값으로 돌아옵니다.
- `Code.gs` 추가 수정 없음 — 기존 `listTrips` 응답의 `edited` · `courseKo/En` · `origCourse` · `memoEdited` · `issueKo/En` · `startPlace*` 필드를 그대로 사용합니다.

## 2026-12-31 (3) 위성 지도 ①②③ 핀 위치(좌표) 수정

- `✏️ 장소 수정` 모달(경유지 스톱)에 **`📍 지도 위치 (핀 좌표)`** 블록을 추가했습니다 — 현재 `lat, lng` 표시, **`📍 지도에서 위치 지정`**, **`↩ 원본 GPS로 복원`**(수정 이력이 있을 때만).
- `📍 지도에서 위치 지정` 을 누르면 모달이 잠시 접히고 지도 위에 **`위성 지도에서 원하는 위치를 클릭하세요`** 안내 바(`✔ 이 위치로 지정` / `취소`)가 뜹니다. 위성 지도에서 원하는 곳을 클릭하거나 주황 핀을 끌어 옮기면 좌표가 갱신되고, `✔ 이 위치로 지정` 으로 모달에 채워 넣은 뒤 **`저장`** 하면 반영됩니다. `Esc` 로 취소할 수 있습니다.
- 저장하면 **핀 ①②③ 즉시 이동 · 동선 폴리라인 재계산 · 총 이동거리(km) 갱신 · `Google 지도로 열기` 링크 새 좌표** · 상세 카드/타임라인에 `📍 좌표 수정` 표시. **원본 GPS 는 `origLat`·`origLng` 로 보존**되어 상세 카드·모달에 `원본 GPS 33.17648, 44.65100` 처럼 함께 보입니다.
- `Code.gs` 의 **`updateStopPlace`** 가 선택 파라미터 `lat` · `lng`(위도 -90~90, 경도 -180~180 검증)를 받도록 확장했습니다. 좌표가 오면 해당 스톱의 `lat`·`lng` 만 바꾸고 최초 수정 시 `origLat`·`origLng` 보존 + `coordEdited:true`, 그리고 **동선 총거리 `distanceKm` 를 서버에서 다시 계산**합니다. 좌표가 오지 않으면 기존 좌표·거리는 그대로입니다.
- **새 `Code.gs`(이 커밋)를 Apps Script에 붙여넣고 새 버전으로 배포해야 핀 위치 수정이 저장됩니다.** 구버전 배포에서는 `vehicleSync` 폴백으로 좌표만 갱신됩니다(원본 GPS 보존·거리 재계산은 새 배포 후).

## 2026-12-31 (4) 가짜 꼬리선 제거 · 핀 좌표 1:1 일치 · 경유지 삭제

- **가짜 출발/종료 꼬리선 제거**: 구글 시트 운행에는 `start.lat/lng`·`end.lat/lng` 가 없는데 구역 대표 좌표(`zoneAnchor`)를 출발점·종료점으로 이어 붙여 ① 밑·마지막 경유지 뒤로 엉뚱한 선이 생기고 총 이동거리(`km`)까지 부풀려졌습니다. 이제 **실제 GPS 좌표가 있을 때만 출발·종료점을 경로에 넣고**, 경유지가 있으면 실제 경유지 좌표에서 시작·종료합니다(경유지 0개 운행만 구역 대표 좌표 폴백 유지). 화면 총 이동거리가 시트의 `distanceKm`(경유지 좌표 합)과 일치합니다.
- **핀 위치 어긋남 수정**: 같은 `zone` 경유지(예: T1 5·6·7번)를 좌우로 펼치려고 핀 좌표를 `±0.00026°` 밀던 로직을 없앴습니다. 이제 핀 끝점이 경유지의 실제 `lat/lng`(동선 꼭짓점)와 정확히 일치합니다. (약 25m 이내 경유지는 기본 확대에서 핀이 겹쳐 보이지만, 확대하면 분리되고 좌표는 정확합니다.)
- **경유지 1개 삭제**: 타임라인 각 경유지의 `🗑️ 삭제` 버튼과 `✏️ 장소 수정` 모달의 빨간 **`🗑️ 이 경유지 삭제`** 버튼으로 확인 후 삭제합니다. `Code.gs` 에 **`deleteStop`**(`tripId`, `stopId`)을 추가 — `stopsJson` 에서 해당 경유지만 빼고 `distanceKm` 재계산·`stopCount` 갱신·요약 번역 재계산, 마지막 경유지까지 지우면 빈 배열 `[]` 로 안전 유지합니다.
- **구버전 Code.gs 감지**: 새 Code.gs 배포 전에 삭제를 쓰면 거짓 성공 없이 재배포 안내를 띄웁니다. 핀 좌표를 보냈는데 응답에서 좌표가 그대로이고 `coordEdited` 가 없으면 `⚠ 좌표 저장은 Apps Script 새 버전(Code.gs) 재배포 후 적용됩니다` 경고 토스트를 띄웁니다.

## 상태

- ✅ **실시간 시트 연동** — 전용 Apps Script Web App `/exec` 주소가 `index.html`(`GET ?action=listTrips` · `POST action=deleteTrip` · `deleteStop` · `updateStopPlace` · `updateStartPlace`)과 `tcn-vehicle-checkin.html`(`POST action=vehicleSync`)에 연결되어 있습니다.
- `index.html`은 페이지 로드·새로고침 때 시트의 `items`를 읽어 이 기기(localStorage)와 `tripId` 기준으로 합산합니다(시트 데이터 우선). 상단 배지: `☁️ 시트 연결됨 (N건)` / 시트 0건이면 `☁️ 시트 연결됨 (0건)` / 오프라인 시 `📴 오프라인 · 이 기기의 로컬 저장 표시`.
- `tcn-vehicle-checkin.html`은 온라인일 때 기록(운행 시작·경유지 기록·운행 종료)을 곧바로 `POST action=vehicleSync`로 전송하고, 실패하거나 오프라인이면 오프라인 대기함(`bncp.vehicleOfflineQueue.v1`)에 보관했다가 일괄 전송·온라인 복귀 시 같은 URL로 다시 보냅니다.
- TCN 화면은 `GET ?action=listTrips` 만 추가로 호출합니다(읽기 전용, 관리자 수정분 표시용). 쓰기는 기존처럼 `vehicleSync` 하나뿐입니다.
- 크레인(`crane`)·휠로더(`wheel_loader`) 세부 장비는 기존 `Code.gs`가 허용하지 않으므로 시트 전송 시 `vehicleSubtype`을 비우고, 대시보드에서 관리번호 접두어(`CN-`, `WL-`)로 자동 판별합니다.

## GitHub 업로드 파일 (폴더 구조 유지)

```
index.html
tcn-vehicle-checkin.html
assets/camp-satellite.jpg
assets/leaflet/leaflet.js
assets/leaflet/leaflet.css
assets/leaflet/images/marker-icon.png
assets/leaflet/images/marker-icon-2x.png
assets/leaflet/images/marker-shadow.png
assets/leaflet/images/layers.png
assets/leaflet/images/layers-2x.png
```

> GitHub 저장소 → `Add file` → `Upload files` 화면에 `index.html`, `tcn-vehicle-checkin.html`과 `assets` 폴더를 통째로 끌어다 놓으면 하위 폴더 구조가 그대로 유지됩니다.

## Apps Script 설정 (다른 시트로 옮길 때만)

1. 새 Google 스프레드시트 → `확장 프로그램 → Apps Script` 에 이 저장소의 `Code.gs`를 붙여넣고 저장합니다.
2. `setup()`을 한 번 실행해 `VehicleTrips` 시트(머리글 28열 — 기존 16열 + 자동 번역 8열 + 관리자 출발 장소 4열)를 만들고 권한을 승인합니다.
3. `배포 → 새 배포 → 웹 앱`(실행: 나 · 액세스: 모든 사용자)으로 배포한 뒤, 그 `/exec` URL을 `index.html`의 `SHEET_ENDPOINT`와 `tcn-vehicle-checkin.html`의 `SYNC_ENDPOINT`에 함께 넣습니다.

## 파일

| 파일 | 설명 |
|---|---|
| `index.html` | 운행 현황 대시보드 (Leaflet Google 지도 · 차량 5종 · 중장비 세부 5종 · 관리번호 검색 · 타임라인/재생 · 시트 실시간 합산) |
| `tcn-vehicle-checkin.html` | 작업자 체크인 (운행 시작 → 도착·사진·내용 기록 → 다시 출발 반복 → 운행 종료 · 오프라인 대기함 · 시트 전송) |
| `Code.gs` | 전용 Apps Script 백엔드 — `ping` · `listTrips` · `vehicleSync` · `deleteTrip` · `deleteStop`(경유지 1개 삭제·거리 재계산) · `updateStopPlace`(장소·메모·핀 좌표) · `updateStartPlace` + 자동 번역(`LanguageApp.translate`) · `translateExistingTrips()` (VehicleTrips 시트) |
| `assets/camp-satellite.jpg` | 첨부 캠프 위성 지도 — 타일 차단/오프라인 폴백 |
| `assets/leaflet/` | Leaflet 1.9.4 로컬 사본 (JS·CSS·이미지) |
