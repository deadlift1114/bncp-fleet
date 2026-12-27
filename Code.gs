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
 *
 * 안전 처리
 *   - 같은 tripId 는 항상 같은 행(upsert) → 중복 운행 행이 생기지 않음
 *   - 같은 대기함 항목 id / 같은 stop.id 는 재전송돼도 한 번만 반영(멱등)
 *   - 모든 셀은 텍스트 서식('@')으로 먼저 지정한 뒤 기록 → 수식 주입 차단
 *   - 사진(data URL)은 image/jpeg·jpg·png·webp + 크기 제한만 허용, stopsJson 셀 한도(45,000자)를 넘으면 사진을 빼고 저장
 *   - distanceKm: stop·end 의 위경도(lat/lng)를 순서대로 이은 하버사인 직선거리 합(km, 소수 3자리).
 *     payload.distanceKm(0~10000)가 오면 그 값을 우선 사용.
 */

var SHEET_TRIPS = 'VehicleTrips';
var VEHICLE_COLS = ['tripId', 'date', 'worker', 'vehicleNo', 'vehicleMgmtNo', 'vehicleType', 'vehicleSubtype', 'vehicleNote',
  'status', 'startTime', 'startZone', 'endTime', 'endZone', 'distanceKm', 'stopsJson', 'updatedAt'];

var VEHICLE_TYPES = ['bus', 'dredging', 'water_tanker', 'heavy_equipment', 'other'];
var VEHICLE_SUBTYPES = ['excavator', 'forklift', 'skid_loader'];
var VEHICLE_STOP_TYPES = ['electrical', 'plumbing', 'ac', 'boiler', 'other'];
var VEHICLE_STOP_STATUS = ['done', 'progress', 'issue'];
var VEHICLE_KINDS = ['trip_start', 'stop', 'trip_end'];
var VEHICLE_STATUSES = ['running', 'ended'];

var VEHICLE_STOPSJSON_MAX = 45000;           // stopsJson 셀 최대 길이 (Google Sheets 셀 50,000자 제한 여유분)
var VEHICLE_PHOTO_MAX_CHARS = 200000;        // 사진 data URL 최대 길이(약 150KB 원본)
var VEHICLE_PHOTO_RE = /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=\s]+$/;
var VEHICLE_STOPS_MAX = 300;
var VEHICLE_TS_MAX = 4102444800000;          // 2100-01-01 (ms) — 비정상 타임스탬프 차단
var VEHICLE_QUEUE_TTL = 21600;               // 6시간 — 같은 대기함 항목 재전송 차단
var VEHICLE_TZ = 'Asia/Baghdad';

/** 최초 1회(선택) 실행: VehicleTrips 시트 + 머리글 생성 + 권한 승인 */
function setup() {
  ensureVehicleTripsSheet_();
  return 'setup ok';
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
    if (action === 'deleteTrip') {
      var delLock = LockService.getScriptLock();
      delLock.waitLock(20000);
      try { return deleteTrip_(body, d); }
      finally { try { delLock.releaseLock(); } catch (x) {} }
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
           endPoint: null };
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
    endPoint: null
  };
}

function tripToRow_(rec) {
  var stops = rec.stops || [];
  return [rec.tripId, rec.date, rec.worker, rec.vehicleNo, rec.vehicleMgmtNo, rec.vehicleType, rec.vehicleSubtype, rec.vehicleNote,
          rec.status, rec.startTime, rec.startZone, rec.endTime, rec.endZone, rec.distanceKm, buildStopsJson_(stops), rec.updatedAt];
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
  var rawPhoto = raw.photo;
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
    lat: lat,
    lng: lng,
    durMin: durMin === null ? null : Math.round(durMin),
    photo: photo
  };
  if (!photo && typeof rawPhoto === 'string' && rawPhoto.replace(/\s/g, '')) out.photoRejected = true;
  return out;
}

/** 사진 data URL 안전 처리: 허용 MIME(image/jpeg·jpg·png·webp) + base64 + 크기 제한만 통과 */
function sanitizeVehiclePhoto_(raw) {
  if (typeof raw !== 'string') return null;
  var s = raw.trim();
  if (!s) return null;
  if (s.length > VEHICLE_PHOTO_MAX_CHARS) return null;
  if (s.indexOf('data:image/') !== 0) return null;
  if (!VEHICLE_PHOTO_RE.test(s)) return null;
  return s;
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
