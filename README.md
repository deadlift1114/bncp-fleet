# BNCP Fleet — 운행 현황

비스마야 BNCP 캠프의 차량·중장비 운행 현황 대시보드와 작업자 체크인(TCN) 화면입니다. 단일 HTML · 외부 CDN 없음 · 실시간 Google 시트 연동(오프라인 시 이 기기의 로컬 저장 표시).

- **운행 현황 (대시보드)**: https://deadlift1114.github.io/bncp-fleet/
- **현장 입력 화면 (TCN · 작업자 개인 폰)**: https://deadlift1114.github.io/bncp-fleet/tcn-vehicle-checkin.html

## 상태

- ✅ **실시간 시트 연동 완료 (2026-12-26)** — 전용 Apps Script Web App `/exec` 주소가 `index.html`(`GET ?action=listTrips`)과 `tcn-vehicle-checkin.html`(`POST action=vehicleSync`)에 연결되어 있습니다.
- `index.html`은 페이지 로드·새로고침 때 시트의 `items`를 읽어 이 기기(localStorage)·데모와 `tripId` 기준으로 합산합니다(시트 데이터 우선). 상단 배지: `☁️ 시트 연결됨 (N건)` / 시트 0건이면 `☁️ 시트 연결됨 (0건) · 데모 표시` / 오프라인 시 `📴 오프라인 · 이 기기의 로컬 저장 표시`.
- `tcn-vehicle-checkin.html`은 온라인일 때 기록(운행 시작·작업 기록·운행 종료)을 곧바로 `POST action=vehicleSync`로 전송하고, 실패하거나 오프라인이면 오프라인 대기함(`bncp.vehicleOfflineQueue.v1`)에 보관했다가 일괄 전송·온라인 복귀 시 같은 URL로 다시 보냅니다.

## Apps Script 설정 (다른 시트로 옮길 때만)

1. 새 Google 스프레드시트 → `확장 프로그램 → Apps Script` 에 이 저장소의 `Code.gs`를 붙여넣고 저장합니다.
2. `setup()`을 한 번 실행해 `VehicleTrips` 시트(머리글 16열)를 만들고 권한을 승인합니다.
3. `배포 → 새 배포 → 웹 앱`(실행: 나 · 액세스: 모든 사용자)으로 배포한 뒤, 그 `/exec` URL을 `index.html`의 `SHEET_ENDPOINT`와 `tcn-vehicle-checkin.html`의 `SYNC_ENDPOINT`에 함께 넣습니다.

## 파일

| 파일 | 설명 |
|---|---|
| `index.html` | 운행 현황 대시보드 (차량 5종 · 중장비 세부 3종 · 관리번호 검색 · 타임라인/지도 · 시트 실시간 합산) |
| `tcn-vehicle-checkin.html` | 작업자 체크인 (운행 시작 → 작업 기록 → 운행 종료 · 오프라인 대기함 · 시트 전송) |
| `Code.gs` | 전용 Apps Script 백엔드 — `ping` · `listTrips` · `vehicleSync` (VehicleTrips 시트) |
