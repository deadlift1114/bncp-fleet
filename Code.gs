/**
 * BNCP Fleet — 차량·중장비 운행 기록 백엔드 (Google Apps Script · 전용)
 * 저장소: deadlift1114/bncp-fleet · 시트: VehicleTrips (1행 = 운행 1건, tripId 기준 upsert)
 *
 * API
 *   GET  ?action=ping                        → { ok:true, pong:true, serverTime }
 *   GET  ?action=listTrips&date=YYYY-MM-DD   → { ok:true, items:[...], count, date, serverTime }   (date 생략 시 전체)
 *   POST { action:'vehicleSync', item }      → 오프라인 대기함 항목(trip_start | stop | trip_end)을 tripId 기준 upsert
 *        item = { id, kind, tripId, ts, t, date, payload:{ trip | stop | end } }
 *   POST { action:'deleteTrip', tripId }     → VehicleTrips 시트에서 tripId 일치 행 1개 삭제
 *        성공 { ok:true, deleted:true, tripId } · 없음 { ok:false, error:'not_found', message:'Trip not found' }
 *   POST { action:'deleteStop', tripId, stopId } → 그 운행의 stopsJson 에서 stopId 경유지 1개만 제거
 *        distanceKm 를 남은 경유지 좌표로 서버 재계산 · stopCount 갱신 · 요약 번역 컬럼 재계산
 *        마지막 경유지까지 지우면 stops = [] (빈 배열) 안전 유지
 *        성공 { ok:true, deleted:true, saved:true, tripId, stopId, stopCount, distanceKm } · 없음 { ok:false, error:'not_found' | 'stop_not_found' }
 *
 * 관리자 코스 장소 수정 (2026-12-31 추가 · 행 유지 · 지정 필드만 수정 · 나머지 필드/사진/좌표/시각 보존)
 *   POST { action:'updateStopPlace', tripId, stopId, place, placeKo?, memo?, memoChanged?, lat?, lng? }
 *        → 해당 stop 의 장소(building=place) 와 표시명(courseKo=placeKo||번역, courseEn=번역),
 *          메모를 바꾼 경우에만 memo 와 issueKo/issueEn 을 갱신. edited:true · editedAt · origCourse · placeKo 저장.
 *        → lat·lng(유효 숫자)가 오면 위성 지도의 핀 좌표도 그 값으로 옮기고(true 인 경우에만)
 *          최초 수정 시 원본 좌표를 origLat · origLng 에 보존하며 coordEdited:true 를 남긴다.
 *          좌표가 바뀌면 동선 총거리 distanceKm 도 서버에서 다시 계산한다. 오지 않으면 좌표는 그대로 둔다.
 *        성공 { ok:true, saved:true, tripId, stopId, stop, coordEdited?, distanceKm } · 없음 { ok:false, error:'not_found' | 'stop_not_found' }
 *   POST { action:'updateStartPlace', tripId, place, placeKo? }
 *        → trip 의 출발 장소 표시(startPlace · startPlaceKo · startPlaceEn)만 수정. 지도 좌표용 startZone 은 그대로 둔다.
 *        성공 { ok:true, saved:true, tripId, startPlace, startPlaceKo, startPlaceEn }
 *   - 시트 열 4개 추가(뒤에): startPlace · startPlaceKo · startPlaceEn · startPlaceKoUser(관리자가 입력한 한국어 표시명) (기존 24열 하위 호환)
 *
 * 자동 번역 (2026-12-28 추가 · LanguageApp.translate · 무료·API 키 불필요)
 *   - 기존 16개 컬럼은 그대로 두고 뒤에 8개 컬럼을 추가(하위 호환):
 *       remark(원문 비고) · courseKo · courseEn · issueKo · issueEn · remarkKo · remarkEn · srcLang(bn|ko|en|other)
 *   - stop(경유지) 각각의 번역은 stopsJson 안의 stop 객체에 저장:
 *       remark(원문), courseKo, courseEn, issueKo, issueEn, remarkKo, remarkEn, srcLang
 *       (course = building || zone, issue = memo, remark = remark)
 *   - 저장(vehicleSync) 시 실시간 번역, 번역 실패해도 원문 저장은 절대 실패하지 않음(원문 폴백)
 *   - 기존 행(번역 컬럼이 빈 행)도 listTrips 가 그대로 반환. 관리자가 Apps Script 에서
 *     translateExistingTrips() 를 한 번 실행하면 기존 행도 번역 채움.
 *
 * 사진 저장 (2026-12-30 추가 · Google Drive 자동 저장)
 *   - 작업자 폰(tcn-vehicle-checkin.html)이 보낸 사진 data URL 을 Drive 폴더 'BNCP_Fleet_Photos' 에 저장하고,
 *     stopsJson 에는 가벼운 이미지 URL('https://drive.google.com/thumbnail?id=<FILE_ID>&sz=w1200') 만 기록한다.
 *     (스톱 객체: photo = 썸네일 URL, photoFileId = Drive 파일 ID)
 *   - 이미 http(s) URL 인 photo 는 그대로 유지(재업로드 없음).
 *   - Drive 저장 실패·권한 미승인 시에도 저장 자체는 실패하지 않고 photo=null·photoDropped=true 로 안전 폴백.
 *   - 관리자 1회 점검용: Apps Script 에서 testDrivePhotoAccess() 실행 → Drive 권한 승인 + 저장/공개 확인.
 *
 * 안전 처리
 *   - 같은 tripId 는 항상 같은 행(upsert) → 중복 운행 행이 생기지 않음
 *   - 같은 대기함 항목 id / 같은 stop.id 는 재전송돼도 한 번만 반영(멱등)
 *   - 모든 셀은 텍스트 서식('@')으로 먼저 지정한 뒤 기록 → 수식 주입 차단
 *   - 사진은 image/jpeg·jpg·png·webp data URL(크기 제한) 또는 짧은 http(s) 이미지 URL 만 허용, stopsJson 셀 한도(45,000자)를 넘으면 사진을 빼고 저장
 *   - distanceKm: stop·end 의 위경도(lat/lng)를 순서대로 이은 하버사인 직선거리 합(km, 소수 3자리).
 *     payload.distanceKm(0~10000)가 오면 그 값을 우선 사용.
 */

var SHEET_TRIPS = 'VehicleTrips';
var VEHICLE_COLS = ['tripId', 'date', 'worker', 'vehicleNo', 'vehicleMgmtNo', 'vehicleType', 'vehicleSubtype', 'vehicleNote',
  'status', 'startTime', 'startZone', 'endTime', 'endZone', 'distanceKm', 'stopsJson', 'updatedAt',
  'remark', 'courseKo', 'courseEn', 'issueKo', 'issueEn', 'remarkKo', 'remarkEn', 'srcLang',
  'startPlace', 'startPlaceKo', 'startPlaceEn', 'startPlaceKoUser'];
