"use client";

import { useEffect, useState } from "react";
import { getAuthStatus, getCurrentUser, logout, type AuthStatus } from "@/lib/auth";
import { APP_NAME, APP_TAGLINE } from "@/lib/brand";
import type { User } from "@/lib/types";
import LoginForm from "@/components/LoginForm";
import RegisterForm from "@/components/RegisterForm";
import ForgotPasswordPanel from "@/components/ForgotPasswordPanel";
import HomeDashboard from "@/components/HomeDashboard";

type AuthView = "login" | "register" | "forgot";

const DEFAULT_AUTH_STATUS: AuthStatus = {
  remoteConfigured: true,
};

export default function HomePage() {
  const [user, setUser] = useState<User | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus>(DEFAULT_AUTH_STATUS);
  const [view, setView] = useState<AuthView>("login");
  const [loading, setLoading] = useState(true);

  async function refresh() {
    const [nextUser, nextStatus] = await Promise.all([getCurrentUser(), getAuthStatus()]);
    setUser(nextUser);
    setAuthStatus(nextStatus);
  }

  useEffect(() => {
    refresh().finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-stage">
        <span className="text-stage-soft">正在载入 {APP_NAME}...</span>
      </div>
    );
  }

  if (user) {
    return (
      <HomeDashboard
        user={user}
        onLogout={() => {
          logout();
          refresh();
        }}
      />
    );
  }

  return (
    <div className="bg-stage min-h-screen overflow-hidden">
      <div className="page-glow page-glow-left" />
      <div className="page-glow page-glow-right" />
      <div className="mx-auto grid min-h-screen max-w-7xl items-center gap-10 px-6 py-12 lg:grid-cols-[1.15fr_0.85fr]">
        <section className="space-y-8">
          <div className="inline-flex items-center rounded-full border border-white/10 bg-white/5 px-4 py-1 text-sm text-stage-cyan backdrop-blur">
            Deep glass studio
          </div>
          <div className="space-y-5">
            <h1 className="max-w-4xl text-5xl font-semibold leading-tight text-white md:text-6xl">
              {APP_NAME}
            </h1>
            <p className="max-w-2xl text-lg leading-8 text-stage-soft">
              {APP_TAGLINE}。从剧本拆解到角色、场景、音色和充值管理，都放进一套更统一的工作台里。
            </p>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <div className="glass-panel">
              <div className="text-sm text-stage-soft">登录方式</div>
              <div className="mt-3 text-lg font-semibold text-white">用户名 / 邮箱</div>
            </div>
            <div className="glass-panel">
              <div className="text-sm text-stage-soft">密码找回</div>
              <div className="mt-3 text-lg font-semibold text-white">QQ 邮箱真发</div>
            </div>
            <div className="glass-panel">
              <div className="text-sm text-stage-soft">支付方案</div>
              <div className="mt-3 text-lg font-semibold text-white">收款码 + 人工确认</div>
            </div>
          </div>
          {!authStatus.remoteConfigured && (
            <div className="rounded-3xl border border-amber-400/25 bg-amber-400/10 p-4 text-sm text-amber-100">
              {authStatus.message}
            </div>
          )}
        </section>

        <section className="flex justify-center lg:justify-end">
          <div className="w-full max-w-md space-y-4">
            {view === "register" ? (
              <RegisterForm
                disabledReason={!authStatus.remoteConfigured ? authStatus.message : undefined}
                onSuccess={() => {
                  setView("login");
                  refresh();
                }}
              />
            ) : view === "forgot" ? (
              <ForgotPasswordPanel onBack={() => setView("login")} />
            ) : (
              <LoginForm
                disabledReason={!authStatus.remoteConfigured ? authStatus.message : undefined}
                onSuccess={refresh}
                onForgotPassword={() => setView("forgot")}
              />
            )}

            <div className="flex justify-center">
              {view === "register" ? (
                <button type="button" className="text-sm text-stage-soft hover:text-white" onClick={() => setView("login")}>
                  已有账号？返回登录
                </button>
              ) : (
                <button type="button" className="text-sm text-stage-soft hover:text-white" onClick={() => setView("register")}>
                  还没有账号？去注册
                </button>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
