/**
 * 开盘啦（Kaipanla）每日积分任务 - Quantumult X 脚本
 *
 * 功能：
 *   1. 自动静默捕获并更新登录凭据（UserID / Token / DeviceID / KaiPanCode），凭据未变化时不弹通知。
 *   2. 每日定时自动检查并完成以下每日积分任务：
 *      - 登录签到（+10~50 积分，连续签到递增）
 *      - 使用 3 个功能（+20 积分）
 *      - 分享文章/明天炒什么（+50 积分）
 *      - 留言评论或点赞（+80 积分，自动获取最新龙虎榜评论并点赞未赞评论）
 *   3. 完成后自动复查任务进度与当前积分，推送通知汇总。
 *
 * Quantumult X 配置：
 *
 * 1) 远程重写引用（Rewrite -> Resource 添加，用于自动捕获和刷新凭据）：
 *    https://raw.githubusercontent.com/Knicocin/kpl_checkin/main/kpl_checkin.conf
 *
 * 2) 定时任务（Profile -> Edit -> [task_local]）：
 *    5 8 * * * https://raw.githubusercontent.com/Knicocin/kpl_checkin/main/kpl_checkin.js, tag=开盘啦每日积分, enabled=true
 */

const SCRIPT_NAME = "开盘啦每日积分";
const STORE_KEY = "kpl_checkin_auth_v1";
const API_LHB = "https://applhb.kaipanla.com/w1/api/index.php";

// 默认分享任务校验码（从开盘啦 App 抓包获得；若客户端触发过分享请求会自动更新覆盖）
const DEFAULT_KAIPAN_CODE = "43b3dad442b3f586a4f71f8c87294ad1";
const DEFAULT_APP_UA = "%E5%BC%80%E7%9B%98%E5%95%A6/0 CFNetwork/3826.600.41.2.1 Darwin/24.6.0";
const DEFAULT_WEB_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ;kaipanla_ios 6.5.30.0";

const isRequestMode = typeof $request !== "undefined";

if (isRequestMode) {
  handleCapture();
} else {
  runDailyTasks()
    .catch((err) => {
      const msg = err && err.message ? err.message : String(err);
      console.log(`[KPL] 运行异常: ${msg}`);
      $notify(SCRIPT_NAME, "执行异常", msg);
    })
    .finally(() => {
      $done();
    });
}

// ============================================================
// 一、凭据自动捕获（script-request-body）
// ============================================================
function handleCapture() {
  try {
    const req = $request || {};
    const params = Object.assign({}, parseQuery(req.url || ""), parseForm(req.body || ""));

    const userId = (params.UserID || "").trim();
    const token = (params.Token || "").trim();
    const deviceId = (params.DeviceID || "").trim();

    if (!userId || userId === "0" || !token || token === "0" || token.length < 16) {
      return;
    }

    const oldAuth = loadAuth() || {};
    const headers = req.headers || {};
    const ua = headers["User-Agent"] || headers["user-agent"] || "";
    const isNativeUA = ua && !/Mozilla\/5\.0/i.test(ua);

    const newAuth = {
      UserID: userId,
      Token: token,
      DeviceID: deviceId || oldAuth.DeviceID || "",
      PhoneOSNew: params.PhoneOSNew || oldAuth.PhoneOSNew || "2",
      VerSion: params.VerSion || oldAuth.VerSion || "6.5.30.0",
      apiv: params.apiv || oldAuth.apiv || "w50",
      KaiPanCode: params.KaiPanCode || oldAuth.KaiPanCode || DEFAULT_KAIPAN_CODE,
      AppUA: isNativeUA ? ua : oldAuth.AppUA || DEFAULT_APP_UA,
      WebUA: !isNativeUA && ua ? ua : oldAuth.WebUA || DEFAULT_WEB_UA,
      updatedAt: formatNow(),
    };

    const changed =
      oldAuth.UserID !== newAuth.UserID ||
      oldAuth.Token !== newAuth.Token ||
      oldAuth.DeviceID !== newAuth.DeviceID ||
      (params.KaiPanCode && oldAuth.KaiPanCode !== params.KaiPanCode);

    if (changed) {
      saveAuth(newAuth);
      const isFirst = !oldAuth.Token;
      const tip = params.KaiPanCode && oldAuth.KaiPanCode !== params.KaiPanCode
        ? "登录凭据及分享码已更新"
        : isFirst
        ? "首次获取登录凭据成功，现在可运行定时任务"
        : "登录凭据已自动刷新";
      console.log(`[KPL] ${tip} (UserID=${mask(newAuth.UserID)}, VerSion=${newAuth.VerSion})`);
      $notify(SCRIPT_NAME, isFirst ? "获取凭据成功" : "凭据已更新", `${tip}\n账号 ID: ${mask(newAuth.UserID)}`);
    }
  } catch (err) {
    console.log(`[KPL] 捕获凭据异常: ${err && err.message ? err.message : String(err)}`);
  } finally {
    $done({});
  }
}

