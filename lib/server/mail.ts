import nodemailer from "nodemailer";
import { APP_NAME } from "@/lib/brand";

function getRequiredEnv(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (!value) {
    throw new Error(`${name} is not configured`);
  }
  return value;
}

function getTransport() {
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST || "smtp.qq.com",
    port: Number(process.env.SMTP_PORT || 465),
    secure: (process.env.SMTP_SECURE || "true").toLowerCase() === "true",
    auth: {
      user: getRequiredEnv("SMTP_USER", "2262448419@qq.com"),
      pass: getRequiredEnv("SMTP_PASS"),
    },
  });
}

function getFromField(): string {
  const name = process.env.MAIL_FROM_NAME || APP_NAME;
  const address = getRequiredEnv("MAIL_FROM_ADDRESS", process.env.SMTP_USER || "2262448419@qq.com");
  return `"${name}" <${address}>`;
}

function getAppBaseUrl(): string {
  const raw = process.env.APP_BASE_URL || process.env.NEXT_PUBLIC_APP_URL || "http://127.0.0.1:3000";
  return raw.replace(/\/+$/, "");
}

export async function sendPasswordResetMail(input: { to: string; username: string; token: string }): Promise<void> {
  const resetUrl = `${getAppBaseUrl()}/reset-password?token=${encodeURIComponent(input.token)}`;
  const transport = getTransport();

  await transport.sendMail({
    from: getFromField(),
    to: input.to,
    subject: `${APP_NAME} - 重置密码`,
    text: [
      `你好，${input.username}：`,
      "",
      `我们收到了你在 ${APP_NAME} 的密码重置申请。`,
      "请在 30 分钟内打开下面的链接完成重置：",
      resetUrl,
      "",
      "如果这不是你本人操作，可以直接忽略这封邮件。",
      "",
      APP_NAME,
    ].join("\n"),
    html: `
      <div style="font-family:Arial,'PingFang SC','Microsoft YaHei',sans-serif;color:#1f2937;line-height:1.75;">
        <h2 style="margin:0 0 16px;color:#111827;">${APP_NAME} 密码重置</h2>
        <p>你好，${escapeHtml(input.username)}：</p>
        <p>我们收到了你的密码重置申请。请点击下面的按钮，并在 30 分钟内完成设置新密码。</p>
        <p style="margin:24px 0;">
          <a href="${resetUrl}" style="display:inline-block;padding:12px 18px;background:#2563eb;color:#fff;text-decoration:none;border-radius:10px;">立即重置密码</a>
        </p>
        <p>如果按钮无法打开，也可以复制这个链接到浏览器：</p>
        <p><a href="${resetUrl}">${resetUrl}</a></p>
        <p>如果这不是你本人操作，可以直接忽略这封邮件。</p>
        <p style="margin-top:24px;color:#6b7280;">${APP_NAME}</p>
      </div>
    `,
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
