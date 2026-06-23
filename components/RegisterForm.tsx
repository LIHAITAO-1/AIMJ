"use client";

import { useState } from "react";
import { register } from "@/lib/auth";
import { APP_NAME } from "@/lib/brand";
import CaptchaField from "@/components/CaptchaField";

export default function RegisterForm({
  onSuccess,
  disabledReason,
}: {
  onSuccess: () => void;
  disabledReason?: string;
}) {
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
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

    if (username.trim().length < 3) {
      setError("用户名至少需要 3 个字符。");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("请输入有效的邮箱地址。");
      return;
    }
    if (password !== confirm) {
      setError("两次输入的密码不一致。");
      return;
    }
    if (password.length < 8) {
      setError("密码至少需要 8 位。");
      return;
    }

    setLoading(true);
    try {
      await register(username, email, password, { captchaToken, captchaAnswer });
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "注册失败，请稍后再试。");
      setCaptchaVersion((value) => value + 1);
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="glass-card w-full max-w-md space-y-5">
      <div className="space-y-1">
        <p className="section-kicker">Create account</p>
        <h2 className="text-2xl font-semibold text-white">注册 {APP_NAME}</h2>
      </div>
      {disabledReason && <p className="text-sm text-amber-200">{disabledReason}</p>}
      {error && <p className="text-sm text-rose-300">{error}</p>}
      <div className="space-y-4">
        <div>
          <label className="field-label">用户名</label>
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
          <label className="field-label">邮箱</label>
          <input
            type="email"
            className="input"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            disabled={disabled}
            required
          />
        </div>
        <div>
          <label className="field-label">密码</label>
          <input
            type="password"
            className="input"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            disabled={disabled}
            required
          />
        </div>
        <div>
          <label className="field-label">确认密码</label>
          <input
            type="password"
            className="input"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            autoComplete="new-password"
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
        {loading ? "注册中..." : "注册"}
      </button>
    </form>
  );
}
