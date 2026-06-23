"use client";

import { useState } from "react";
import { login } from "@/lib/auth";
import { APP_NAME } from "@/lib/brand";
import CaptchaField from "@/components/CaptchaField";

export default function LoginForm({
  onSuccess,
  onForgotPassword,
  disabledReason,
}: {
  onSuccess: () => void;
  onForgotPassword: () => void;
  disabledReason?: string;
}) {
  const [loginValue, setLoginValue] = useState("");
  const [password, setPassword] = useState("");
  const [captchaToken, setCaptchaToken] = useState("");
  const [captchaAnswer, setCaptchaAnswer] = useState("");
  const [captchaVersion, setCaptchaVersion] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const disabled = Boolean(disabledReason);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (disabled) return;
    setError("");
    setLoading(true);
    try {
      const user = await login(loginValue, password, { captchaToken, captchaAnswer });
      if (user) {
        onSuccess();
      } else {
        setError("用户名、邮箱或密码不正确，或者账号已被停用。");
        setCaptchaVersion((value) => value + 1);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "登录失败，请稍后再试。");
      setCaptchaVersion((value) => value + 1);
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="glass-card w-full max-w-md space-y-5">
      <div className="space-y-1">
        <p className="section-kicker">Sign in</p>
        <h2 className="text-2xl font-semibold text-white">登录 {APP_NAME}</h2>
      </div>
      {disabledReason && <p className="text-sm text-amber-200">{disabledReason}</p>}
      {error && <p className="text-sm text-rose-300">{error}</p>}
      <div className="space-y-4">
        <div>
          <label className="field-label">用户名或邮箱</label>
          <input
            type="text"
            className="input"
            value={loginValue}
            onChange={(e) => setLoginValue(e.target.value)}
            autoComplete="username"
            disabled={disabled}
            required
          />
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between">
            <label className="field-label">密码</label>
            <button type="button" className="text-xs text-stage-cyan hover:text-white" onClick={onForgotPassword}>
              忘记密码
            </button>
          </div>
          <input
            type="password"
            className="input"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            disabled={disabled}
            required
          />
        </div>
        <CaptchaField
          key={captchaVersion}
          token={captchaToken}
          answer={captchaAnswer}
          disabled={disabled}
          onTokenChange={setCaptchaToken}
          onAnswerChange={setCaptchaAnswer}
        />
      </div>
      <button type="submit" className="btn-primary w-full" disabled={disabled || loading}>
        {loading ? "登录中..." : "登录"}
      </button>
    </form>
  );
}