var VEHICLE_COLS_LEGACY = 16;                 // 번역 컬럼 추가 전 기존 행 길이 (읽기 하위 호환)
var VEHICLE_COL = { remark: 16, courseKo: 17, courseEn: 18, issueKo: 19, issueEn: 20, remarkKo: 21, remarkEn: 22, srcLang: 23,
  startPlace: 24, startPlaceKo: 25, startPlaceEn: 26, startPlaceKoUser: 27 };
var VEHICLE_TR_CACHE_TTL = 21600;             // 6시간 — 같은 문구 번역 캐시
var VEHICLE_BN_RE = /[\u0980-\u09FF]/;
var VEHICLE_KO_RE = /[\uAC00-\uD7A3\u1100-\u11FF\u3130-\u318F]/;
var VEHICLE_LATIN_RE = /[A-Za-z]/;

var VEHICLE_TYPES = ['bus', 'dredging', 'water_tanker', 'heavy_equipment', 'other'];
var VEHICLE_SUBTYPES = ['excavator', 'forklift', 'skid_loader'];
var VEHICLE_STOP_TYPES = ['electrical', 'plumbing', 'ac', 'boiler', 'other'];
var VEHICLE_STOP_STATUS = ['done', 'progress', 'issue'];
var VEHICLE_KINDS = ['trip_start', 'stop', 'trip_end'];
var VEHICLE_STATUSES = ['running', 'ended'];

var VEHICLE_STOPSJSON_MAX = 45000;           // stopsJson 셀 최대 길이 (Google Sheets 셀 50,000자 제한 여유분)
var VEHICLE_PHOTO_MAX_CHARS = 200000;        // 사진 data URL 최대 길이(약 150KB 원본)
var VEHICLE_PHOTO_RE = /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=\s]+$/;
var VEHICLE_PHOTO_URL_MAX = 600;             // stopsJson 에 저장하는 이미지 URL 최대 길이
var VEHICLE_PHOTO_URL_RE = /^https?:\/\/[^\s"'<>\\]+$/i;
var VEHICLE_PHOTO_FOLDER = 'BNCP_Fleet_Photos';   // Drive 사진 저장 폴더 이름
var VEHICLE_PHOTO_FOLDER_KEY = 'FLEET_PHOTO_FOLDER_ID';
var VEHICLE_STOPS_MAX = 300;
var VEHICLE_TS_MAX = 4102444800000;          // 2100-01-01 (ms) — 비정상 타임스탬프 차단
var VEHICLE_QUEUE_TTL = 21600;               // 6시간 — 같은 대기함 항목 재전송 차단
var VEHICLE_TZ = 'Asia/Baghdad';

/** 최초 1회(선택) 실행: VehicleTrips 시트 + 머리글 생성 + 권한 승인 */
function setup() {
  ensureVehicleTripsSheet_();
  return 'setup ok';
}

/**
 * 관리자 1회 점검용 (Apps Script 에서 수동 실행)
 *  - Drive 권한 승인 창이 뜨면 허용 → BNCP_Fleet_Photos 폴더 생성/확인 → 1x1 PNG 테스트 파일 업로드 → 공개 링크 확인 → 테스트 파일 휴지통.
 *  - 반환 문자열에 folder / fileId / url / 공개 확인 결과가 찍힌다.
 */
function testDrivePhotoAccess() {
  var out = [];
  try {
    var folder = fleetPhotoFolder_();
    out.push('folder=' + folder.getName() + ' (' + folder.getId() + ')');
    var shareOk = 'unknown';
    try { out.push('folderSharing=' + folder.getSharingAccess()); shareOk = String(folder.getSharingAccess()); } catch (eS) { out.push('folderSharing=?' + (eS && eS.message ? eS.message : eS)); }
    var png1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    var up = uploadFleetPhotoToDrive_('data:image/png;base64,' + png1x1, 'selftest', 1, 'selftest', todayBaghdad_(), 'selftest');
    if (!up || !up.url) { out.push('upload=FAILED'); return out.join(' / '); }
    out.push('upload=OK fileId=' + up.fileId);
    out.push('url=' + up.url);
    try { out.push('fileSharing=' + DriveApp.getFileById(up.fileId).getSharingAccess()); } catch (eF) { out.push('fileSharing=?'); }
    try { DriveApp.getFileById(up.fileId).setTrashed(true); out.push('testFile=trashed'); } catch (eT) { out.push('testFile=trash-failed'); }
    return out.join(' / ');
  } catch (err) {
    return 'FAILED: ' + String(err && err.message ? err.message : err) + (out.length ? ' / ' + out.join(' / ') : '');
  }
}

/** 관리자 수동 실행(선택): 번역 컬럼이 비어 있는 기존 행도 한 번에 채운다. */
function translateExistingTrips() {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var sh = ensureVehicleTripsSheet_();
    var last = sh.getLastRow();
    if (last < 2) return 'translated 0 trips';
    var vals = sh.getRange(2, 1, last - 1, VEHICLE_COLS.length).getValues();
    var n = 0;
    for (var i = 0; i < vals.length; i++) {
      var rec = vehicleRowToTrip_(vals[i]);
      if (!rec.tripId) continue;
      var stops = rec.stops || [];
      var need = !rec.srcLang;
      for (var j = 0; j < stops.length; j++) {
        var st = stops[j];
        if (st && !st.srcLang) need = true;
      }
      if (!need) continue;
      for (var k = 0; k < stops.length; k++) if (stops[k]) translateStopFields_(stops[k]);
      summarizeTripTranslations_(rec);
      writeRow_(sh, i + 2, tripToRow_(rec));
      n++;
    }
    return 'translated ' + n + ' trips';
  } finally { try { lock.releaseLock(); } catch (x) {} }
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  return respond_(function () {
    var action = p.action || 'ping';
    if (action === 'ping') return ping_();
    if (action === 'listTrips') return listTrips_(p);
    throw new Error('unknown action');
  });
}

