"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { resetPassword, validateResetToken } from "@/lib/auth";
import { APP_NAME } from "@/lib/brand";

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="bg-stage flex min-h-screen items-center justify-center px-6 py-12">
          <div className="glass-card w-full max-w-md">
            <p className="text-sm text-stage-soft">正在校验重置链接...</p>
          </div>
        </div>
      }
    >
      <ResetPasswordContent />
    </Suspense>
  );
}

function ResetPasswordContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") || "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [validating, setValidating] = useState(true);
  const [valid, setValid] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!token) {
      setValid(false);
      setValidating(false);
      return;
    }

    validateResetToken(token)
      .then((result) => setValid(result))
      .finally(() => setValidating(false));
  }, [token]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setMessage("");

    if (password.length < 8) {
      setError("新密码至少需要 8 位。");
      return;
    }
    if (password !== confirm) {
      setError("两次输入的密码不一致。");
      return;
    }

    setSubmitting(true);
    try {
      const nextMessage = await resetPassword(token, password);
      setMessage(nextMessage);
    } catch (err) {
      setError(err instanceof Error ? err.message : "重置失败，请稍后再试。");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="bg-stage flex min-h-screen items-center justify-center px-6 py-12">
      <div className="page-glow page-glow-left" />
      <div className="page-glow page-glow-right" />
      <div className="glass-card relative z-10 w-full max-w-md space-y-5">
        <div className="space-y-1">
          <p className="section-kicker">Reset password</p>
          <h1 className="text-2xl font-semibold text-white">{APP_NAME}</h1>
        </div>

        {validating ? (
          <p className="text-sm text-stage-soft">正在校验重置链接...</p>
        ) : !valid ? (
          <>
            <p className="text-sm text-rose-300">这个重置链接无效、已过期，或者已经使用过了。</p>
            <Link href="/" className="btn-secondary w-full">
              返回首页
            </Link>
          </>
        ) : message ? (
          <>
            <p className="text-sm text-emerald-300">{message}</p>
            <Link href="/" className="btn-primary w-full">
              去登录
            </Link>
          </>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && <p className="text-sm text-rose-300">{error}</p>}
            <div>
              <label className="field-label">新密码</label>
              <input
                type="password"
                className="input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                required
              />
            </div>
            <div>
              <label className="field-label">确认新密码</label>
              <input
                type="password"
                className="input"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="new-password"
                required
              />
            </div>
            <button type="submit" className="btn-primary w-full" disabled={submitting}>
              {submitting ? "提交中..." : "确认重置密码"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
