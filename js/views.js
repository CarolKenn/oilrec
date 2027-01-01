/* ============================================================
   views.js — 各页面渲染
   ============================================================ */
(function (w) {
  'use strict';

  var U = w.Oil.util;
  var Store = w.Oil.Store;
  var Calc = w.Oil.Calc;

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function v0(x) { return x === null || x === undefined ? '--' : String(Math.round(x)); }
  function v1(x) { return x === null || x === undefined ? '--' : String(U.round(x, 1)); }
  function v2(x) { return x === null || x === undefined ? '--' : String(U.round(x, 2)); }
  function v11(x) { return x === null || x === undefined ? '--' : Number(x).toFixed(1); }

  function statItem(label, value, unit, opts) {
    opts = opts || {};
    return '<div class="stat-item">' +
      '<div class="stat-label">' + label +
      (opts.hint ? '<button class="q" data-action="hint" data-hint="' + U.esc(opts.hint) + '">?</button>' : '') +
      '</div>' +
      '<div class="stat-value' + (opts.acc ? ' is-acc' : '') + '">' + value + '</div>' +
      '<div class="stat-unit">' + unit + '</div>' +
      '</div>';
  }

  var HINT_CONS = '两次加满之间的加油量 ÷ 行驶里程 × 100；一次都没加满时（≈）按累计加油量 ÷ 累计里程估算';
  var HINT_DIST = '里程按「本次加油到下次加油」的时间段归属，跨年、跨月的那一段按天数比例分摊到两边，不会整段算给后一个月/后一年';

  // 区间平均油耗口径：实测优先，无满箱结算时用估算
  function consInfo(s) {
    if (s.avgCons !== null) return { value: s.avgCons, est: false };
    if (s.estCons != null) return { value: s.estCons, est: true };
    return { value: null, est: false };
  }

  function fmtKm(x) {
    return String(Math.round(x)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function latestNote(info) {
    if (info.value === null) {
      if (info.total < 2) return '从第 2 次加油起可以估算，连续两次加满可精确结算';
      return '累计里程还太少，达到 100 公里后自动估算';
    }
    if (!info.estimated) {
      var t = U.slashDate(info.date) + ' 加满结算';
      if (info.pending > 0) t += ' · 之后还有 ' + info.pending + ' 次未加满，暂未计入';
      return t;
    }
    var sp = info.sample;
    return '按最近 ' + fmtKm(sp.dist) + ' 公里的累计加油量估算';
  }

  var Views = {
    /* ---------------- 首页 ---------------- */
    home: function () {
      var veh = Store.vehicle();
      $('#vehName').textContent = veh ? veh.name : '默认车辆';

      var items = Calc.index(Store.records());
      var range = w.App.state.ranges.home;
      var label = Calc.rangeLabel(range);
      $$('[data-range-label="home"]').forEach(function (el) { el.textContent = label; });

      var s = Calc.summarize(items, range);
      var settings = Store.settings();
      var refLow = Calc.refLow(veh);

      // 最新油耗：满箱实测优先，没有满箱结算时按累计估算兜底
      var info = Calc.latestInfo(items);
      var hasVal = info.value !== null;
      $('#latestMark').hidden = !(hasVal && info.estimated);
      $('#latestTag').hidden = !(hasVal && info.estimated);
      $('#latestValue').textContent = hasVal ? v2(info.value) : '--';
      $('#latestRate').textContent = hasVal
        ? (info.estimated ? '仅供参考' : Calc.rating(info.value, items.length, refLow))
        : '暂不能计算';
      $('#latestNote').textContent = latestNote(info);

      // 统计
      var ci = consInfo(s);
      $('#statGrid').innerHTML =
        statItem('平均油耗', (ci.est ? '≈' : '') + v11(ci.value), '升/百公里', { acc: true, hint: HINT_CONS }) +
        statItem('平均行程', v2(s.perDay), '公里/天', { hint: '区间内总行驶里程 ÷ 覆盖天数' }) +
        statItem('平均油费', v11(s.perKm), '元/公里', { acc: true }) +
        statItem('统计里程', v0(s.distance), '公里', { hint: HINT_DIST }) +
        statItem('累计油费', v0(s.cost), '元') +
        statItem('总计优惠', v0(s.discount), '元');

      // 参考线（按当前车辆排量 / 进气形式估算）
      $('#refLegend').textContent = '参考低位 ' + Number(refLow).toFixed(1);

      w.Chart.line($('#trendChart'), {
        points: Calc.trend(items, range),
        refLow: refLow,
        empty: items.length ? '还没有加满结算的记录，加满两次后自动生成' : '暂无油耗数据'
      });

      var barYear = w.App.state.ranges.bar.year || String(new Date().getFullYear());
      $$('[data-range-label="bar"]').forEach(function (el) { el.textContent = barYear; });
      w.Chart.bar($('#barChart'), {
        data: Calc.monthly(items, barYear),
        year: barYear
      });
    },

    /* ---------------- 详单 ---------------- */
    list: function () {
      var items = Calc.index(Store.records());
      var asc = items;
      var desc = items.slice().reverse();
      var range = w.App.state.ranges.list;
      var label = Calc.rangeLabel(range);
      $$('[data-range-label="list"]').forEach(function (el) { el.textContent = label; });

      var s = Calc.summarize(asc, range);
      var ci = consInfo(s);
      var strip = [
        { k: '累计花费', v: v0(s.cost), u: '元', acc: true },
        { k: '平均油耗', v: (ci.est ? '≈' : '') + v2(ci.value), u: '升/百公里', acc: true },
        { k: '累计行程', v: v0(s.distance), u: '公里' },
        { k: '加油次数', v: String(s.count), u: '次' },
        { k: '加油量', v: v0(s.fuel), u: '升' }
      ];
      $('#summaryStrip').innerHTML = strip.map(function (it) {
        return '<div class="strip-item"><div class="k">' + it.k + '</div>' +
          '<div class="v' + (it.acc ? ' is-acc' : '') + '">' + it.v + '</div>' +
          '<div class="u">' + it.u + '</div></div>';
      }).join('');

      var rows = desc.filter(function (r) { return Calc.inRange(r, range); });
      if (!rows.length) {
        $('#recList').innerHTML = '<div class="empty"><b>这个区间还没有记录</b>点底部「记录」记一笔</div>';
        return;
      }
      var expanded = w.App.state.expanded;
      var avg = s.avgCons !== null ? s.avgCons : s.estCons;

      $('#recList').innerHTML = rows.map(function (r) {
        var open = expanded[r.id];
        var live = r.cons === null && r.liveCons !== null;
        var val = r.cons !== null ? r.cons : r.liveCons;
        var high = (r.cons !== null && avg !== null && r.cons > avg + 0.9);
        var cls = 'rec-cons' + (high ? ' high' : '') + (live ? ' live' : '');
        var valTxt = val === null ? '--' : (live ? '<i class="apx">≈</i>' : '') + v2(val);
        var unitTxt = r.cons !== null ? '升/百公里'
          : (live ? '估算' : (r.dist === null ? '起点' : (r.fullTank ? '待结算' : '未加满')));
        var safeId = U.esc(r.id);
        var pa = U.pickPayAmount(r);
        return '<article class="rec' + (open ? ' open' : '') + '" data-id="' + safeId + '">' +
          '<button class="rec-head" data-action="toggle-rec" data-id="' + safeId + '">' +
            '<span class="rec-bar"></span>' +
            '<span class="rec-date">' + U.esc(U.slashDate(r.date)) + '</span>' +
            '<span class="' + cls + '">' + valTxt + '<em>' + unitTxt + '</em></span>' +
            '<span class="rec-odo">' + v1(r.odometer) + '<em>公里</em></span>' +
            '<svg class="ico ico-xs chev"><use href="#i-chevron-down"/></svg>' +
          '</button>' +
          '<div class="rec-body">' +
            '<div class="rec-detail">' +
              '<div class="d-col"><b>' + v2(pa) + '元</b>' +
                '<span>' + (r.volume ? v2(U.round(pa / r.volume, 2)) : '--') + '元/升</span>' +
                '<i>' + U.esc(r.fuelType || '95#汽油') + (r.station ? ' · ' + U.esc(r.station) : '') + '</i>' +
              '</div>' +
              '<div class="d-col" style="text-align:center"><b>+' + v2(r.volume) + '升</b>' +
                '<span>' + (r.amount ? v2(r.amount) + '元机显' : '--') + '</span>' +
              '</div>' +
              '<div class="d-col" style="text-align:right"><b>' + (r.dist === null ? '--' : '+' + v1(r.dist)) + '公里</b>' +
                '<span>' + (r.fullTank ? '已跳枪' : '未跳枪') + '</span>' +
              '</div>' +
              '<button class="rec-edit" data-action="edit-rec" data-id="' + safeId + '" aria-label="编辑">' +
                '<svg class="ico"><use href="#i-edit"/></svg></button>' +
            '</div>' +
            '<div class="rec-sum" data-action="edit-rec" data-id="' + safeId + '">' +
              '<span>' + (r.costPerKm === null ? '--' : v2(r.costPerKm)) + '元/公里</span>' +
              '<span>' + (r.volume ? v2(r.volume) + '升' : '--') + '</span>' +
              '<span>' + (r.dist === null ? '--' : '+' + v2(r.dist) + '公里') + '</span>' +
              '<svg class="ico ico-xs"><use href="#i-chevron-right"/></svg>' +
            '</div>' +
          '</div>' +
        '</article>';
      }).join('');
    },

    /* ---------------- 我的 ---------------- */
    me: function () {
      var db = Store.db;
      var veh = Store.vehicle();
      var items = Calc.index(Store.records());
      $('#meVehName').textContent = veh ? veh.name : '默认车辆';
      $('#meSub').textContent = '共 ' + items.length + ' 条加油记录 · ' +
        (items.length ? v0(items[items.length - 1].odometer) + ' 公里' : '还没有记录');

      // 主题 / 强调色
      $$('#segTheme button').forEach(function (b) {
        b.classList.toggle('on', b.dataset.val === db.settings.theme);
      });
      $$('#accentList .accent-item').forEach(function (b) {
        b.classList.toggle('on', b.dataset.val === db.settings.accent);
      });

      // 车辆参数
      var eng = (veh && veh.engine) || { disp: 2.0, turbo: false, offset: 0 };
      var off = Calc.clampOffset(eng.offset);
      $('#engineText').textContent = Number(eng.disp).toFixed(1) + ' L · ' +
        (eng.turbo ? '涡轮增压' : '自然吸气') +
        (off ? ' · 微调 ' + (off > 0 ? '+' : '−') + Math.abs(off).toFixed(1) : '');
      $('#refLowText').textContent = Number(Calc.refLow(veh)).toFixed(1) + ' 升/百公里';

      // 云端同步状态（Cloudflare Workers KV）
      var cs = w.Oil && w.Oil.CloudSync ? w.Oil.CloudSync.state : null;
      var statusEl = $('#cloudStatusText');
      var subEl = $('#cloudSubText');
      var syncBtn = $('#cloudSyncBtn');
      var tokenBtn = $('#cloudTokenBtn');
      var tokenSub = $('#cloudTokenSub');
      if (cs && statusEl && subEl) {
        var map = {
          local: ['仅本地模式', '未检测到云端接口，数据仅保存在当前浏览器'],
          checking: ['检测中…', '正在检测 Cloudflare Workers KV 连接'],
          syncing: ['同步中…', '正在与云端 Workers KV 同步数据'],
          synced: ['已连接云端', cs.lastSync ? ('上次同步：' + U.slashDate(String(cs.lastSync).slice(0, 10)) + ' ' + String(cs.lastSync).slice(11, 16)) : 'Workers KV 已就绪，改动将自动同步'],
          auth: ['需要访问口令', '服务端已启用 API_TOKEN 保护，请先设置访问口令'],
          error: ['连接异常', cs.error || '暂时无法连接云端，已回退到本地存储']
        };
        var pair = map[cs.status] || map.local;
        statusEl.textContent = pair[0];
        subEl.textContent = pair[1];
        if (syncBtn) syncBtn.hidden = !cs.supported;
        if (tokenBtn) tokenBtn.hidden = !(cs.supported && (cs.authRequired || cs.status === 'auth' || w.Oil.CloudSync.getToken()));
        if (tokenSub) tokenSub.textContent = w.Oil.CloudSync.getToken()
          ? '已设置口令（仅存本机，不随 JSON 导出）'
          : '点击设置口令（仅存本机，不随 JSON 导出）';
      }

      // 车辆
      $('#vehicleRows').innerHTML = db.vehicles.map(function (v) {
        var cur = v.id === db.currentVehicleId;
        return '<button class="row" data-action="switch-vehicle" data-id="' + U.esc(v.id) + '">' +
          '<div class="row-main"><b>' + U.esc(v.name) + (cur ? ' · 当前' : '') + '</b>' +
          '<span>' + (cur ? '正在使用' : '点击切换') + '</span></div>' +
          (cur ? '<svg class="ico ico-xs" style="color:var(--acc)"><use href="#i-target"/></svg>' : '') +
          '</button>';
      }).join('');
    },

    /* ---------------- 记账 ---------------- */
    entry: function (rec) {
      var veh = Store.vehicle();
      var title = $('#entryTitle');
      title.textContent = veh ? veh.name : '默认车辆';
      $('#saveBtn').textContent = rec ? '保存修改' : '保存';

      var items = Calc.index(Store.records());
      var prev = null;
      if (rec) {
        for (var i = 0; i < items.length; i++) {
          if (items[i].id === rec.id) { prev = i > 0 ? items[i - 1] : null; break; }
        }
      } else if (items.length) {
        prev = items[items.length - 1];
      }

      $('#prevHint').textContent = prev
        ? '上一条 ' + U.shortDate(prev.date) + '：' + v1(prev.odometer) + ' 公里'
        : '还没有历史记录，这是第一条';

      var last = items.length ? items[items.length - 1] : null;
      $('#fDate').value = rec ? rec.date : U.todayStr();
      $('#fTime').value = rec ? (rec.time || '08:00') : U.nowTime();
      $('#fOdo').value = rec ? rec.odometer : '';
      $('#fPrice').value = rec ? rec.unitPrice : (last ? last.unitPrice : '');
      $('#fVolume').value = rec ? rec.volume : '';
      $('#fAmount').value = rec ? rec.amount : '';
      $('#fPayPrice').value = rec ? (rec.payPrice || '') : '';
      $('#fDiscount').value = rec ? (rec.discount || '') : '';
      $('#fPayAmount').value = rec ? (rec.payAmount || '') : '';
      $('#fStation').value = rec ? (rec.station || '') : '';
      $('#fNote').value = rec ? (rec.note || '') : '';

      var fuelSel = $('#fFuel');
      fuelSel.innerHTML = w.Oil.FUELS.map(function (f) {
        return '<option value="' + f + '">' + f + '</option>';
      }).join('');
      fuelSel.value = (rec && rec.fuelType) || (last && last.fuelType) || '95#汽油';

      setSeg('#segFull', rec ? (rec.fullTank ? '1' : '0') : '1');
      Views.fullHint(rec ? rec.fullTank !== false : true);
      setSeg('#segWarn', rec ? (rec.warnLight ? '1' : '0') : '0');
      setSeg('#segLast', rec ? (rec.lastRecorded === false ? '0' : '1') : '1');

      var box = $('#photoBox');
      var clr = $('#photoClear');
      var hasPhoto = !!(rec && U.isSafeImageDataUrl(rec.photo));
      if (hasPhoto) {
        box.classList.add('has-photo');
        box.style.backgroundImage = 'url("' + rec.photo + '")';
        box.innerHTML = '';
      } else {
        box.classList.remove('has-photo');
        box.style.backgroundImage = '';
        box.innerHTML = '<svg class="ico"><use href="#i-plus"/></svg>';
      }
      if (clr) clr.hidden = !hasPhoto;

      // 重置联动状态；编辑旧记录时，原有的实付数据视为“已填”，不会被联动覆盖
      var st = w.App.state;
      st.entryAuto = {};
      st.entryPreset = {};
      st.entrySeq = {};
      st.entryTick = 0;
      // 程序预填的数（沿用上条单价 / 编辑时的原值）不算“用户亲手填的”，
      // 点进去会全选，直接输入即覆盖，避免 7.79 + 7.92 拼成 7.797.92
      var numeric = ['fPrice', 'fVolume', 'fAmount', 'fPayPrice', 'fDiscount', 'fPayAmount'];
      numeric.forEach(function (id) {
        if (w.Oil.util.num($('#' + id).value) > 0) st.entryPreset[id] = true;
      });
      if (rec) {
        // 旧记录的实付数据视为“已填”：优惠优先（改加油量时优惠不该被吃掉），其次实付单价、实付金额
        ['fPayAmount', 'fPayPrice', 'fDiscount'].forEach(function (id) {
          if (w.Oil.util.num($('#' + id).value) > 0) st.entrySeq[id] = ++st.entryTick;
        });
      }
      $('#entryScroll').scrollTop = 0;
    },

    // 是否加满的实时说明
    fullHint: function (full) {
      var el = $('#fullHint');
      if (!el) return;
      el.textContent = full
        ? '已加满：本次与上次加满之间的油耗会被精确结算。'
        : '未加满：本次油量累计到下次加满时一起结算，不会丢。';
    },

    /* ---------------- 我的统计 ---------------- */
    stats: function () {
      var items = Calc.index(Store.records());
      var st = w.App.state.stats;
      var range = statsRange(st);

      $$('#segStats button').forEach(function (b) {
        b.classList.toggle('on', b.dataset.val === st.mode);
      });
      var custom = st.mode === 'custom';
      $('#statsCtrl').hidden = custom;
      $('#statsCustom').hidden = !custom;
      $('#statsFrom').value = st.from || '';
      $('#statsTo').value = st.to || '';
      var titleEl = $('#statsTitle');
      var prevBtn = $('#statsPrev');
      var nextBtn = $('#statsNext');
      if (st.mode === 'month') {
        titleEl.textContent = st.ym.slice(0, 4) + '年' + (+st.ym.slice(5, 7)) + '月';
        titleEl.classList.remove('clickable');
        titleEl.disabled = true;
        if (prevBtn) prevBtn.disabled = false;
        if (nextBtn) nextBtn.disabled = false;
      } else if (st.mode === 'year') {
        var years = Calc.years(items);
        var minY = +years[years.length - 1];
        var maxY = +years[0];
        var curY = parseInt(st.year, 10);
        if (!isFinite(curY)) curY = maxY;
        if (curY < minY) curY = minY;
        if (curY > maxY) curY = maxY;
        st.year = String(curY);
        titleEl.innerHTML = U.esc(st.year) + '年<svg class="ico ico-xs"><use href="#i-chevron-down"/></svg>';
        titleEl.classList.add('clickable');
        titleEl.disabled = false;
        if (prevBtn) prevBtn.disabled = curY <= minY;
        if (nextBtn) nextBtn.disabled = curY >= maxY;
      }

      var s = Calc.summarize(items, range);
      var rows = [], count = 0, fuel = 0, pay = 0;
      items.forEach(function (r) {
        if (!Calc.inRange(r, range)) return;
        count++;
        fuel += U.num(r.volume);
        pay += U.pickPayAmount(r);
        rows.push(r);
      });
      var avgPrice = fuel > 0 ? pay / fuel : null;
      var ci = consInfo(s);

      $('#statsGrid').innerHTML =
        statItem('加油次数', String(count), '次') +
        statItem('累计油费', v2(pay), '元', { acc: true }) +
        statItem('累计油量', v2(fuel), '升') +
        statItem('行驶里程', v0(s.distance), '公里', { hint: HINT_DIST }) +
        statItem('平均油耗', (ci.est ? '≈' : '') + v11(ci.value), '升/百公里', {
          acc: true, hint: HINT_CONS
        }) +
        statItem('每公里油费', s.perKm === null ? '--' : v2(s.perKm), '元/公里') +
        statItem('平均油价', avgPrice === null ? '--' : v2(avgPrice), '元/升') +
        statItem('日均里程', v2(s.perDay), '公里/天') +
        statItem('单次油费', count ? v2(pay / count) : '--', '元/次');

      var list = $('#statsList');
      $('#statsListTitle').textContent = st.mode === 'month' ? '本期明细' : '按月汇总';
      if (!count) {
        list.innerHTML = '<div class="stats-empty">该区间没有加油记录</div>';
        return;
      }

      if (st.mode === 'month') {
        var head = '<div class="stats-row head"><span>日期</span><span>里程</span><span>加油量</span><span>金额</span></div>';
        var body = rows.slice().reverse().map(function (r) {
          return '<div class="stats-row">' +
            '<span>' + U.shortDate(r.date) + '</span>' +
            '<span>' + v0(r.odometer) + '</span>' +
            '<span>' + v2(r.volume) + ' 升</span>' +
            '<span class="acc">' + v2(U.pickPayAmount(r)) + ' 元</span>' +
            '</div>';
        }).join('');
        list.innerHTML = head + body;
      } else {
        var buckets = {}, order = [];
        rows.forEach(function (r) {
          var key = String(r.date).slice(0, 7);
          if (!buckets[key]) { buckets[key] = { n: 0, fuel: 0, pay: 0 }; order.push(key); }
          var b = buckets[key];
          b.n++;
          b.fuel += U.num(r.volume);
          b.pay += U.pickPayAmount(r);
        });
        order.sort().reverse();
        var head2 = '<div class="stats-row head"><span>月份</span><span>次数</span><span>加油量</span><span>金额</span></div>';
        var body2 = order.map(function (k) {
          var b = buckets[k];
          return '<div class="stats-row">' +
            '<span>' + k.slice(0, 4) + '年' + (+k.slice(5, 7)) + '月</span>' +
            '<span>' + b.n + ' 次</span>' +
            '<span>' + v0(b.fuel) + ' 升</span>' +
            '<span class="acc">' + v0(b.pay) + ' 元</span>' +
            '</div>';
        }).join('');
        list.innerHTML = head2 + body2;
      }
    }
  };

  function statsRange(st) {
    if (st.mode === 'year') return { type: 'year', year: String(st.year) };
    if (st.mode === 'custom') return { type: 'custom', from: st.from, to: st.to };
    var y = +String(st.ym).slice(0, 4), m = +String(st.ym).slice(5, 7);
    var last = new Date(y, m, 0).getDate();
    return { type: 'custom', from: st.ym + '-01', to: st.ym + '-' + U.pad2(last) };
  }

  function setSeg(sel, val) {
    $$(sel + ' button').forEach(function (b) {
      b.classList.toggle('on', b.dataset.val === val);
    });
  }

  w.Views = Views;
  w.$ = $;
  w.$$ = $$;
})(window);