// ============================================================
// 二、每日积分任务主流程（task_local）
// ============================================================
async function runDailyTasks() {
  const auth = loadAuth();
  if (!auth || !auth.UserID || !auth.Token) {
    const tip = "尚未获取开盘啦登录凭据。请启用重写引用后，打开一次开盘啦 App 再运行本任务。";
    console.log(`[KPL] ${tip}`);
    $notify(SCRIPT_NAME, "缺少登录凭据", tip);
    return;
  }

  console.log(`[KPL] 开始执行每日积分任务 (UserID=${mask(auth.UserID)}, Ver=${auth.VerSion})`);

  // 1. 拉取初始任务列表与账户信息
  const beforeInfo = await fetchUserInfo(auth);
  if (!isSuccess(beforeInfo) || !beforeInfo.Task) {
    const errMsg = beforeInfo && (beforeInfo.errmsg || beforeInfo.msg || `errcode=${beforeInfo.errcode}`);
    const tip = `获取任务列表失败（${errMsg || "凭据可能已过期"}），请打开一次开盘啦 App 自动刷新凭据。`;
    console.log(`[KPL] ${tip}`);
    $notify(SCRIPT_NAME, "登录态失效或接口异常", tip);
    return;
  }

  const userName = beforeInfo.UserName || mask(auth.UserID);
  const beforeTasks = extractDailyTasks(beforeInfo);
  console.log(`[KPL] 用户: ${userName}，初始任务数: ${beforeTasks.length}`);
  beforeTasks.forEach((t) => {
    console.log(`[KPL] 初始任务 -> ID=${t.ID} | ${t.Name} | Complete=${t.Complete} | +${t.KaiPanB}积分`);
  });

  // 如果服务端 GetInfo 响应里直接带有 KaiPanCode，优先使用
  if (beforeInfo.KaiPanCode && typeof beforeInfo.KaiPanCode === "string") {
    auth.KaiPanCode = beforeInfo.KaiPanCode;
  }

  const results = [];
  let latestPoints = extractPoints(beforeInfo);
  let gainedToday = 0;

  const taskSignin = findTask(beforeTasks, "1", /签到/);
  const taskUseFun = findTask(beforeTasks, "3", /使用.*功能/);
  const taskShare = findTask(beforeTasks, "4", /分享/);
  const taskLike = findTask(beforeTasks, null, /评论|点赞/);

  // 2. 任务一：登录签到
  if (taskSignin && Number(taskSignin.Complete) === 1) {
    results.push("• 登录签到：已完成");
  } else {
    const r = await doSignin(auth);
    results.push(`• 登录签到：${r.text}`);
    gainedToday += r.coin;
    if (r.totalPoints !== null) latestPoints = r.totalPoints;
    await sleep(600);
  }

  // 3. 任务二：使用 3 个功能
  if (taskUseFun && Number(taskUseFun.Complete) === 1) {
    results.push("• 使用3个功能：已完成");
  } else {
    const r = await doUseFun(auth, taskUseFun);
    results.push(`• 使用3个功能：${r.text}`);
    gainedToday += r.coin;
    if (r.totalPoints !== null) latestPoints = r.totalPoints;
    await sleep(600);
  }

  // 4. 任务三：分享文章/明天炒什么
  if (taskShare && Number(taskShare.Complete) === 1) {
    results.push("• 分享文章：已完成");
  } else {
    const r = await doShareMsg(auth);
    results.push(`• 分享文章：${r.text}`);
    gainedToday += r.coin;
    if (r.totalPoints !== null) latestPoints = r.totalPoints;
    await sleep(600);
  }

  // 5. 任务四：留言评论或点赞
  if (taskLike && Number(taskLike.Complete) === 1) {
    results.push("• 评论点赞：已完成");
  } else {
    const r = await doLikeComment(auth);
    results.push(`• 评论点赞：${r.text}`);
    await sleep(600);
  }

  // 6. 复查最终任务完成度与当前积分
  const afterInfo = await fetchUserInfo(auth);
  const afterTasks = isSuccess(afterInfo) ? extractDailyTasks(afterInfo) : beforeTasks;
  const afterPoints = extractPoints(afterInfo);
  if (afterPoints !== null) {
    latestPoints = afterPoints;
  } else if (isSuccess(afterInfo)) {
    console.log(`[KPL] GetInfo 顶层字段: ${Object.keys(afterInfo).join(", ")}`);
  }

  // 如果存在其他未覆盖的每日任务，也一并在日志和通知中提示
  const knownSet = new Set([taskSignin, taskUseFun, taskShare, taskLike].filter(Boolean).map((t) => String(t.ID)));
  const extraTasks = afterTasks.filter((t) => !knownSet.has(String(t.ID)));
  extraTasks.forEach((t) => {
    const st = Number(t.Complete) === 1 ? "已完成" : "未自动覆盖";
    results.push(`• ${t.Name}：${st}`);
    console.log(`[KPL] 发现额外任务 -> ID=${t.ID} | ${t.Name} | Complete=${t.Complete} | Desn=${t.Desn || ""}`);
  });

  // 核对点赞任务是否确实变更为已完成（接口本身不返回 Coin 字段）
  const afterLike = findTask(afterTasks, null, /评论|点赞/);
  const likeWasDoneBefore = taskLike && Number(taskLike.Complete) === 1;
  if (!likeWasDoneBefore && afterLike && Number(afterLike.Complete) === 1) {
    const likeBonus = Number(afterLike.KaiPanB) || 80;
    gainedToday += likeBonus;
  }

  const doneCount = afterTasks.filter((t) => Number(t.Complete) === 1).length;
  const totalCount = afterTasks.length;

  let subtitle = `进度 ${doneCount}/${totalCount}`;
  if (gainedToday > 0) subtitle += ` | 本次 +${gainedToday} 积分`;
  if (latestPoints !== null) subtitle += ` | 当前总积分 ${latestPoints}`;

  const body = results.join("\n");
  console.log(`[KPL] 完成汇总 (${userName}) -> ${subtitle}\n${body}`);
  $notify(`${SCRIPT_NAME} (${userName})`, subtitle, body);
}

