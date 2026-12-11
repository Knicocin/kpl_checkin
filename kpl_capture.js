/**
 * 开盘啦（longhuvip / kaipanla）每日积分任务 - Quantumult X 临时抓包辅助脚本
 *
 * 用途：
 *   在 QX 中临时挂载，捕获开盘啦 App 在「每日积分任务」页面及完成/领取任务时的
 *   HTTP 请求（URL、Method、Headers、Body）与响应（Status、Body），并自动对敏感凭据脱敏。
 *   抓完日志后即可禁用或删除本脚本。
 *
 * 推荐方式（QX 远程重写引用，一键开关）：
 *   https://raw.githubusercontent.com/Knicocin/kpl_checkin/main/kpl_capture.conf
 */

(function () {
  // ===== 可调开关 =====
  // 设为 true 时不再过滤高频行情接口（如果默认模式下漏抓了某个请求，可临时改为 true）
  var CAPTURE_ALL = false;
  // 单条响应体最大输出字符数，避免超大 JSON 顶掉 QX 日志缓冲
  var MAX_RESP_LEN = 1800;
  // 单条请求体最大输出字符数
  var MAX_REQ_LEN = 1500;

  // 需要跳过的静态资源后缀
  var STATIC_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|ico|svg|css|js|map|woff2?|ttf|otf|eot|mp4|mp3|m4a|m3u8|ts|flv|zip|pdf)(\?|$)/i;

  // 高频纯行情轮询关键词（仅当未命中任务关键词时跳过，避免日志被行情包刷屏）
  var MARKET_NOISE_RE = /(?:[?&]|^)(?:a|action)=(?:RealRankingInfo|GetStockTrend|GetKLine|MarketIndex|GetStockInfo|GetPlateInfo|ZhiShuStockList|GetDayInfo|GetTimeInfo|StockDetail|GetQuote|HisInfo|GetHotStock|GetZhiShu|GetMarket|GetLimitUp|GetPanKou|RealTime|Tick|Minutes|KLine)/i;

  // 积分/签到/任务/互动强相关关键词（命中会在日志中打 ★ 标记，且永不被行情过滤）
  var TASK_HIT_RE = /(sign|check[_-]?in|task|point|score|jifen|integral|reward|prize|receive|claim|draw|welfare|mission|daily|gold|coin|credit|bonus|share|like|praise|zan|read|view|watch|comment|follow|签到|积分|任务|领取|奖励|金币|经验|福利|每日)/i;

  // 需要自动脱敏的字段名（不区分大小写，覆盖常见与带前缀的凭据字段）
  var SENSITIVE_KEY_RE = /^(token|access[_-]?token|refresh[_-]?token|authorization|cookie|set-cookie|userid|user_id|uid|phone|mobile|tel|password|passwd|pwd|deviceid|device_id|imei|idfa|oaid|openid|unionid|session|sessionid|sid|secret|auth)$/i;
  var SENSITIVE_PARTIAL_RE = /(token|cookie|secret|passwd|password|session|authorization)/i;
  var NON_SENSITIVE_SUFFIX_RE = /(type|status|state|count|num|flag|enable|expire|time|ttl)$/i;

  // 需要保留的请求头（其他噪声头如 Accept-Encoding / Connection 等省略）
  var KEEP_HEADER_RE = /^(user-agent|content-type|authorization|cookie|token|referer|origin|host|x-.*|app.*|client.*|device.*|sign.*|timestamp|nonce)$/i;

  function isSensitiveKey(key) {
    if (!key) return false;
    var k = String(key).trim();
    if (SENSITIVE_KEY_RE.test(k)) return true;
    if (SENSITIVE_PARTIAL_RE.test(k) && !NON_SENSITIVE_SUFFIX_RE.test(k)) return true;
    return false;
  }

  function pad2(n) {
    return n < 10 ? "0" + n : String(n);
  }

  function pad3(n) {
    if (n < 10) return "00" + n;
    if (n < 100) return "0" + n;
    return String(n);
  }

  function nowTime() {
    var d = new Date();
    return pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds()) + "." + pad3(d.getMilliseconds());
  }

  function maskValue(val) {
    if (val === null || val === undefined) return val;
    var s = String(val);
    if (s.length === 0) return "";
    // 匿名占位值直接保留，方便识别未登录态
    if (s === "0" || s === "null" || s === "undefined") return s;
    if (s.length <= 4) return "***(" + s.length + ")";
    if (s.length <= 8) return s.slice(0, 1) + "***" + s.slice(-1) + "(" + s.length + ")";
    return s.slice(0, 3) + "***" + s.slice(-3) + "(" + s.length + ")";
  }

  function maskCookieString(cookieStr) {
    return String(cookieStr)
      .split(";")
      .map(function (part) {
        var idx = part.indexOf("=");
        if (idx === -1) return part.trim();
        var k = part.slice(0, idx).trim();
        var v = part.slice(idx + 1).trim();
        return k + "=" + maskValue(v);
      })
      .join("; ");
  }

  function sanitizeHeaders(headers) {
    var out = {};
    if (!headers || typeof headers !== "object") return out;
    var keys = Object.keys(headers);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (!KEEP_HEADER_RE.test(k)) continue;
      var v = headers[k];
      if (/^cookie$/i.test(k)) {
        out[k] = maskCookieString(v);
      } else if (isSensitiveKey(k)) {
        out[k] = maskValue(v);
      } else {
        out[k] = v;
      }
    }
    return out;
  }

  function sanitizeUrl(rawUrl) {
    if (!rawUrl) return "";
    var qIdx = rawUrl.indexOf("?");
    if (qIdx === -1) return rawUrl;
    var base = rawUrl.slice(0, qIdx);
    var query = rawUrl.slice(qIdx + 1);
    var maskedQuery = query
      .split("&")
      .map(function (pair) {
        var eqIdx = pair.indexOf("=");
        if (eqIdx === -1) return pair;
        var k = pair.slice(0, eqIdx);
        var v = pair.slice(eqIdx + 1);
        var decodedK = k;
        try {
          decodedK = decodeURIComponent(k);
        } catch (_) {}
        if (isSensitiveKey(decodedK)) {
          var decodedV = v;
          try {
            decodedV = decodeURIComponent(v);
          } catch (_) {}
          return k + "=" + maskValue(decodedV);
        }
        return pair;
      })
      .join("&");
    return base + "?" + maskedQuery;
  }

  function sanitizeObject(obj, depth) {
    if (depth > 6) return "[MaxDepth]";
    if (obj === null || obj === undefined) return obj;
    if (Array.isArray(obj)) {
      return obj.map(function (item) {
        return sanitizeObject(item, depth + 1);
      });
    }
    if (typeof obj === "object") {
      var res = {};
      var keys = Object.keys(obj);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        var v = obj[k];
        if (isSensitiveKey(k) && (typeof v === "string" || typeof v === "number")) {
          res[k] = maskValue(v);
        } else {
          res[k] = sanitizeObject(v, depth + 1);
        }
      }
      return res;
    }
    return obj;
  }

  function sanitizeBody(rawBody, maxLen) {
    if (rawBody === null || rawBody === undefined || rawBody === "") return "";
    var str = typeof rawBody === "string" ? rawBody : String(rawBody);
    var trimmed = str.trim();

    // 1. 尝试按 JSON 解析（同时可将 \uXXXX 解码为可读中文）
    if ((trimmed[0] === "{" && trimmed[trimmed.length - 1] === "}") || (trimmed[0] === "[" && trimmed[trimmed.length - 1] === "]")) {
      try {
        var parsed = JSON.parse(trimmed);
        var sanitized = JSON.stringify(sanitizeObject(parsed, 0));
        return truncate(sanitized, maxLen);
      } catch (_) {}
    }

    // 2. 尝试按 x-www-form-urlencoded 解析
    if (trimmed.indexOf("=") !== -1 && trimmed.indexOf("\n") === -1) {
      var maskedForm = trimmed
        .split("&")
        .map(function (pair) {
          var eqIdx = pair.indexOf("=");
          if (eqIdx === -1) return pair;
          var k = pair.slice(0, eqIdx);
          var v = pair.slice(eqIdx + 1);
          var decodedK = k;
          try {
            decodedK = decodeURIComponent(k);
          } catch (_) {}
          if (isSensitiveKey(decodedK)) {
            var decodedV = v;
            try {
              decodedV = decodeURIComponent(v);
            } catch (_) {}
            return k + "=" + maskValue(decodedV);
          }
          return pair;
        })
        .join("&");
      return truncate(maskedForm, maxLen);
    }

    return truncate(str, maxLen);
  }

  function truncate(s, maxLen) {
    if (!s) return "";
    if (s.length <= maxLen) return s;
    return s.slice(0, maxLen) + "...(truncated, total=" + s.length + ")";
  }

  function extractActionTag(url, body) {
    var combined = (url || "") + "&" + (typeof body === "string" ? body : "");
    var cMatch = combined.match(/(?:[?&]|^)c=([^&\s]+)/i);
    var aMatch = combined.match(/(?:[?&]|^)a=([^&\s]+)/i);
    var parts = [];
    if (cMatch) parts.push("c=" + cMatch[1]);
    if (aMatch) parts.push("a=" + aMatch[1]);
    return parts.length ? " [" + parts.join(", ") + "]" : "";
  }

  function shouldSkip(url, body, respBody) {
    if (!url) return true;
    if (STATIC_EXT_RE.test(url)) return true;
    if (CAPTURE_ALL) return false;

    var sample = (url || "") + "\n" + (body || "") + "\n" + (respBody ? String(respBody).slice(0, 600) : "");
    if (TASK_HIT_RE.test(sample)) return false;

    var reqCombined = (url || "") + "&" + (body || "");
    if (MARKET_NOISE_RE.test(reqCombined)) return true;

    return false;
  }

  try {
    var isResponse = typeof $response !== "undefined";
    var req = typeof $request !== "undefined" ? $request : {};
    var url = req.url || "";
    var method = req.method || "GET";
    var reqBody = req.body || "";
    var respBody = isResponse && $response.body ? $response.body : "";

    if (!shouldSkip(url, reqBody, respBody)) {
      var isHit = TASK_HIT_RE.test(url + "\n" + reqBody + "\n" + String(respBody).slice(0, 600));
      var prefix = isHit ? "★[KPL-TASK]" : "[KPL-CAP]";
      var actionTag = extractActionTag(url, reqBody);

      if (!isResponse) {
        var reqLog = [
          prefix + " REQ " + nowTime() + actionTag,
          method + " " + sanitizeUrl(url),
          "Headers: " + JSON.stringify(sanitizeHeaders(req.headers)),
        ];
        if (reqBody) {
          reqLog.push("Body: " + sanitizeBody(reqBody, MAX_REQ_LEN));
        }
        console.log(reqLog.join("\n"));
      } else {
        var status = $response.statusCode || $response.status || "";
        var resLog = [
          prefix + " RES " + nowTime() + actionTag + " (HTTP " + status + ")",
          method + " " + sanitizeUrl(url),
          "RespBody: " + sanitizeBody(respBody, MAX_RESP_LEN),
        ];
        console.log(resLog.join("\n"));
      }
    }
  } catch (err) {
    console.log("[KPL-CAP] Error: " + (err && err.stack ? err.stack : String(err)));
  } finally {
    $done({});
  }
})();
