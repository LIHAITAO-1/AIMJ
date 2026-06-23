"use client";

import { useState } from "react";
import { requestPasswordReset } from "@/lib/auth";

export default function ForgotPasswordPanel({
  onBack,
}: {
  onBack: () => void;
}) {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setMessage("");
    setLoading(true);
    try {
      const nextMessage = await requestPasswordReset(email);
      setMessage(nextMessage);
    } catch (err) {
      setError(err instanceof Error ? err.message : "发送失败，请稍后再试。");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="glass-card w-full max-w-md space-y-5">
      <div className="space-y-1">
        <p className="section-kicker">Reset password</p>
        <h2 className="text-2xl font-semibold text-white">找回密码</h2>
      </div>
      <p className="text-sm text-stage-soft">
        输入注册邮箱，我们会把真实的重置链接发送到你的邮箱。链接 30 分钟内有效。
      </p>
      {message && <p className="text-sm text-emerald-300">{message}</p>}
      {error && <p className="text-sm text-rose-300">{error}</p>}
      <div>
        <label className="field-label">注册邮箱</label>
        <input
          type="email"
          className="input"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          required
        />
      </div>
      <div className="flex gap-3">
        <button type="submit" className="btn-primary flex-1" disabled={loading}>
          {loading ? "发送中..." : "发送重置邮件"}
        </button>
        <button type="button" className="btn-secondary" onClick={onBack}>
          返回登录
        </button>
      </div>
    </form>
  );
}