function doPost(e) {
  return respond_(function () {
    var raw = (e && e.postData && e.postData.contents) || '{}';
    var body;
    try { body = JSON.parse(raw); } catch (err) { throw new Error('요청 형식이 올바르지 않습니다.'); }
    if (!body || typeof body !== 'object') throw new Error('요청 형식이 올바르지 않습니다.');
    var action = body.action || body.a;
    var d = (body.data && typeof body.data === 'object') ? body.data : {};
    if (action === 'deleteTrip' || action === 'deleteStop') {
      var delLock = LockService.getScriptLock();
      delLock.waitLock(20000);
      try { return action === 'deleteTrip' ? deleteTrip_(body, d) : deleteStop_(body, d); }
      finally { try { delLock.releaseLock(); } catch (x) {} }
    }
    if (action === 'updateStopPlace' || action === 'updateStartPlace') {
      var edLock = LockService.getScriptLock();
      edLock.waitLock(20000);
      try { return action === 'updateStopPlace' ? updateStopPlace_(body, d) : updateStartPlace_(body, d); }
      finally { try { edLock.releaseLock(); } catch (x) {} }
    }
    if (action !== 'vehicleSync') throw new Error('unknown action');
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try { return vehicleSync_(body, d); }
    finally { try { lock.releaseLock(); } catch (x) {} }
  });
}

/* ---------- 핸들러: ping ---------- */
function ping_() {
  return { pong: true, serverTime: new Date().toISOString() };
}

/* ---------- 핸들러: 운행 목록 (공개 GET) ---------- */
function listTrips_(p) {
  var dateF = clip_(p && p.date, 10);
  if (dateF && !isDateStr_(dateF)) throw new Error('date 형식은 YYYY-MM-DD 이어야 합니다.');
  var sh = ensureVehicleTripsSheet_();
  var last = sh.getLastRow();
  var out = [];
  if (last >= 2) {
    var vals = sh.getRange(2, 1, last - 1, VEHICLE_COLS.length).getValues();
    for (var i = 0; i < vals.length; i++) {
      var t = vehicleRowToTrip_(vals[i]);
      if (!t.tripId) continue;
      if (dateF && t.date !== dateF) continue;
      out.push(t);
    }
  }
  out.sort(function (a, b) {
    var d = String(b.date).localeCompare(String(a.date));
    return d !== 0 ? d : String(a.startTime).localeCompare(String(b.startTime));
  });
  return { items: out, count: out.length, date: dateF || '', serverTime: new Date().toISOString() };
}

/* ---------- 핸들러: 운행 1건 삭제 (공개 POST · tripId 일치 행 삭제) ---------- */
function deleteTrip_(body, d) {
  var tripId = clip_(pick_(body, d, 'tripId'), 80);
  if (!tripId) throw new Error('tripId가 필요합니다.');
  if (!/^[A-Za-z0-9._:-]+$/.test(tripId)) throw new Error('tripId 형식이 올바르지 않습니다.');
  var sh = ensureVehicleTripsSheet_();
  var row = findRow_(sh, tripId, 1);
  if (!row) return { ok: false, error: 'not_found', message: 'Trip not found', tripId: tripId, serverTime: new Date().toISOString() };
  sh.deleteRow(row);
  return { deleted: true, tripId: tripId, serverTime: new Date().toISOString() };
}

/* ---------- 핸들러: 경유지(스톱) 1개 삭제 (관리자 · 같은 운행의 나머지 경유지·사진·메모 보존) ---------- */
function deleteStop_(body, d) {
  var tripId = clip_(pick_(body, d, 'tripId'), 80);
  var stopId = clip_(pick_(body, d, 'stopId'), 60);
  if (!tripId) throw new Error('tripId가 필요합니다.');
  if (!/^[A-Za-z0-9._:-]+$/.test(tripId)) throw new Error('tripId 형식이 올바르지 않습니다.');
  if (!stopId) throw new Error('stopId가 필요합니다.');
  var sh = ensureVehicleTripsSheet_();
  var row = findRow_(sh, tripId, 1);
  if (!row) return { ok: false, error: 'not_found', message: 'Trip not found', tripId: tripId, serverTime: new Date().toISOString() };
  var rec = vehicleRowToTrip_(sh.getRange(row, 1, 1, VEHICLE_COLS.length).getValues()[0]);
  var idx = -1;
  for (var i = 0; i < rec.stops.length; i++) {
    if (rec.stops[i] && String(rec.stops[i].id) === stopId) { idx = i; break; }
  }
  if (idx < 0) return { ok: false, error: 'stop_not_found', message: 'Stop not found', tripId: tripId, stopId: stopId, serverTime: new Date().toISOString() };
  rec.stops.splice(idx, 1);
  rec.distanceKm = computeDistanceKm_(rec.stops, rec.endPoint);
  rec.updatedAt = new Date().toISOString();
  try { summarizeTripTranslations_(rec); } catch (trErr) {}
  writeRow_(sh, row, tripToRow_(rec));
  return { deleted: true, saved: true, tripId: tripId, stopId: stopId, stopCount: rec.stops.length, distanceKm: rec.distanceKm,
           updatedAt: rec.updatedAt, serverTime: rec.updatedAt };
}

