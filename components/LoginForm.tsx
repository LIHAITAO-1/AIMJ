"use client";

import { useState } from "react";
import { login } from "@/lib/auth";
import CaptchaField from "@/components/CaptchaField";

export default function LoginForm({
  onSuccess,
  disabledReason,
}: {
  onSuccess: () => void;
  disabledReason?: string;
}) {
  const [username, setUsername] = useState("");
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
      const user = await login(username, password, { captchaToken, captchaAnswer });
      if (user) onSuccess();
      else {
        setError("用户名、密码错误，或账号已停用");
        setCaptchaVersion((value) => value + 1);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "登录失败");
      setCaptchaVersion((value) => value + 1);
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="card w-full max-w-sm space-y-4">
      <h2 className="text-xl font-semibold text-stage-accent">登录</h2>
      {disabledReason && <p className="text-sm text-amber-300">{disabledReason}</p>}
      {error && <p className="text-sm text-red-400">{error}</p>}
      <div>
        <label className="mb-1 block text-sm text-stage-muted">用户名</label>
        <input
          type="text"
          className="input"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          autoComplete="username"
          disabled={disabled}
          required
        />
      </div>
      <div>
        <label className="mb-1 block text-sm text-stage-muted">密码</label>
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
      <button type="submit" className="btn-primary w-full" disabled={disabled || loading}>
        {loading ? "登录中..." : "登录"}
      </button>
    </form>
  );
}
