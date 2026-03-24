/**
 * 仅做错误文案展示，供客户端组件 import；勿依赖 jimeng/volc-sign（避免打入 Node crypto）。
 */

function isVolcContentBlockMessage(message: string): boolean {
  const m = (message || "").trim();
  if (!m) return false;
  const lower = m.toLowerCase();
  return (
    /50521|antidirt|内容风险|文本风险|安全审核|敏感词|涉政|涉黄/.test(m) ||
    /text\s*risk/.test(lower) ||
    /\bnot\s*pass\b/.test(lower)
  );
}

function formatVolcContentBlockHint(original: string): string {
  return [
    "未通过即梦「文本/内容风控」（常见提示：Text Risk Not Pass、Antidirt、50521），与分辨率、画幅无关。",
    "请改写或删减：剧情描述、镜头台词、动作/音效说明、全局风格词等；避免暴力、灵异惊悚、敏感隐喻等表述后重试。",
    original ? `接口原文：${original}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function formatVolcVideoUserMessage(code: number, message: string): string {
  const msg = (message || "").trim();
  if (code === 50430) {
    return [
      "即梦/火山视频接口已达到并发上限（错误码 50430）。",
      "请等待约 1～2 分钟后再点「生成视频」，并尽量避免同时批量生成多个镜头。",
      msg ? `接口说明：${msg}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }
  if (code === 50521 || isVolcContentBlockMessage(msg)) {
    return formatVolcContentBlockHint(msg);
  }
  return msg || `即梦返回错误码 ${code}`;
}

function formatInsufficientBalanceHint(original: string): string {
  return [
    "当前视频接口账号「余额不足」（英文常写作 insufficient balance；MiniMax 文档中多为状态码 1008）。",
    "请到对应平台充值后再试：MiniMax 见开放平台账户/充值；若使用即梦则到火山引擎计费与余额。",
    original.trim() ? `接口原文：${original.trim()}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** 将弹窗/接口里的原始错误（含整段 JSON）转成可读中文（即梦 + MiniMax 常见文案） */
export function formatJimengVideoErrorForUser(raw: string): string {
  const t = String(raw ?? "").trim();
  if (!t) return "未知错误";
  const lower = t.toLowerCase();
  if (/insufficient\s*balance|余额不足/.test(t) || lower.includes("insufficient balance")) {
    return formatInsufficientBalanceHint(t);
  }
  try {
    const j = JSON.parse(t) as {
      code?: number;
      status?: number;
      message?: string;
      base_resp?: { status_code?: number | string; status_msg?: string };
    };
    const br = j.base_resp;
    if (br && typeof br === "object") {
      const sc = br.status_code;
      const codeNum =
        typeof sc === "number" ? sc : typeof sc === "string" ? Number.parseInt(sc, 10) : Number.NaN;
      const sm = String(br.status_msg ?? "");
      if (codeNum === 1008 || /insufficient|余额|balance/i.test(sm)) {
        return formatInsufficientBalanceHint(sm || t);
      }
      if (codeNum === 1002 || /rate|限流|throttle/i.test(sm)) {
        return [
          "MiniMax 返回限流（常见状态码 1002），请稍后再试或减少并发请求。",
          sm ? `接口说明：${sm}` : "",
        ]
          .filter(Boolean)
          .join("\n");
      }
    }
    const codeRaw = j.code ?? j.status;
    const codeNum = typeof codeRaw === "number" ? codeRaw : null;
    if (codeNum !== null && codeNum !== 10000) {
      return formatVolcVideoUserMessage(codeNum, String(j.message ?? ""));
    }
  } catch {
    if (/50521|antidirt|text\s*risk|not\s*pass/i.test(t)) {
      return formatVolcContentBlockHint(t);
    }
  }
  if (/50521|antidirt|text\s*risk|not\s*pass/i.test(t)) {
    return formatVolcContentBlockHint(t);
  }
  return t;
}