/* ---------- 핸들러: 코스(스톱) 장소 수정 (관리자 · 지정 스톱의 장소/메모만 수정, 나머지 필드 보존) ---------- */
function updateStopPlace_(body, d) {
  var tripId = clip_(pick_(body, d, 'tripId'), 80);
  var stopId = clip_(pick_(body, d, 'stopId'), 60);
  var place = clip_(pick_(body, d, 'place'), 80);
  var placeKoIn = clip_(pick_(body, d, 'placeKo'), 80);
  if (!tripId) throw new Error('tripId가 필요합니다.');
  if (!/^[A-Za-z0-9._:-]+$/.test(tripId)) throw new Error('tripId 형식이 올바르지 않습니다.');
  if (!stopId) throw new Error('stopId가 필요합니다.');
  if (!place) throw new Error('장소명을 입력해 주세요.');
  var memoHas = (body && Object.prototype.hasOwnProperty.call(body, 'memoChanged')) ? !!body.memoChanged
              : ((body && Object.prototype.hasOwnProperty.call(body, 'memo')) || (d && Object.prototype.hasOwnProperty.call(d, 'memo')));
  var memoIn = memoHas ? clip_(pick_(body, d, 'memo'), 500) : '';
  /* 위성 지도 핀 좌표 수정(선택) — 유효 범위를 벗어나면 좌표를 바꾸지 않는다 */
  var latIn = vehicleNum_(pick_(body, d, 'lat'), -90, 90, 6);
  var lngIn = vehicleNum_(pick_(body, d, 'lng'), -180, 180, 6);
  var coordEdit = (latIn !== null && lngIn !== null);
  var sh = ensureVehicleTripsSheet_();
  var row = findRow_(sh, tripId, 1);
  if (!row) return { ok: false, error: 'not_found', message: 'Trip not found', tripId: tripId, serverTime: new Date().toISOString() };
  var rec = vehicleRowToTrip_(sh.getRange(row, 1, 1, VEHICLE_COLS.length).getValues()[0]);
  var idx = -1;
  for (var i = 0; i < rec.stops.length; i++) {
    if (rec.stops[i] && String(rec.stops[i].id) === stopId) { idx = i; break; }
  }
  if (idx < 0) return { ok: false, error: 'stop_not_found', message: 'Stop not found', tripId: tripId, stopId: stopId, serverTime: new Date().toISOString() };
  var st = rec.stops[idx];
  if (!st.edited) st.origCourse = clip_(String(st.building || st.zone || ''), 80);
  st.building = place;
  var trC = translateEditedCourse_(place, placeKoIn);
  st.courseKo = trC.ko;
  st.courseEn = trC.en;
  st.placeKo = placeKoIn;
  st.edited = true;
  st.editedAt = new Date().toISOString();
  if (memoHas) {
    if (!st.memoEdited) st.origMemo = clip_(String(st.memo || ''), 500);
    st.memo = memoIn;
    var trI = translateTriplet_(memoIn);
    st.issueKo = trI.ko;
    st.issueEn = trI.en;
    st.memoEdited = true;
  }
  if (coordEdit) {
    var hadCoord = (typeof st.lat === 'number' && isFinite(st.lat) && typeof st.lng === 'number' && isFinite(st.lng));
    if (!st.coordEdited) {
      st.origLat = hadCoord ? Math.round(st.lat * 1e6) / 1e6 : null;
      st.origLng = hadCoord ? Math.round(st.lng * 1e6) / 1e6 : null;
    }
    st.lat = latIn;
    st.lng = lngIn;
    st.coordEdited = true;
    st.coordEditedAt = st.editedAt;
  }
  /* srcLang 이 비어 있으면 요약 단계가 자동 번역으로 courseKo/En 을 덮어쓰므로 고정해 둔다 */
  if (!st.srcLang) st.srcLang = detectTextLang_(place) || 'other';
  if (coordEdit) { try { rec.distanceKm = computeDistanceKm_(rec.stops, rec.endPoint); } catch (dErr) {} }
  rec.updatedAt = new Date().toISOString();
  try { summarizeTripTranslations_(rec); } catch (trErr) {}
  writeRow_(sh, row, tripToRow_(rec));
  return { saved: true, tripId: tripId, stopId: stopId, stop: st, coordEdited: !!st.coordEdited, distanceKm: rec.distanceKm,
           updatedAt: rec.updatedAt, serverTime: rec.updatedAt };
}

/* ---------- 핸들러: 출발 장소 표시 수정 (지도 좌표용 startZone 은 유지) ---------- */
function updateStartPlace_(body, d) {
  var tripId = clip_(pick_(body, d, 'tripId'), 80);
  var place = clip_(pick_(body, d, 'place'), 80);
  var placeKoIn = clip_(pick_(body, d, 'placeKo'), 80);
  if (!tripId) throw new Error('tripId가 필요합니다.');
  if (!/^[A-Za-z0-9._:-]+$/.test(tripId)) throw new Error('tripId 형식이 올바르지 않습니다.');
  if (!place) throw new Error('장소명을 입력해 주세요.');
  var sh = ensureVehicleTripsSheet_();
  var row = findRow_(sh, tripId, 1);
  if (!row) return { ok: false, error: 'not_found', message: 'Trip not found', tripId: tripId, serverTime: new Date().toISOString() };
  var rec = vehicleRowToTrip_(sh.getRange(row, 1, 1, VEHICLE_COLS.length).getValues()[0]);
  var trC = translateEditedCourse_(place, placeKoIn);
  rec.startPlace = place;
  rec.startPlaceKo = trC.ko;
  rec.startPlaceEn = trC.en;
  rec.startPlaceKoUser = placeKoIn;
  rec.updatedAt = new Date().toISOString();
  writeRow_(sh, row, tripToRow_(rec));
  return { saved: true, tripId: tripId, startPlace: rec.startPlace, startPlaceKo: rec.startPlaceKo, startPlaceEn: rec.startPlaceEn,
           startPlaceKoUser: rec.startPlaceKoUser, updatedAt: rec.updatedAt, serverTime: rec.updatedAt };
}

/* 관리자 수정 장소 → 표시명 { ko, en }. placeKo(관리자가 직접 넣은 한국어)가 있으면 한국어는 그 값을 그대로 쓴다. */
function translateEditedCourse_(place, placeKoIn) {
  var p = String(place === null || place === undefined ? '' : place).trim();
  var koIn = String(placeKoIn === null || placeKoIn === undefined ? '' : placeKoIn).trim();
  var ko = koIn ? koIn : translateTextTarget_(p, 'ko');
  var en = translateTextTarget_(p, 'en');
  return { ko: clip_(ko, 120), en: clip_(en, 120) };
}

/* ---------- 핸들러: 오프라인 대기함 동기화 (공개 POST · tripId 기준 upsert) ---------- */
function vehicleSync_(body, d) {
  var item = pick_(body, d, 'item');
  if (!item || typeof item !== 'object' || Object.prototype.toString.call(item) === '[object Array]') throw new Error('item이 필요합니다.');
  var kind = String(item.kind || '');
  if (VEHICLE_KINDS.indexOf(kind) < 0) throw new Error('kind는 trip_start · stop · trip_end 중 하나여야 합니다.');
  var payload = (item.payload && typeof item.payload === 'object' && Object.prototype.toString.call(item.payload) !== '[object Array]') ? item.payload : {};
  var tripId = clip_(item.tripId || (payload.trip && payload.trip.id), 80);
  if (!tripId) throw new Error('tripId가 필요합니다.');

  var cache = CacheService.getScriptCache();
  var qid = clip_(item.id, 80);
  var cacheKey = qid ? 'vfq:' + qid : '';
  if (cacheKey && cache.get(cacheKey)) return { duplicate: true, tripId: tripId, kind: kind, serverTime: new Date().toISOString() };

  var sh = ensureVehicleTripsSheet_();
  var row = findRow_(sh, tripId, 1);
  var rec = row ? vehicleRowToTrip_(sh.getRange(row, 1, 1, VEHICLE_COLS.length).getValues()[0]) : emptyTrip_(tripId, item);
  rec.tripId = tripId;

  if (kind === 'trip_start') applyTripStart_(rec, payload.trip, item);
  else if (kind === 'stop') applyStop_(rec, payload.stop);
  else applyTripEnd_(rec, payload, item);

  var dOverride = vehicleNum_(payload.distanceKm, 0, 10000, 3);
  if (dOverride === null && kind === 'trip_end') dOverride = vehicleNum_(payload.end && payload.end.distanceKm, 0, 10000, 3);
  rec.distanceKm = (dOverride !== null) ? dOverride : computeDistanceKm_(rec.stops, rec.endPoint);
  rec.updatedAt = new Date().toISOString();

  /* 자동 번역 — 실패해도 원문 저장은 절대 실패하지 않게 try/catch 로 감싼다 */
  try { summarizeTripTranslations_(rec); } catch (trErr) {}

  var rowValues = tripToRow_(rec);
  if (row) writeRow_(sh, row, rowValues); else appendRow_(sh, rowValues);
  if (cacheKey) cache.put(cacheKey, '1', VEHICLE_QUEUE_TTL);

  return { saved: true, created: !row, kind: kind, tripId: tripId, status: rec.status, stopCount: rec.stops.length,
           distanceKm: rec.distanceKm, updatedAt: rec.updatedAt, serverTime: rec.updatedAt };
}

