"use client";

import { useState } from "react";
import { register } from "@/lib/auth";
import CaptchaField from "@/components/CaptchaField";

export default function RegisterForm({
  onSuccess,
  disabledReason,
}: {
  onSuccess: () => void;
  disabledReason?: string;
}) {
  const [username, setUsername] = useState("");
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
      setError("用户名至少 3 个字符");
      return;
    }
    if (password !== confirm) {
      setError("两次密码不一致");
      return;
    }
    if (password.length < 8) {
      setError("密码至少 8 位");
      return;
    }
    setLoading(true);
    try {
      await register(username, password, { captchaToken, captchaAnswer });
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "注册失败");
      setCaptchaVersion((value) => value + 1);
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="card w-full max-w-sm space-y-4">
      <h2 className="text-xl font-semibold text-stage-accent">注册新账号</h2>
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
          autoComplete="new-password"
          disabled={disabled}
          required
        />
      </div>
      <div>
        <label className="mb-1 block text-sm text-stage-muted">确认密码</label>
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
      <button type="submit" className="btn-primary w-full" disabled={disabled || loading}>
        {loading ? "注册中..." : "注册"}
      </button>
    </form>
  );
}