// ============================================================
// 三、各业务接口封装
// ============================================================
async function fetchUserInfo(auth) {
  return await postAppApi(auth, {
    c: "UserInfo",
    a: "GetInfo",
    MessageID: "0",
  });
}

async function doSignin(auth) {
  const res = await postAppApi(auth, {
    c: "Task",
    a: "Signin",
  });
  console.log(`[KPL] Signin 响应: ${JSON.stringify(res)}`);
  if (!isSuccess(res)) {
    return {
      ok: false,
      coin: 0,
      totalPoints: null,
      text: `失败 (${res.errmsg || res.errcode || "未知错误"})`,
    };
  }
  const coin = Number(res.Coin) || 0;
  const total = toValidNumber(res.KaiPanB);
  const days = res.Complete_Num ? `，连签第 ${res.Complete_Num} 天` : "";
  if (coin > 0) {
    return { ok: true, coin, totalPoints: total, text: `成功 +${coin} 积分${days}` };
  }
  if (Number(res.Complete) === 1) {
    return { ok: true, coin: 0, totalPoints: total, text: `今日已签${days}` };
  }
  return { ok: false, coin: 0, totalPoints: total, text: `未完成 (${JSON.stringify(res)})` };
}

async function doUseFun(auth, taskItem) {
  let targetNum = 3;
  let alreadyDone = 0;
  if (taskItem) {
    targetNum = Number(taskItem.Num) || 3;
    const m = String(taskItem.Name || "").match(/\((\d+)\s*\/\s*(\d+)\)/);
    if (m) {
      alreadyDone = Number(m[1]) || 0;
      targetNum = Number(m[2]) || targetNum;
    }
  }

  const maxAttempts = Math.max(1, targetNum - alreadyDone);
  let totalCoin = 0;
  let latestTotal = null;
  let lastNum = alreadyDone;
  let completed = false;

  for (let i = 0; i < maxAttempts; i++) {
    const res = await postAppApi(auth, {
      c: "Task",
      a: "UseFun",
    });
    console.log(`[KPL] UseFun 第 ${i + 1}/${maxAttempts} 次响应: ${JSON.stringify(res)}`);
    if (!isSuccess(res)) {
      return {
        ok: false,
        coin: totalCoin,
        totalPoints: latestTotal,
        text: `第 ${i + 1} 次失败 (${res.errmsg || res.errcode || "未知错误"})`,
      };
    }
    const coin = Number(res.Coin) || 0;
    totalCoin += coin;
    if (toValidNumber(res.KaiPanB) > 0) {
      latestTotal = toValidNumber(res.KaiPanB);
    }
    if (res.Num !== undefined) lastNum = Number(res.Num);
    if (Number(res.Complete) === 1 || lastNum >= targetNum) {
      completed = true;
      break;
    }
    if (i < maxAttempts - 1) {
      await sleep(900);
    }
  }

  if (completed) {
    const coinTip = totalCoin > 0 ? ` +${totalCoin} 积分` : "";
    return { ok: true, coin: totalCoin, totalPoints: latestTotal, text: `成功 (${lastNum}/${targetNum})${coinTip}` };
  }
  return { ok: false, coin: totalCoin, totalPoints: latestTotal, text: `进度 (${lastNum}/${targetNum})` };
}

