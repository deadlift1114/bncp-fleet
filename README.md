# BNCP Fleet — 운행 현황

비스마야 BNCP 캠프의 차량·중장비 운행 현황 대시보드와 작업자 체크인(TCN) 화면입니다. 단일 HTML · 외부 CDN 없음 · 100% 오프라인 동작.

- **운행 현황 (대시보드)**: https://deadlift1114.github.io/bncp-fleet/
- **현장 입력 화면 (TCN · 작업자 개인 폰)**: https://deadlift1114.github.io/bncp-fleet/tcn-vehicle-checkin.html

## Apps Script 설정 (3줄)

1. 새 Google 스프레드시트 → `확장 프로그램 → Apps Script` 에 이 저장소의 `Code.gs`를 붙여넣고 저장합니다.
2. `setup()`을 한 번 실행해 `VehicleTrips` 시트(머리글 16열)를 만들고 권한을 승인합니다.
3. `배포 → 새 배포 → 웹 앱`(실행: 나 · 액세스: 모든 사용자)으로 배포한 뒤, 그 URL을 `tcn-vehicle-checkin.html`의 `SYNC_ENDPOINT`에 넣으면 오프라인 대기함 항목이 `vehicleSync`로 자동 전송됩니다.

## 파일

| 파일 | 설명 |
|---|---|
| `index.html` | 운행 현황 대시보드 (차량 5종 · 중장비 세부 3종 · 관리번호 검색 · 타임라인/지도) |
| `tcn-vehicle-checkin.html` | 작업자 체크인 (운행 시작 → 작업 기록 → 운행 종료 · 오프라인 대기함) |
| `Code.gs` | 전용 Apps Script 백엔드 — `ping` · `listTrips` · `vehicleSync` (VehicleTrips 시트) |
