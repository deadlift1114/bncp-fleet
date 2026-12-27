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

## 상태

- ✅ **실시간 시트 연동 유지 (Code.gs 재배포 불필요)** — 전용 Apps Script Web App `/exec` 주소가 `index.html`(`GET ?action=listTrips`)과 `tcn-vehicle-checkin.html`(`POST action=vehicleSync`)에 그대로 연결되어 있습니다.
- `index.html`은 페이지 로드·새로고침 때 시트의 `items`를 읽어 이 기기(localStorage)·데모와 `tripId` 기준으로 합산합니다(시트 데이터 우선). 상단 배지: `☁️ 시트 연결됨 (N건)` / 시트 0건이면 `☁️ 시트 연결됨 (0건) · 데모 표시` / 오프라인 시 `📴 오프라인 · 이 기기의 로컬 저장 표시`.
- `tcn-vehicle-checkin.html`은 온라인일 때 기록(운행 시작·경유지 기록·운행 종료)을 곧바로 `POST action=vehicleSync`로 전송하고, 실패하거나 오프라인이면 오프라인 대기함(`bncp.vehicleOfflineQueue.v1`)에 보관했다가 일괄 전송·온라인 복귀 시 같은 URL로 다시 보냅니다.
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
2. `setup()`을 한 번 실행해 `VehicleTrips` 시트(머리글 16열)를 만들고 권한을 승인합니다.
3. `배포 → 새 배포 → 웹 앱`(실행: 나 · 액세스: 모든 사용자)으로 배포한 뒤, 그 `/exec` URL을 `index.html`의 `SHEET_ENDPOINT`와 `tcn-vehicle-checkin.html`의 `SYNC_ENDPOINT`에 함께 넣습니다.

## 파일

| 파일 | 설명 |
|---|---|
| `index.html` | 운행 현황 대시보드 (Leaflet Google 지도 · 차량 5종 · 중장비 세부 5종 · 관리번호 검색 · 타임라인/재생 · 시트 실시간 합산) |
| `tcn-vehicle-checkin.html` | 작업자 체크인 (운행 시작 → 도착·사진·내용 기록 → 다시 출발 반복 → 운행 종료 · 오프라인 대기함 · 시트 전송) |
| `Code.gs` | 전용 Apps Script 백엔드 — `ping` · `listTrips` · `vehicleSync` (VehicleTrips 시트). 이번 개편에서 수정 없음 |
| `assets/camp-satellite.jpg` | 첨부 캠프 위성 지도 — 타일 차단/오프라인 폴백 |
| `assets/leaflet/` | Leaflet 1.9.4 로컬 사본 (JS·CSS·이미지) |