/* ---------- 레코드 변환 ---------- */
function emptyTrip_(tripId, item) {
  var d0 = isDateStr_(clip_(item && item.date, 10)) ? clip_(item.date, 10) : todayBaghdad_();
  return { tripId: tripId, date: d0, worker: '', vehicleNo: '', vehicleMgmtNo: '', vehicleType: '', vehicleSubtype: '', vehicleNote: '',
           status: 'running', startTime: '', startZone: '', endTime: '', endZone: '', distanceKm: 0, stops: [], updatedAt: '',
           remark: '', courseKo: '', courseEn: '', issueKo: '', issueEn: '', remarkKo: '', remarkEn: '', srcLang: '',
           startPlace: '', startPlaceKo: '', startPlaceEn: '', startPlaceKoUser: '', endPoint: null };
}

function vehicleRowToTrip_(r) {
  var stops = [];
  var rawStops = (r[14] === null || r[14] === undefined) ? '' : String(r[14]);
  if (rawStops) {
    try {
      var parsed = JSON.parse(rawStops);
      if (Object.prototype.toString.call(parsed) === '[object Array]') stops = parsed;
    } catch (e) { stops = []; }
  }
  var dist = Number(r[13]);
  return {
    tripId: String(r[0] || ''),
    date: String(r[1] || ''),
    worker: String(r[2] || ''),
    vehicleNo: String(r[3] || ''),
    vehicleMgmtNo: String(r[4] || ''),
    vehicleType: String(r[5] || ''),
    vehicleSubtype: String(r[6] || ''),
    vehicleNote: String(r[7] || ''),
    status: String(r[8] || ''),
    startTime: String(r[9] || ''),
    startZone: String(r[10] || ''),
    endTime: String(r[11] || ''),
    endZone: String(r[12] || ''),
    distanceKm: isFinite(dist) ? dist : 0,
    stops: stops,
    stopCount: stops.length,
    updatedAt: vehicleRowText_(r[15]),
    remark: vehicleRowText_(r[VEHICLE_COL.remark]),
    courseKo: vehicleRowText_(r[VEHICLE_COL.courseKo]),
    courseEn: vehicleRowText_(r[VEHICLE_COL.courseEn]),
    issueKo: vehicleRowText_(r[VEHICLE_COL.issueKo]),
    issueEn: vehicleRowText_(r[VEHICLE_COL.issueEn]),
    remarkKo: vehicleRowText_(r[VEHICLE_COL.remarkKo]),
    remarkEn: vehicleRowText_(r[VEHICLE_COL.remarkEn]),
    srcLang: vehicleRowText_(r[VEHICLE_COL.srcLang]),
    startPlace: vehicleRowText_(r[VEHICLE_COL.startPlace]),
    startPlaceKo: vehicleRowText_(r[VEHICLE_COL.startPlaceKo]),
    startPlaceEn: vehicleRowText_(r[VEHICLE_COL.startPlaceEn]),
    startPlaceKoUser: vehicleRowText_(r[VEHICLE_COL.startPlaceKoUser]),
    endPoint: null
  };
}

function tripToRow_(rec) {
  var stops = rec.stops || [];
  return [rec.tripId, rec.date, rec.worker, rec.vehicleNo, rec.vehicleMgmtNo, rec.vehicleType, rec.vehicleSubtype, rec.vehicleNote,
          rec.status, rec.startTime, rec.startZone, rec.endTime, rec.endZone, rec.distanceKm, buildStopsJson_(stops), rec.updatedAt,
          rec.remark || '', rec.courseKo || '', rec.courseEn || '', rec.issueKo || '', rec.issueEn || '',
          rec.remarkKo || '', rec.remarkEn || '', rec.srcLang || '',
          rec.startPlace || '', rec.startPlaceKo || '', rec.startPlaceEn || '', rec.startPlaceKoUser || ''];
}

function applyTripStart_(rec, trip, item) {
  if (!trip || typeof trip !== 'object' || Object.prototype.toString.call(trip) === '[object Array]') throw new Error('payload.trip이 필요합니다.');
  rec.worker = clip_(trip.worker, 60);
  rec.vehicleNo = clip_(trip.vehicle, 60);
  rec.vehicleMgmtNo = clip_(trip.vehicleMgmtNo, 60);
  var vt = String(trip.vehicleType || '');
  rec.vehicleType = VEHICLE_TYPES.indexOf(vt) >= 0 ? vt : 'other';
  var vs = String(trip.vehicleSubtype || '');
  rec.vehicleSubtype = (rec.vehicleType === 'heavy_equipment' && VEHICLE_SUBTYPES.indexOf(vs) >= 0) ? vs : '';
  rec.vehicleNote = (rec.vehicleType === 'other') ? clip_(trip.vehicleNote, 120) : '';
  var dIn = clip_(trip.date, 10);
  if (isDateStr_(dIn)) rec.date = dIn;
  else if (isDateStr_(clip_(item && item.date, 10))) rec.date = clip_(item.date, 10);
  var st = (trip.start && typeof trip.start === 'object') ? trip.start : {};
  rec.startTime = clip_(st.t, 10);
  rec.startZone = clip_(st.zone, 40);
  if (!rec.status || VEHICLE_STATUSES.indexOf(rec.status) < 0) rec.status = 'running';
  if (rec.endTime) rec.status = 'ended';
}

