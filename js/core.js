/* ============================================================
   core.js — 工具函数 / 本地存储 / 油耗计算
   ============================================================ */
(function (w) {
  'use strict';

  var KEY = 'oilrec.v1';
  var FUELS = ['95#汽油', '92#汽油', '98#汽油', '0#柴油', '-10#柴油'];

  /* ---------------- utils ---------------- */
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function todayStr(d) { d = d || new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function nowTime(d) { d = d || new Date(); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  function num(v) {
    if (v === null || v === undefined) return 0;
    var n = parseFloat(String(v).replace(/[^\d.\-]/g, ''));
    return isFinite(n) ? n : 0;
  }
  function round(n, d) {
    d = d === undefined ? 2 : d;
    var p = Math.pow(10, d);
    var eps = n < 0 ? -1e-9 : 1e-9;
    var v = Math.round((n + eps) * p) / p;
    return v === 0 ? 0 : v;
  }
  function isValidDateStr(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    if (!m) return false;
    var y = +m[1], mo = +m[2], d = +m[3];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
    var dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCFullYear() === y && (dt.getUTCMonth() + 1) === mo && dt.getUTCDate() === d;
  }
  function isSafeImageDataUrl(s) {
    return typeof s === 'string' && /^data:image\/(?:jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(s);
  }
  function pickPayAmount(r) {
    if (!r) return 0;
    if (r.payAmount !== null && r.payAmount !== undefined && String(r.payAmount).trim() !== '') {
      var v = num(r.payAmount);
      if (isFinite(v) && v >= 0) return v;
    }
    return num(r.amount);
  }
  function fmt(n, d) {
    d = d === undefined ? 2 : d;
    if (n === null || n === undefined || !isFinite(n)) return '--';
    return Number(n).toFixed(d);
  }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function parseDate(str) {
    var p = String(str || '').split('-');
    if (p.length < 3) return null;
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    return isNaN(d.getTime()) ? null : d;
  }
  function daysBetween(a, b) {
    var d1 = parseDate(a), d2 = parseDate(b);
    if (!d1 || !d2) return 0;
    return Math.round((d2 - d1) / 86400000);
  }
  function shortDate(str) {
    var p = String(str || '').split('-');
    return p.length >= 3 ? p[1] + '-' + p[2] : str;
  }
  function slashDate(str) {
    return String(str || '').replace(/-/g, '/');
  }
  // 日期 → 天序号（UTC，避免时区/夏令时干扰）
  function dnum(str) {
    var p = String(str || '').split('-');
    if (p.length < 3) return null;
    var t = Date.UTC(+p[0], +p[1] - 1, +p[2]);
    return isNaN(t) ? null : Math.round(t / 86400000);
  }
  // 统计区间 → 半开日期窗口 [起, 止)；全部区间返回 null
  function rangeSpan(range) {
    if (!range || range.type === 'all') return null;
    var f, t;
    if (range.type === 'year') {
      f = parseInt(range.year, 10) + '-01-01';
      t = (parseInt(range.year, 10) + 1) + '-01-01';
    } else {
      f = range.from || '0000-01-01';
      var td = parseDate(range.to || '9999-12-31');
      if (!td) return null;
      t = todayStr(new Date(td.getTime() + 86400000));
    }
    var a = dnum(f), b = dnum(t);
    if (a === null || b === null || b <= a) return null;
    return [a, b];
  }
  // 一段 [a, b) 落在区间内的比例与重叠天数（同日多次加油不额外增加覆盖天数）
  function wseg(a, b, span) {
    var A = dnum(a), B = dnum(b);
    if (A === null) return null;
    if (B === null || B < A) B = A;
    if (B === A) {
      if (span && (A < span[0] || A >= span[1])) return null;
      return { w: 1, days: 0 };
    }
    if (!span) return { w: 1, days: B - A };
    var ov = Math.min(B, span[1]) - Math.max(A, span[0]);
    if (ov <= 0) return null;
    return { w: ov / (B - A), days: ov };
  }

  /* ---------------- 演示数据 ---------------- */
  /* ---------------- 参考油耗：按排量 + 进气形式估算 ----------------
     数值为该排量车型在顺畅路况下的「低位」实测油耗（升/百公里），
     同排量涡轮机进气量更大，低位值比自吸高 0.5～1.0 升。 */
  var REF_DISPS = [1.0, 1.2, 1.4, 1.5, 1.6, 1.8, 2.0, 2.4, 2.5, 3.0, 3.5, 4.0];
  var REF_TABLE = {
    na: [5.3, 5.6, 5.9, 6.2, 6.5, 7.0, 7.5, 8.6, 8.9, 10.2, 11.5, 12.6],
    turbo: [5.6, 6.1, 6.7, 7.0, 7.3, 7.8, 8.4, 9.4, 9.6, 10.8, 11.9, 12.9]
  };

  /* 查表得到基础参考值（不含手动微调） */
  function refBase(disp, turbo) {
    var table = REF_TABLE[turbo ? 'turbo' : 'na'];
    disp = num(disp) || 2.0;
    if (disp <= REF_DISPS[0]) return table[0];
    var last = REF_DISPS.length - 1;
    if (disp >= REF_DISPS[last]) return table[last];
    for (var i = 0; i < last; i++) {
      var a = REF_DISPS[i], b = REF_DISPS[i + 1];
      if (disp >= a && disp <= b) {
        var t = (disp - a) / (b - a);
        return round(table[i] + (table[i + 1] - table[i]) * t, 1);
      }
    }
    return table[last];
  }

  function clampOffset(v) {
    v = num(v) || 0;
    v = Math.round(v * 2) / 2;           // 只保留 0.5 的整数倍
    if (v > 2) v = 2;
    if (v < -2) v = -2;
    return v;
  }

  /* 实际参考值 = 查表值 + 手动微调 */
  function refLowOf(veh) {
    var e = (veh && veh.engine) || {};
    return round(refBase(e.disp, e.turbo) + clampOffset(e.offset), 1);
  }

  /* 全新安装：不带任何示例记录，由用户自己录入或导入 */
  function emptyDB() {
    var vehicle = { id: 'v1', name: '默认车辆', plate: '', model: '', engine: { disp: 2.0, turbo: false, offset: 0 } };
    return {
      version: 1,
      seedCleaned: true,
      settings: { theme: 'light', accent: 'green' },
      vehicles: [vehicle],
      currentVehicleId: vehicle.id,
      records: []
    };
  }

  /* ---------------- store ---------------- */
  var Store = {
    db: null,

    init: function () {
      var raw = null;
      try { raw = localStorage.getItem(KEY); } catch (e) { raw = null; }
      if (raw) {
        try { this.db = JSON.parse(raw); } catch (e) { this.db = null; }
      }
      if (!this.db || !this.db.records || !this.db.vehicles) {
        this.db = emptyDB();
        this.persist();
      }
      this.migrate();
      return this;
    },

    migrate: function () {
      var db = this.db;
      db.settings = Object.assign({ theme: 'light', accent: 'green' }, db.settings || {});
      if (!db.vehicles.length) db.vehicles.push({ id: 'v1', name: '默认车辆', plate: '', model: '' });
      db.vehicles.forEach(function (v) {
        var e = v.engine || {};
        v.engine = {
          disp: num(e.disp) || 2.0,
          turbo: !!e.turbo,
          offset: clampOffset(e.offset)
        };
      });
      if (!this.vehicle()) db.currentVehicleId = db.vehicles[0].id;
      db.records = db.records.filter(function (r) { return r && isValidDateStr(r.date); }).map(function (r) {
        r.volume = num(r.volume);
        r.amount = num(r.amount);
        r.payAmount = pickPayAmount(r);
        r.unitPrice = num(r.unitPrice);
        r.discount = num(r.discount);
        r.odometer = num(r.odometer);
        r.fullTank = r.fullTank !== false;
        r.photo = isSafeImageDataUrl(r.photo) ? r.photo : '';
        r.vehicleId = r.vehicleId || db.currentVehicleId;
        return r;
      });

      // 一次性清理：老版本首次打开会写入 38 条示例记录（id 以 seed 开头）。
      // 只删这些，用户自己录入或导入的数据一条都不碰。
      if (!db.seedCleaned) {
        db.records = db.records.filter(function (r) { return String(r.id || '').indexOf('seed') !== 0; });
        db.seedCleaned = true;
        this.persist();
      }
    },

    persist: function (opts) {
      var skipPush = opts && opts.skipPush;
      try {
        localStorage.setItem(KEY, JSON.stringify(this.db));
        if (!skipPush && w.Oil && w.Oil.CloudSync) {
          w.Oil.CloudSync.schedulePush();
        }
        return true;
      } catch (e) {
        if (w.App && w.App.toast) w.App.toast('本地存储空间不足，建议先导出备份并清理照片');
        return false;
      }
    },

    settings: function () { return this.db.settings; },

    vehicle: function (id) {
      id = id || this.db.currentVehicleId;
      var list = this.db.vehicles;
      for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
      return list[0] || null;
    },

    setVehicle: function (id) {
      this.db.currentVehicleId = id;
      this.persist();
    },

    addVehicle: function (name) {
      var v = { id: uid(), name: name || ('车辆 ' + (this.db.vehicles.length + 1)), plate: '', model: '',
        engine: { disp: 2.0, turbo: false, offset: 0 } };
      this.db.vehicles.push(v);
      this.db.currentVehicleId = v.id;
      this.persist();
      return v;
    },

    updateVehicle: function (id, patch) {
      var v = this.vehicle(id);
      if (!v) return;
      Object.assign(v, patch);
      this.persist();
    },

    removeVehicle: function (id) {
      if (this.db.vehicles.length <= 1) return false;
      this.db.vehicles = this.db.vehicles.filter(function (v) { return v.id !== id; });
      this.db.records = this.db.records.filter(function (r) { return r.vehicleId !== id; });
      if (this.db.currentVehicleId === id) this.db.currentVehicleId = this.db.vehicles[0].id;
      this.persist();
      return true;
    },

    records: function (vehicleId) {
      var vid = vehicleId || this.db.currentVehicleId;
      return this.db.records.filter(function (r) { return r.vehicleId === vid; });
    },

    record: function (id) {
      var list = this.db.records;
      for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
      return null;
    },

    saveRecord: function (rec) {
      var idx = -1;
      for (var i = 0; i < this.db.records.length; i++) {
        if (this.db.records[i].id === rec.id) { idx = i; break; }
      }
      if (idx >= 0) this.db.records[idx] = rec;
      else this.db.records.push(rec);
      return this.persist();
    },

    deleteRecord: function (id) {
      this.db.records = this.db.records.filter(function (r) { return r.id !== id; });
      this.persist();
    },

    clearRecords: function () {
      var vid = this.db.currentVehicleId;
      this.db.records = this.db.records.filter(function (r) { return r.vehicleId !== vid; });
      this.persist();
    },

    replaceRecords: function (records) {
      var vid = this.db.currentVehicleId;
      this.db.records = this.db.records.filter(function (r) { return r.vehicleId !== vid; }).concat(records);
      this.persist();
    },

    exportJSON: function () {
      return JSON.stringify({
        app: 'oilrec',
        version: 1,
        exportedAt: new Date().toISOString(),
        settings: this.db.settings,
        vehicles: this.db.vehicles,
        currentVehicleId: this.db.currentVehicleId,
        records: this.db.records
      }, null, 2);
    },

    importJSON: function (obj, opts) {
      var persistOpts = opts && opts.skipPush ? { skipPush: true } : undefined;
      if (!obj) return false;
      var isFullBackup = !Array.isArray(obj) && obj.app === 'oilrec' &&
        Array.isArray(obj.vehicles) && Array.isArray(obj.records);
      function cleanRecord(r, fallbackVid, validVids) {
        var rvid = (validVids && validVids[r.vehicleId]) ? String(r.vehicleId) : fallbackVid;
        return {
          id: String(r.id || uid()),
          vehicleId: rvid,
          date: String(r.date),
          time: String(r.time || '08:00'),
          odometer: num(r.odometer),
          unitPrice: num(r.unitPrice),
          volume: num(r.volume),
          amount: num(r.amount),
          discount: num(r.discount),
          payPrice: num(r.payPrice),
          payAmount: pickPayAmount(r),
          fullTank: r.fullTank !== false,
          warnLight: !!r.warnLight,
          lastRecorded: r.lastRecorded !== false,
          station: String(r.station || ''),
          fuelType: String(r.fuelType || '95#汽油'),
          note: String(r.note || ''),
          photo: isSafeImageDataUrl(r.photo) ? r.photo : '',
          createdAt: r.createdAt || Date.now()
        };
      }
      if (isFullBackup) {
        var vMap = {};
        var vehicles = obj.vehicles.filter(function (v) { return v && v.id; }).map(function (v) {
          var id = String(v.id);
          vMap[id] = true;
          var e = v.engine || {};
          return {
            id: id,
            name: String(v.name || '默认车辆'),
            plate: String(v.plate || ''),
            model: String(v.model || ''),
            engine: {
              disp: num(e.disp) || 2.0,
              turbo: !!e.turbo,
              offset: clampOffset(e.offset)
            }
          };
        });
        if (!vehicles.length) return false;
        var defaultVid = vMap[obj.currentVehicleId] ? String(obj.currentVehicleId) : vehicles[0].id;
        var restored = obj.records
          .filter(function (r) { return r && isValidDateStr(r.date); })
          .map(function (r) { return cleanRecord(r, defaultVid, vMap); });
        this.db.settings = Object.assign({ theme: 'light', accent: 'green' }, obj.settings || {});
        this.db.vehicles = vehicles;
        this.db.currentVehicleId = defaultVid;
        this.db.records = restored;
        this.db.seedCleaned = true;
        this.migrate();
        return this.persist(persistOpts);
      }
      var list = obj.records || (Array.isArray(obj) ? obj : null);
      if (!list) return false;
      var vid = this.db.currentVehicleId;
      var cleaned = list
        .filter(function (r) { return r && isValidDateStr(r.date); })
        .map(function (r) { return cleanRecord(r, vid, null); });
      if (!cleaned.length) return false;
      if (persistOpts) {
        var curVid = this.db.currentVehicleId;
        this.db.records = this.db.records.filter(function (r) { return r.vehicleId !== curVid; }).concat(cleaned);
        return this.persist(persistOpts);
      }
      this.replaceRecords(cleaned);
      return true;
    }
  };

  /* ---------------- 油耗计算 ---------------- */
  // 估算口径参数：满箱法拿不到结果时的兜底
  var EST_WINDOW = 12;        // 最多回看最近 12 次加油
  var EST_MIN_DIST = 300;     // 样本里程不足 300 公里时扩大到全部记录
  var EST_FLOOR_DIST = 100;   // 低于 100 公里不给估算，误差太大
  var LIVE_WINDOW = 12;       // 「进行中」参考值只看最近 12 段
  var LIVE_MIN_DIST = 200;    // 累计里程不足 200 公里时不给参考值

  function odoSort(a, b) {
    return (a.odometer - b.odometer) || String(a.date).localeCompare(String(b.date));
  }

  // 累计口径：Σ 加油量 ÷ Σ 里程（首条只作为起点，其油量不计入）
  function cumAgg(list) {
    var fuel = 0, dist = 0, n = 0, from = null, to = null;
    for (var i = 1; i < list.length; i++) {
      // 中间漏记过加油：之前的累计不可用，从本条重新开始
      if (list[i].lastRecorded === false) {
        fuel = 0; dist = 0; n = 0; from = null;
        continue;
      }
      var d = list[i].dist;
      if (d === null || d === undefined || !(d > 0)) continue;
      fuel += num(list[i].volume);
      dist += d;
      n++;
      if (!from) from = list[i - 1];
      to = list[i];
    }
    if (n < 2 || dist <= 0 || fuel <= 0) return null;
    return {
      cons: round(fuel / dist * 100, 2),
      fuel: round(fuel, 2),
      dist: round(dist, 1),
      count: n,
      from: from ? from.date : null,
      to: to ? to.date : null
    };
  }

  var Calc = {
    // 按里程升序，计算每条记录的行驶距离、油耗
    index: function (records) {
      var list = records.slice().sort(odoSort);
      var accFuel = 0, accDist = 0, accFrom = null;
      // 滚动窗口：最近 LIVE_WINDOW 段的加油量与里程，用于未结算记录的参考值
      var win = [], winFuel = 0, winDist = 0;

      return list.map(function (r, i) {
        var prev = i ? list[i - 1] : null;
        var dist = prev ? round(r.odometer - prev.odometer, 1) : null;
        // 上一条没记录过：这段里程的加油量不完整，放弃累计，从本条重新开始
        if (r.lastRecorded === false) {
          accFuel = 0;
          accDist = 0;
          accFrom = null;
          win = [];
          winFuel = 0;
          winDist = 0;
        } else if (dist !== null && dist > 0) {
          if (!(accDist > 0)) accFrom = prev ? prev.date : r.date;
          accDist += dist;
          accFuel += num(r.volume);
          var f = num(r.volume);
          win.push({ f: f, d: dist });
          winFuel += f;
          winDist += dist;
          while (win.length > LIVE_WINDOW) {
            var old = win.shift();
            winFuel -= old.f;
            winDist -= old.d;
          }
        }
        var cons = null, segFuel = null, segDist = null, segFrom = null;
        if (r.fullTank && accDist > 0) {
          segFuel = round(accFuel, 2);
          segDist = round(accDist, 1);
          segFrom = accFrom || r.date;
          cons = round(accFuel / accDist * 100, 2);
          accFuel = 0;
          accDist = 0;
          accFrom = null;
        }
        // 还没结算：给一个「最近累计加油量 ÷ 累计里程」的参考值，下次加满会被精确值替换
        var liveCons = null, liveDist = null;
        if (cons === null && win.length && winDist >= LIVE_MIN_DIST) {
          liveCons = round(winFuel / winDist * 100, 2);
          liveDist = round(winDist, 1);
        }
        return Object.assign({}, r, {
          dist: dist,
          cons: cons,
          segFuel: segFuel,
          segDist: segDist,
          segFrom: segFrom,
          liveCons: liveCons,
          liveDist: liveDist,
          costPerKm: (dist !== null && dist > 0) ? round(num(r.payAmount) / dist, 2) : null
        });
      });
    },

    // 估算油耗：没有满箱结算时的近似值
    // items 必须是 index() 的结果（依赖 dist 字段）
    estimate: function (items) {
      var list = (items || []).filter(function (r) {
        return r && r.odometer != null && isFinite(Number(r.odometer));
      });
      if (list.length < 3) return null;
      list = list.slice().sort(odoSort);

      var res = null;
      var win = EST_WINDOW;
      if (list.length > win) res = cumAgg(list.slice(list.length - win));
      // 窗口内里程太短，扩大样本到全部
      if (!res || res.dist < EST_MIN_DIST) res = cumAgg(list);
      if (!res || res.dist < EST_FLOOR_DIST) return null;

      res.window = Math.min(list.length, EST_WINDOW);
      res.whole = list.length <= EST_WINDOW;
      res.total = list.length;
      return res;
    },

    inRange: function (r, range) {
      if (!range || range.type === 'all') return true;
      if (range.type === 'year') return String(r.date).slice(0, 4) === String(range.year);
      if (range.type === 'custom') {
        var from = range.from || '0000-00-00';
        var to = range.to || '9999-99-99';
        return r.date >= from && r.date <= to;
      }
      return true;
    },

    summarize: function (items, range) {
      var rows = items.filter(function (r) { return Calc.inRange(r, range); });
      var out = {
        count: rows.length, cost: 0, fuel: 0, discount: 0,
        distance: 0, avgCons: null, estCons: null, estCount: 0, estDist: 0,
        consMode: null, perKm: null, perDay: null, days: 0
      };
      if (!rows.length) return out;
      var segD = 0, segF = 0, cover = 0;
      rows.forEach(function (r) {
        var pa = pickPayAmount(r);
        out.cost += pa;
        out.fuel += num(r.volume);
        out.discount += Math.max(0, num(r.amount) - pa);
      });

      // 里程 / 油量按时间分摊：跨年、跨月的那一段，按落在区间内的天数比例切给两边
      var span = rangeSpan(range);
      items.forEach(function (r, i) {
        var p = i ? items[i - 1] : null;
        // 漏记的一次只影响油耗（油量不完整），里程本身仍然是真跑过的
        if (!p) return;
        if (r.dist !== null && r.dist > 0) {
          var w1 = wseg(p.date, r.date, span);
          if (w1) { out.distance += r.dist * w1.w; cover += w1.days; }
        }
        if (r.cons !== null) {
          var w2 = wseg(r.segFrom || r.date, r.date, span);
          if (w2) { segD += r.segDist * w2.w; segF += r.segFuel * w2.w; }
        }
      });

      if (segD > 0) {
        out.avgCons = round(segF / segD * 100, 2);
        out.consMode = 'measured';
      } else {
        // 区间内一次都没满箱结算，退化为累计估算
        var est = Calc.estimate(rows);
        if (est) {
          out.estCons = est.cons;
          out.estCount = est.count;
          out.estDist = est.dist;
          out.consMode = 'estimated';
        }
      }
      if (out.distance > 0) out.perKm = round(out.cost / out.distance, 2);
      out.days = cover;
      if (cover > 0) out.perDay = round(out.distance / cover, 2);
      out.cost = round(out.cost, 2);
      out.discount = round(out.discount, 2);
      out.fuel = round(out.fuel, 2);
      out.distance = round(out.distance, 1);
      return out;
    },

    // 区间内油耗曲线
    trend: function (items, range) {
      return items
        .filter(function (r) { return r.cons !== null && Calc.inRange(r, range); })
        .map(function (r) { return { date: r.date, value: r.cons, id: r.id }; });
    },

    // 月度油费
    monthly: function (items, year) {
      var arr = [];
      for (var m = 1; m <= 12; m++) arr.push({ month: m, value: 0, count: 0 });
      items.forEach(function (r) {
        if (String(r.date).slice(0, 4) !== String(year)) return;
        var m = parseInt(String(r.date).slice(5, 7), 10);
        if (m >= 1 && m <= 12) {
          arr[m - 1].value += pickPayAmount(r);
          arr[m - 1].count++;
        }
      });
      arr.forEach(function (o) { o.value = round(o.value, 2); });
      return arr;
    },

    years: function (items) {
      var cy = new Date().getFullYear();
      var minY = cy, maxY = cy;
      (items || []).forEach(function (r) {
        var ys = String((r && r.date) || '').slice(0, 4);
        if (!/^\d{4}$/.test(ys)) return;
        var y = parseInt(ys, 10);
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      });
      var list = [];
      for (var y = maxY; y >= minY; y--) list.push(String(y));
      return list;
    },

    latest: function (items) {
      for (var i = items.length - 1; i >= 0; i--) {
        if (items[i].cons !== null) return items[i];
      }
      return null;
    },

    // 首页展示口径：满箱实测优先，缺失时用累计估算兜底
    latestInfo: function (items) {
      var list = (items || []).slice().sort(odoSort);
      var measured = null, mi = -1;
      for (var i = list.length - 1; i >= 0; i--) {
        if (list[i].cons !== null) { measured = list[i]; mi = i; break; }
      }
      var est = Calc.estimate(list);
      return {
        value: measured ? measured.cons : (est ? est.cons : null),
        estimated: !measured,
        rec: measured,
        date: measured ? measured.date : null,
        pending: measured ? Math.max(0, list.length - 1 - mi) : 0,
        sample: est,
        total: list.length
      };
    },

    rangeLabel: function (range) {
      if (!range || range.type === 'all') return '全部';
      if (range.type === 'year') return range.year + '年';
      if (range.type === 'custom') return '自定义';
      return '全部';
    },

    rating: function (cons, count, refLow) {
      if (cons === null || count < 3) return '暂不能评级';
      if (cons <= refLow) return '表现优秀';
      if (cons <= refLow + 1.2) return '表现良好';
      return '油耗偏高';
    },

    refLow: function (veh) { return refLowOf(veh || Store.vehicle()); },

    refBase: function (disp, turbo) { return refBase(disp, turbo); },

    clampOffset: clampOffset,

    MAX_OFFSET: 2,

    REF_DISPS: REF_DISPS
  };

  /* ---------------- 可选云端同步（Cloudflare Workers KV） ---------------- */
  var TOKEN_KEY = 'oilrec.api_token';
  var CloudSync = {
    state: {
      supported: false,
      enabled: false,
      status: 'local',   // local | checking | synced | syncing | auth | error
      authRequired: false,
      lastSync: '',
      busy: false,
      error: ''
    },
    _timer: null,
    _onChange: null,
    _onPulled: null,

    getToken: function () {
      try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; }
    },
    setToken: function (t) {
      try {
        var v = String(t || '').trim();
        if (v) localStorage.setItem(TOKEN_KEY, v);
        else localStorage.removeItem(TOKEN_KEY);
      } catch (e) { /* noop */ }
    },
    _headers: function (extra) {
      var h = Object.assign({}, extra || {});
      var tk = this.getToken();
      if (tk) h['Authorization'] = 'Bearer ' + tk;
      return h;
    },
    _notify: function () {
      if (typeof this._onChange === 'function') this._onChange(this.state);
    },
    _fetchWithTimeout: function (url, opts, ms) {
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) { /* noop */ } }, ms || 3000) : null;
      var reqOpts = Object.assign({ cache: 'no-store' }, opts || {});
      if (ctrl) reqOpts.signal = ctrl.signal;
      return fetch(url, reqOpts).then(function (res) {
        if (timer) clearTimeout(timer);
        return res;
      }, function (err) {
        if (timer) clearTimeout(timer);
        throw err;
      });
    },

    init: function (handlers) {
      handlers = handlers || {};
      this._onChange = handlers.onChange || null;
      this._onPulled = handlers.onPulled || null;
      var self = this;
      return this.probe().then(function (ok) {
        if (!ok) return false;
        return self.pull({ pushIfEmpty: true });
      });
    },

    probe: function () {
      var self = this;
      if (typeof fetch !== 'function' || (typeof location !== 'undefined' && location.protocol === 'file:')) {
        this.state.supported = false;
        this.state.enabled = false;
        this.state.status = 'local';
        this._notify();
        return Promise.resolve(false);
      }
      this.state.status = 'checking';
      return this._fetchWithTimeout('/api/health', { method: 'GET' }, 2500)
        .then(function (res) {
          if (!res.ok) return null;
          var ct = (res.headers.get('content-type') || '').toLowerCase();
          if (ct.indexOf('application/json') < 0) return null;
          return res.json();
        })
        .then(function (info) {
          if (!info || !info.ok || !info.kv) {
            self.state.supported = false;
            self.state.enabled = false;
            self.state.status = 'local';
            self.state.authRequired = false;
            self._notify();
            return false;
          }
          self.state.supported = true;
          self.state.enabled = true;
          self.state.authRequired = !!info.authRequired;
          self.state.status = 'synced';
          self.state.error = '';
          self._notify();
          return true;
        })
        .catch(function () {
          self.state.supported = false;
          self.state.enabled = false;
          self.state.status = 'local';
          self._notify();
          return false;
        });
    },

    pull: function (opts) {
      opts = opts || {};
      var self = this;
      if (!this.state.enabled) return Promise.resolve({ ok: false, reason: 'local' });
      this.state.busy = true;
      this.state.status = 'syncing';
      this._notify();
      return this._fetchWithTimeout('/api/data', {
        method: 'GET',
        headers: this._headers()
      }, 6000)
        .then(function (res) {
          if (res.status === 401) {
            self.state.busy = false;
            self.state.authRequired = true;
            self.state.status = 'auth';
            self.state.error = '需要访问口令';
            self._notify();
            return { ok: false, auth: true };
          }
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json().then(function (body) {
            self.state.busy = false;
            if (body && body.exists && body.data) {
              var ok = Store.importJSON(body.data, { skipPush: true });
              self.state.status = ok ? 'synced' : 'error';
              self.state.lastSync = body.data.updatedAt || new Date().toISOString();
              self.state.error = ok ? '' : '云端数据解析失败';
              self._notify();
              if (ok && typeof self._onPulled === 'function') self._onPulled(body.data);
              return { ok: ok, pulled: ok };
            }
            // 云端尚无数据：若本地已有记录且允许，自动首次上传
            if (opts.pushIfEmpty && Store.db && Store.db.records && Store.db.records.length) {
              return self.push();
            }
            self.state.status = 'synced';
            self.state.error = '';
            self._notify();
            return { ok: true, empty: true };
          });
        })
        .catch(function (err) {
          self.state.busy = false;
          self.state.status = 'error';
          self.state.error = (err && err.message) || '网络异常';
          self._notify();
          return { ok: false, error: self.state.error };
        });
    },

    push: function () {
      var self = this;
      if (!this.state.enabled) return Promise.resolve({ ok: false, reason: 'local' });
      this.state.busy = true;
      this.state.status = 'syncing';
      this._notify();
      return this._fetchWithTimeout('/api/data', {
        method: 'PUT',
        headers: this._headers({ 'Content-Type': 'application/json' }),
        body: Store.exportJSON()
      }, 8000)
        .then(function (res) {
          if (res.status === 401) {
            self.state.busy = false;
            self.state.authRequired = true;
            self.state.status = 'auth';
            self.state.error = '需要访问口令';
            self._notify();
            return { ok: false, auth: true };
          }
          if (!res.ok) {
            return res.json().catch(function () { return {}; }).then(function (j) {
              throw new Error((j && j.error) || ('HTTP ' + res.status));
            });
          }
          return res.json().then(function (body) {
            self.state.busy = false;
            self.state.status = 'synced';
            self.state.lastSync = (body && body.updatedAt) || new Date().toISOString();
            self.state.error = '';
            self._notify();
            return { ok: true, pushed: true, updatedAt: self.state.lastSync };
          });
        })
        .catch(function (err) {
          self.state.busy = false;
          self.state.status = 'error';
          self.state.error = (err && err.message) || '上传失败';
          self._notify();
          return { ok: false, error: self.state.error };
        });
    },

    schedulePush: function () {
      var self = this;
      if (!this.state.enabled) return;
      clearTimeout(this._timer);
      this._timer = setTimeout(function () {
        self.push();
      }, 800);
    },

    syncNow: function () {
      var self = this;
      if (!this.state.supported) {
        return this.probe().then(function (ok) {
          if (!ok) return { ok: false, reason: 'local' };
          return self.pull({ pushIfEmpty: true });
        });
      }
      return this.pull({ pushIfEmpty: true });
    }
  };

  w.Oil = {
    KEY: KEY,
    TOKEN_KEY: TOKEN_KEY,
    FUELS: FUELS,
    Store: Store,
    Calc: Calc,
    CloudSync: CloudSync,
    util: {
      pad2: pad2, todayStr: todayStr, nowTime: nowTime, uid: uid, num: num,
      round: round, fmt: fmt, esc: esc, parseDate: parseDate,
      daysBetween: daysBetween, shortDate: shortDate, slashDate: slashDate,
      isValidDateStr: isValidDateStr, isSafeImageDataUrl: isSafeImageDataUrl,
      pickPayAmount: pickPayAmount
    }
  };
})(window);