async function doShareMsg(auth) {
  const code = auth.KaiPanCode || DEFAULT_KAIPAN_CODE;
  const res = await postAppApi(auth, {
    c: "Task",
    a: "ShareMsg",
    KaiPanCode: code,
  });
  console.log(`[KPL] ShareMsg 响应: ${JSON.stringify(res)}`);
  if (!isSuccess(res)) {
    return {
      ok: false,
      coin: 0,
      totalPoints: null,
      text: `失败 (${res.errmsg || res.errcode || "未知错误"}，可在 App 手动分享一次刷新分享码)`,
    };
  }
  const coin = Number(res.Coin) || 0;
  const total = toValidNumber(res.KaiPanB);
  if (coin > 0) {
    return { ok: true, coin, totalPoints: total, text: `成功 +${coin} 积分` };
  }
  if (Number(res.Complete) === 1) {
    return { ok: true, coin: 0, totalPoints: total, text: "今日已完成" };
  }
  return { ok: false, coin: 0, totalPoints: total, text: `未完成 (${JSON.stringify(res)})` };
}

async function doLikeComment(auth) {
  // 方案 A：拉取最新龙虎榜股票列表，找第一条未点赞评论
  const lhb = await postAppApi(auth, {
    c: "LongHuBang",
    a: "GetStockList",
    Index: "0",
    st: "10",
  });

  const day = lhb && lhb.Time ? String(lhb.Time) : "";
  const stocks = lhb && Array.isArray(lhb.list) ? lhb.list : [];
  console.log(`[KPL] 龙虎榜最新日期: ${day || "未知"}，候选股票数: ${stocks.length}`);

  let target = null;
  for (let i = 0; i < Math.min(stocks.length, 6); i++) {
    const stockId = String(stocks[i].ID || "");
    if (!stockId) continue;
    const cRes = await postWebApi(auth, {
      c: "Comments",
      a: "Get",
      Index: "0",
      st: "15",
      StockID: stockId,
      Day: day,
      Type: "1",
      Tsort: "0",
    });
    const list = cRes && Array.isArray(cRes.List) ? cRes.List : [];
    const unliked = list.find((item) => item && item.ID && Number(item.IsGood) === 0);
    if (unliked) {
      target = {
        mid: String(unliked.ID),
        stockId,
        day,
        stockName: stocks[i].Name || stockId,
      };
      break;
    }
    await sleep(300);
  }

  // 方案 B（兜底）：若龙虎榜评论均不可用，尝试题材库评论
  if (!target) {
    const fallbackRes = await postAppApi(auth, {
      c: "Comments",
      a: "Get",
      Index: "0",
      st: "15",
      StockID: "172",
      Day: "",
      Type: "4",
      Tsort: "9",
    });
    const list = fallbackRes && Array.isArray(fallbackRes.List) ? fallbackRes.List : [];
    const unliked = list.find((item) => item && item.ID && Number(item.IsGood) === 0);
    if (unliked) {
      target = {
        mid: String(unliked.ID),
        stockId: "172",
        day: "",
        stockName: "题材库",
      };
    }
  }

  if (!target) {
    return { ok: false, text: "未找到可点赞的评论" };
  }

  const likeRes = await postWebApi(auth, {
    c: "Comments",
    a: "IsGood",
    Good: "1",
    MID: target.mid,
    StockID: target.stockId,
    Day: target.day,
  });
  console.log(`[KPL] Comments.IsGood (${target.stockName}, MID=${target.mid}) 响应: ${JSON.stringify(likeRes)}`);

  if (isSuccess(likeRes)) {
    return { ok: true, text: `成功（已赞 ${target.stockName} 评论，赞数 ${likeRes.GoodNum || "-"}）` };
  }
  return { ok: false, text: `点赞失败 (${likeRes.errmsg || likeRes.errcode || "未知错误"})` };
}