function applyStop_(rec, stop) {
  var s = sanitizeVehicleStop_(stop);
  if (!s.id) s.id = 's_' + (s.ts === null ? Date.now() : s.ts);
  var idx = -1;
  for (var i = 0; i < rec.stops.length; i++) {
    if (rec.stops[i] && String(rec.stops[i].id) === s.id) { idx = i; break; }
  }
  /* 사진 data URL 은 Drive 폴더(BNCP_Fleet_Photos)에 저장하고 가벼운 썸네일 URL 로 교체한다.
     실패해도 스톱 저장은 계속 — photo=null · photoDropped=true 안전 폴백. */
  if (typeof s.photo === 'string' && s.photo.indexOf('data:image/') === 0) {
    var prev = idx >= 0 ? rec.stops[idx] : null;
    if (prev && typeof prev.photo === 'string' && isHttpUrl_(prev.photo)) {
      /* 같은 stop.id 재전송 — 이미 저장된 Drive 사진이 있으면 다시 올리지 않고 유지 */
      s.photo = prev.photo;
      if (prev.photoFileId) s.photoFileId = clip_(prev.photoFileId, 120);
      delete s.photoDropped;
    } else {
      var uploaded = null;
      try { uploaded = uploadFleetPhotoToDrive_(s.photo, rec.tripId, idx >= 0 ? (idx + 1) : (rec.stops.length + 1), rec.worker, rec.date, s.id); }
      catch (eUp) { uploaded = null; }
      if (uploaded && uploaded.url) { s.photo = uploaded.url; s.photoFileId = uploaded.fileId; delete s.photoDropped; }
      else { s.photo = null; s.photoDropped = true; }
    }
  }
  /* 이미 http(s) URL 인 photo 는 그대로 유지(재업로드 없음) */
  try { translateStopFields_(s); } catch (trErr) {}
  if (idx >= 0) rec.stops[idx] = s; else rec.stops.push(s);
  if (rec.stops.length > VEHICLE_STOPS_MAX) rec.stops = rec.stops.slice(rec.stops.length - VEHICLE_STOPS_MAX);
  if (VEHICLE_STATUSES.indexOf(rec.status) < 0) rec.status = 'running';
}

function applyTripEnd_(rec, payload, item) {
  var end = payload && payload.end;
  if (!end || typeof end !== 'object' || Object.prototype.toString.call(end) === '[object Array]') throw new Error('payload.end이 필요합니다.');
  rec.endTime = clip_(end.t, 10);
  rec.endZone = clip_(end.zone, 40);
  rec.status = 'ended';
  var lat = vehicleNum_(end.lat, -90, 90, 6), lng = vehicleNum_(end.lng, -180, 180, 6);
  rec.endPoint = (lat !== null && lng !== null) ? { lat: lat, lng: lng } : null;
  var endTs = vehicleNum_(end.ts, 0, VEHICLE_TS_MAX, 0);
  var last = rec.stops.length ? rec.stops[rec.stops.length - 1] : null;
  if (last && (last.durMin === null || last.durMin === undefined) && endTs !== null && typeof last.ts === 'number' && last.ts > 0) {
    last.durMin = Math.max(1, Math.round((endTs - last.ts) / 60000));
  }
}

/* ---------- 정제 유틸 ---------- */
function sanitizeVehicleStop_(raw) {
  if (!raw || typeof raw !== 'object' || Object.prototype.toString.call(raw) === '[object Array]') throw new Error('payload.stop이 필요합니다.');
  var ts = vehicleNum_(raw.ts, 0, VEHICLE_TS_MAX, 0);
  var lat = vehicleNum_(raw.lat, -90, 90, 6);
  var lng = vehicleNum_(raw.lng, -180, 180, 6);
  var durMin = vehicleNum_(raw.durMin, 0, 100000, 0);
  var type = String(raw.type || '');
  var status = String(raw.status || '');
  var rawPhoto = (raw.photo !== null && raw.photo !== undefined && raw.photo !== '') ? raw.photo : raw.photoUrl;
  var photo = sanitizeVehiclePhoto_(rawPhoto);
  var out = {
    id: clip_(raw.id, 60),
    ts: ts === null ? null : Math.round(ts),
    t: clip_(raw.t, 10),
    zone: clip_(raw.zone, 40),
    building: clip_(raw.building, 80),
    type: VEHICLE_STOP_TYPES.indexOf(type) >= 0 ? type : 'other',
    status: VEHICLE_STOP_STATUS.indexOf(status) >= 0 ? status : 'done',
    memo: clip_(raw.memo, 500),
    remark: clip_(raw.remark, 120),
    lat: lat,
    lng: lng,
    durMin: durMin === null ? null : Math.round(durMin),
    photo: photo
  };
  if (photo && isHttpUrl_(photo) && typeof raw.photoFileId === 'string' && raw.photoFileId.trim()) out.photoFileId = clip_(raw.photoFileId, 120);
  if (!photo && typeof rawPhoto === 'string' && rawPhoto.replace(/\s/g, '')) out.photoRejected = true;
  return out;
}

function isHttpUrl_(s) {
  return typeof s === 'string' && s.length <= VEHICLE_PHOTO_URL_MAX && VEHICLE_PHOTO_URL_RE.test(s);
}

/** 사진 안전 처리: ① 허용 MIME(image/jpeg·jpg·png·webp) + base64 + 크기 제한 data URL, ② 짧은 http(s) 이미지 URL */
function sanitizeVehiclePhoto_(raw) {
  if (typeof raw !== 'string') return null;
  var s = raw.trim();
  if (!s) return null;
  if (s.indexOf('data:image/') === 0) {
    if (s.length > VEHICLE_PHOTO_MAX_CHARS) return null;
    if (!VEHICLE_PHOTO_RE.test(s)) return null;
    return s;
  }
  if (s.indexOf('http') === 0 && isHttpUrl_(s)) return s;
  return null;
}

/* ---------- Drive 사진 저장 ---------- */
/** Drive 폴더 'BNCP_Fleet_Photos' — 없으면 만들고 링크 공개(보기)로 둔다. ID 는 ScriptProperties + 캐시에 저장 */
function fleetPhotoFolder_() {
  var cache = null;
  try { cache = CacheService.getScriptCache(); } catch (eC) { cache = null; }
  var cachedId = '';
  try { cachedId = cache ? (cache.get('vf_photo_folder') || '') : ''; } catch (e1) { cachedId = ''; }
  if (cachedId) { try { return DriveApp.getFolderById(cachedId); } catch (e2) {} }
  var props = PropertiesService.getScriptProperties();
  var pid = '';
  try { pid = props.getProperty(VEHICLE_PHOTO_FOLDER_KEY) || ''; } catch (e3) { pid = ''; }
  if (pid) {
    try {
      var pf = DriveApp.getFolderById(pid);
      if (cache) { try { cache.put('vf_photo_folder', pid, VEHICLE_QUEUE_TTL); } catch (e4) {} }
      return pf;
    } catch (e5) {}
  }
  var it = DriveApp.getFoldersByName(VEHICLE_PHOTO_FOLDER);
  var folder = (it && it.hasNext()) ? it.next() : DriveApp.createFolder(VEHICLE_PHOTO_FOLDER);
  var fid = folder.getId();
  try { props.setProperty(VEHICLE_PHOTO_FOLDER_KEY, fid); } catch (e6) {}
  if (cache) { try { cache.put('vf_photo_folder', fid, VEHICLE_QUEUE_TTL); } catch (e7) {} }
  try { folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e8) {}
  return folder;
}

