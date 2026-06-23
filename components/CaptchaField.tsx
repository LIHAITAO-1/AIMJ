"use client";

import { useEffect, useState } from "react";

type CaptchaFieldProps = {
  token: string;
  answer: string;
  disabled?: boolean;
  onTokenChange: (token: string) => void;
  onAnswerChange: (answer: string) => void;
};

export default function CaptchaField({
  token,
  answer,
  disabled = false,
  onTokenChange,
  onAnswerChange,
}: CaptchaFieldProps) {
  const [image, setImage] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    async function refreshCaptcha() {
      setLoading(true);
      try {
        const response = await fetch("/api/auth/captcha", { cache: "no-store" });
        const data = await response.json().catch(() => ({}));
        setImage(data.image || "");
        onTokenChange(data.token || "");
        onAnswerChange("");
      } finally {
        setLoading(false);
      }
    }

    if (disabled) {
      setImage("");
      onTokenChange("");
      onAnswerChange("");
      return;
    }

    refreshCaptcha();
  }, [disabled, onAnswerChange, onTokenChange]);

  async function refresh() {
    if (disabled) return;
    setLoading(true);
    try {
      const response = await fetch("/api/auth/captcha", { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      setImage(data.image || "");
      onTokenChange(data.token || "");
      onAnswerChange("");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-2">
      <label className="field-label">验证码</label>
      <div className="flex gap-2">
        <input
          type="text"
          className="input"
          value={answer}
          onChange={(e) => onAnswerChange(e.target.value)}
          placeholder="输入计算结果"
          disabled={disabled}
          required={!disabled}
        />
        <button
          type="button"
          className="flex h-11 w-32 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/10 bg-white/5"
          onClick={refresh}
          disabled={disabled || loading}
          title="刷新验证码"
        >
          {image && token ? (
            <img src={image} alt="验证码" className="h-full w-full object-cover" />
          ) : (
            <span className="text-xs text-stage-soft">{disabled ? "未启用" : "刷新"}</span>
          )}
        </button>
      </div>
    </div>
  );
}