// ============================================================
// 四、HTTP 与工具函数
// ============================================================
async function postAppApi(auth, extraParams) {
  const payload = Object.assign(
    {
      DeviceID: auth.DeviceID || "",
      PhoneOSNew: auth.PhoneOSNew || "2",
      Token: auth.Token,
      UserID: auth.UserID,
      VerSion: auth.VerSion || "6.5.30.0",
      apiv: auth.apiv || "w50",
    },
    extraParams
  );

  const req = {
    url: API_LHB,
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
      "User-Agent": auth.AppUA || DEFAULT_APP_UA,
    },
    body: buildForm(payload),
  };

  return await sendJsonRequest(req);
}

async function postWebApi(auth, extraParams) {
  const qs = buildForm({
    apiv: auth.apiv || "w50",
    PhoneOSNew: auth.PhoneOSNew || "2",
    VerSion: auth.VerSion || "6.5.30.0",
  });
  const payload = Object.assign({}, extraParams, {
    UserID: auth.UserID,
    Token: auth.Token,
    DeviceID: auth.DeviceID || "",
  });

  const req = {
    url: `${API_LHB}?${qs}`,
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      Origin: "https://apppage.kaipanla.com",
      Referer: "https://apppage.kaipanla.com/",
      "User-Agent": auth.WebUA || DEFAULT_WEB_UA,
    },
    body: buildForm(payload),
  };

  return await sendJsonRequest(req);
}

async function sendJsonRequest(req) {
  try {
    const resp = await $task.fetch(req);
    const body = resp && resp.body ? String(resp.body) : "";
    try {
      return JSON.parse(body);
    } catch (_) {
      return { errcode: "-1", errmsg: `非JSON响应(HTTP ${resp.statusCode}): ${body.slice(0, 120)}` };
    }
  } catch (err) {
    const reason = err && (err.error || err.message) ? err.error || err.message : String(err);
    return { errcode: "-1", errmsg: `网络错误: ${reason}` };
  }
}

function isSuccess(res) {
  return res && String(res.errcode) === "0";
}

function extractDailyTasks(info) {
  if (!info || !info.Task) return [];
  const group1 = info.Task["1"] || info.Task[1];
  if (group1 && Array.isArray(group1.List)) {
    return group1.List;
  }
  return [];
}

function findTask(tasks, id, nameRegex) {
  if (!Array.isArray(tasks)) return null;
  if (id !== null && id !== undefined) {
    const byId = tasks.find((t) => t && String(t.ID) === String(id));
    if (byId) return byId;
  }
  if (nameRegex) {
    const byName = tasks.find((t) => t && nameRegex.test(String(t.Name || "")));
    if (byName) return byName;
  }
  return null;
}

function extractPoints(info) {
  if (!info || typeof info !== "object") return null;
  const keys = ["KaiPanB", "LongHuB", "Coin", "Integral", "Point", "Score"];
  for (let i = 0; i < keys.length; i++) {
    const v = toValidNumber(info[keys[i]]);
    if (v !== null) return v;
  }
  return null;
}

function toValidNumber(val) {
  if (val === undefined || val === null || val === "") return null;
  const n = Number(val);
  return isNaN(n) ? null : n;
}

function buildForm(obj) {
  return Object.keys(obj)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(obj[k] === undefined || obj[k] === null ? "" : String(obj[k]))}`)
    .join("&");
}

function parseQuery(url) {
  const idx = url.indexOf("?");
  if (idx === -1) return {};
  return parseForm(url.slice(idx + 1));
}

function parseForm(str) {
  const out = {};
  if (!str || typeof str !== "string") return out;
  str.split("&").forEach((pair) => {
    const eq = pair.indexOf("=");
    if (eq === -1) return;
    const rawK = pair.slice(0, eq);
    const rawV = pair.slice(eq + 1);
    try {
      out[decodeURIComponent(rawK)] = decodeURIComponent(rawV.replace(/\+/g, " "));
    } catch (_) {
      out[rawK] = rawV;
    }
  });
  return out;
}

function loadAuth() {
  const raw = $prefs.valueForKey(STORE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

function saveAuth(obj) {
  $prefs.setValueForKey(JSON.stringify(obj), STORE_KEY);
}

function mask(val) {
  const s = String(val || "");
  if (s.length <= 4) return "***";
  return `${s.slice(0, 2)}***${s.slice(-2)}`;
}

function formatNow() {
  const d = new Date();
  const p = (n) => (n < 10 ? "0" + n : String(n));
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