/**
 * 사진 data URL → Drive 파일 저장 → { fileId, url(썸네일 w1200), viewUrl, bytes, fileName }
 *  tripId·stopIdx·driverName·dateStr·stopId 로 파일 이름을 만들어 나중에 찾기 쉽게 한다.
 *  실패 시 예외를 그대로 던진다 — 호출부(applyStop_)가 잡아서 photoDropped 폴백.
 */
function uploadFleetPhotoToDrive_(dataUrl, tripId, stopIdx, driverName, dateStr, stopId) {
  if (typeof dataUrl !== 'string') return null;
  var m = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([\s\S]+)$/i.exec(dataUrl.trim());
  if (!m) return null;
  var mime = m[1].toLowerCase();
  if (mime === 'image/jpg') mime = 'image/jpeg';
  var b64 = m[2].replace(/\s+/g, '');
  if (!b64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  var bytes = Utilities.base64Decode(b64);
  if (!bytes || !bytes.length) return null;
  var ext = mime === 'image/png' ? '.png' : (mime === 'image/webp' ? '.webp' : '.jpg');
  function safeName(x, n) {
    return String(x === null || x === undefined ? '' : x).replace(/[\\/:*?"<>|#%]+/g, ' ').replace(/\s+/g, '_').replace(/^_+|_+$/g, '').slice(0, n || 24);
  }
  var stamp = Utilities.formatDate(new Date(), VEHICLE_TZ, 'yyyyMMdd_HHmmss');
  var parts = ['fleet', safeName(dateStr, 10), safeName(tripId, 24), safeName(stopId || ('s' + stopIdx), 20), safeName(driverName, 20), stamp].filter(function (x) { return !!x; });
  var fileName = clip_(parts.join('_'), 140) + ext;
  var folder = fleetPhotoFolder_();
  var file = folder.createFile(Utilities.newBlob(bytes, mime, fileName));
  var fileId = file.getId();
  try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (eSh) {}
  return {
    fileId: fileId,
    url: 'https://drive.google.com/thumbnail?id=' + fileId + '&sz=w1200',
    viewUrl: 'https://drive.google.com/file/d/' + fileId + '/view',
    bytes: bytes.length,
    fileName: fileName
  };
}

/** stops → JSON. 셀 한도(45,000자)를 넘으면 사진을 먼저 빼고, 그래도 넘으면 최근 정차만 남김 */
function buildStopsJson_(stops) {
  if (!stops || !stops.length) return '[]';
  var json = JSON.stringify(stops);
  if (json.length <= VEHICLE_STOPSJSON_MAX) return json;
  var hadPhoto = false;
  var copy = stops.map(function (s) {
    if (!s || !s.photo) return s;
    hadPhoto = true;
    var c = {};
    for (var k in s) if (Object.prototype.hasOwnProperty.call(s, k)) c[k] = s[k];
    c.photo = null; c.photoDropped = true;
    return c;
  });
  if (hadPhoto) json = JSON.stringify(copy);
  if (json.length <= VEHICLE_STOPSJSON_MAX) return json;
  var out = [];
  for (var i = copy.length - 1; i >= 0; i--) {
    var trial = [copy[i]].concat(out);
    if (JSON.stringify(trial).length > VEHICLE_STOPSJSON_MAX) break;
    out = trial;
  }
  return JSON.stringify(out);
}

/* ---------- 자동 번역 (LanguageApp.translate · 무료·API 키 불필요) ---------- */
function detectTextLang_(text) {
  var s = String(text === null || text === undefined ? '' : text).trim();
  if (!s) return '';
  if (VEHICLE_BN_RE.test(s)) return 'bn';
  if (VEHICLE_KO_RE.test(s)) return 'ko';
  if (VEHICLE_LATIN_RE.test(s)) return 'en';
  return 'other';
}

/** 필드 하나를 한국어·영어로 번역. 원문 언어가 대상과 같으면 번역 호출을 건너뛴다. 실패 시 원문 폴백. */
function translateTextTarget_(text, target) {
  var s = String(text === null || text === undefined ? '' : text).trim();
  if (!s) return '';
  var src = detectTextLang_(s);
  if (src === '' || src === 'other' || src === target) return s;
  var cache = null, key = '';
  try {
    cache = CacheService.getScriptCache();
    key = 'vftr:' + src + '|' + target + '|' + s.slice(0, 120);
    var hit = cache.get(key);
    if (hit !== null && hit !== undefined && hit !== '') return String(hit);
  } catch (e) { cache = null; }
  var out = s, ok = false;
  try {
    var tr = LanguageApp.translate(s, src, target);
    if (tr && String(tr).trim()) { out = String(tr).trim(); ok = true; }
  } catch (trErr) { out = s; ok = false; }
  /* 실패(원문 폴백)는 캐시하지 않는다 — 다음 저장 때 다시 번역을 시도할 수 있게 */
  try { if (cache && key && ok) cache.put(key, out, VEHICLE_TR_CACHE_TTL); } catch (e2) {}
  return out;
}

/** 원문 → { srcLang, ko, en, raw } (srcLang: bn | ko | en | other) */
function translateTriplet_(text) {
  var s = String(text === null || text === undefined ? '' : text).trim();
  if (!s) return { srcLang: '', ko: '', en: '', raw: '' };
  var src = detectTextLang_(s) || 'other';
  if (src === 'bn') return { srcLang: src, ko: translateTextTarget_(s, 'ko'), en: translateTextTarget_(s, 'en'), raw: s };
  if (src === 'ko') return { srcLang: src, ko: s, en: translateTextTarget_(s, 'en'), raw: s };
  if (src === 'en') return { srcLang: src, ko: translateTextTarget_(s, 'ko'), en: s, raw: s };
  return { srcLang: src, ko: s, en: s, raw: s };
}

/** 감지 언어 우선순위: bn > ko > en > other */
function pickSrcLang_(list) {
  var rank = { bn: 4, ko: 3, en: 2, other: 1 };
  var best = '', bestR = 0;
  for (var i = 0; i < list.length; i++) {
    var v = String(list[i] || '');
    if ((rank[v] || 0) > bestR) { best = v; bestR = rank[v] || 0; }
  }
  return best || 'other';
}

/** stop 객체 번역 필드 채우기 (stopsJson 안에 저장) */
function translateStopFields_(st) {
  if (!st || typeof st !== 'object') return st;
  var course = translateTriplet_(String(st.building || st.zone || ''));
  var issue = translateTriplet_(String(st.memo || ''));
  var remark = translateTriplet_(String(st.remark || ''));
  st.courseKo = course.ko; st.courseEn = course.en;
  st.issueKo = issue.ko; st.issueEn = issue.en;
  st.remarkKo = remark.ko; st.remarkEn = remark.en;
  st.srcLang = pickSrcLang_([course.srcLang, issue.srcLang, remark.srcLang]);
  return st;
}

/** 운행 1건의 요약 번역 컬럼(remark·courseKo/En·issueKo/En·remarkKo/En·srcLang)을 stop 번역에서 조합 */
function summarizeTripTranslations_(rec) {
  if (!rec) return rec;
  var stops = rec.stops || [];
  var iKo = [], iEn = [], rKo = [], rEn = [], rRaw = [], srcs = [];
  for (var i = 0; i < stops.length; i++) {
    var st = stops[i];
    if (!st) continue;
    if (!st.srcLang) translateStopFields_(st);
    if (st.memo) { iKo.push(st.issueKo || st.memo); iEn.push(st.issueEn || st.memo); }
    if (st.remark) { rRaw.push(String(st.remark).trim()); rKo.push(st.remarkKo || st.remark); rEn.push(st.remarkEn || st.remark); }
    if (st.srcLang) srcs.push(st.srcLang);
  }
  function uniqJoin(arr) {
    var seen = {}, out = [];
    for (var k = 0; k < arr.length; k++) {
      var v = String(arr[k] === null || arr[k] === undefined ? '' : arr[k]).trim();
      if (!v || seen[v]) continue;
      seen[v] = 1; out.push(v);
    }
    return out.join(' / ');
  }
  var startT = translateTriplet_(String(rec.startZone || ''));
  var endT = rec.endZone ? translateTriplet_(String(rec.endZone || '')) : null;
  var endSame = !endT || String(rec.endZone || '') === String(rec.startZone || '');
  var courseKo = [startT.ko, endSame ? '' : endT.ko].filter(function (v) { return !!v; });
  var courseEn = [startT.en, endSame ? '' : endT.en].filter(function (v) { return !!v; });
  var courseRaw = [String(rec.startZone || ''), endSame ? '' : String(rec.endZone || '')].filter(function (v) { return !!v; });
  rec.remark = uniqJoin(rRaw).slice(0, 500);
  rec.courseKo = courseKo.join(' → ');
  rec.courseEn = courseEn.join(' → ');
  rec.issueKo = uniqJoin(iKo).slice(0, 1000);
  rec.issueEn = uniqJoin(iEn).slice(0, 1000);
  rec.remarkKo = uniqJoin(rKo).slice(0, 500);
  rec.remarkEn = uniqJoin(rEn).slice(0, 500);
  if (startT.srcLang) srcs.push(startT.srcLang);
  if (!endSame && endT && endT.srcLang) srcs.push(endT.srcLang);
  if (!courseRaw.length && !iKo.length && !rRaw.length) rec.srcLang = rec.srcLang || 'other';
  else rec.srcLang = pickSrcLang_(srcs);
  return rec;
}

/* ---------- 거리 계산 (하버사인) ---------- */
function haversineKm_(a, b) {
  var R = 6371, toRad = Math.PI / 180;
  var dLat = (b.lat - a.lat) * toRad, dLng = (b.lng - a.lng) * toRad;
  var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}
function computeDistanceKm_(stops, endPoint) {
  var pts = [];
  for (var i = 0; i < stops.length; i++) {
    var st = stops[i];
    if (st && typeof st.lat === 'number' && typeof st.lng === 'number' && isFinite(st.lat) && isFinite(st.lng)) pts.push({ lat: st.lat, lng: st.lng });
  }
  if (endPoint && typeof endPoint.lat === 'number' && typeof endPoint.lng === 'number') pts.push(endPoint);
  var km = 0;
  for (var j = 1; j < pts.length; j++) km += haversineKm_(pts[j - 1], pts[j]);
  return Math.round(km * 1000) / 1000;
}

function vehicleNum_(v, min, max, decimals) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'number' && typeof v !== 'string') return null;
  var n = (typeof v === 'number') ? v : Number(String(v).trim());
  if (!isFinite(n)) return null;
  if (n < min || n > max) return null;
  if (decimals !== undefined && decimals !== null) { var p = Math.pow(10, decimals); n = Math.round(n * p) / p; }
  return n;
}

/* ---------- 시트 유틸 ---------- */
function ensureVehicleTripsSheet_() { return getOrCreateSheet_(SHEET_TRIPS, VEHICLE_COLS, '#e8f1fd'); }

function getOrCreateSheet_(name, cols, color) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold').setBackground(color);
    sh.setFrozenRows(1);
  } else {
    var lastCol = Math.max(sh.getLastColumn(), 1);
    var headers = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(function (v) { return String(v).trim(); });
    cols.forEach(function (col) {
      if (headers.indexOf(col) < 0) { lastCol++; sh.getRange(1, lastCol).setValue(col).setFontWeight('bold').setBackground(color); headers.push(col); }
    });
  }
  sh.getRange(2, 1, Math.max(1, sh.getMaxRows() - 1), Math.max(cols.length, sh.getLastColumn())).setNumberFormat('@');
  return sh;
}

function findRow_(sh, key, col) {
  key = String(key || '');
  var last = sh.getLastRow();
  if (!key || last < 2) return 0;
  var vals = sh.getRange(2, col, last - 1, 1).getValues();
  for (var i = 0; i < vals.length; i++) if (String(vals[i][0]) === key) return i + 2;
  return 0;
}
function appendRow_(sh, values) { writeRow_(sh, sh.getLastRow() + 1, values); }
function writeRow_(sh, row, values) {
  var rng = sh.getRange(row, 1, 1, values.length);
  rng.setNumberFormats([values.map(function () { return '@'; })]);   // 수식 주입 방지 — 전부 텍스트 서식
  rng.setValues([values]);
}

/* ---------- 공통 유틸 ---------- */
function vehicleRowText_(v) { return (v instanceof Date) ? v.toISOString() : String(v === null || v === undefined ? '' : v); }
function isDateStr_(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')); }
function baghdadParts_(date) {
  var d = (date instanceof Date) ? date : new Date(date);
  var t = new Date(d.getTime() + 3 * 3600 * 1000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}
function todayBaghdad_() {
  var p = baghdadParts_(new Date());
  return p.y + '-' + ('0' + p.m).slice(-2) + '-' + ('0' + p.d).slice(-2);
}
function pick_(body, d, key) {
  if (body && Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined) return body[key];
  if (d && Object.prototype.hasOwnProperty.call(d, key)) return d[key];
  return undefined;
}
function clip_(s, n) { return String(s === null || s === undefined ? '' : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, n); }
function respond_(fn) {
  var out;
  try { out = fn() || {}; if (out.ok !== false) out.ok = true; }
  catch (err) { out = { ok: false, error: String(err && err.message ? err.message : err) }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}
