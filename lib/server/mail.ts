import nodemailer from "nodemailer";
import { ADMIN_EMAIL, APP_NAME } from "@/lib/brand";
import { PAYMENT_PROVIDER_LABELS, formatCny, formatPoints } from "@/lib/recharge";
import type { PaymentOrder } from "@/lib/types";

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

function getAdminNotifyEmail(): string {
  return (process.env.ADMIN_NOTIFY_EMAIL || process.env.ADMIN_EMAIL || ADMIN_EMAIL).trim().toLowerCase();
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
        <p>我们收到了你的密码重置申请。请点击下面的按钮，并在 30 分钟内完成新密码设置。</p>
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

export async function sendRechargeOrderCreatedMail(input: {
  order: PaymentOrder;
  username: string;
  email?: string;
}): Promise<void> {
  const transport = getTransport();
  const adminUrl = `${getAppBaseUrl()}/admin`;
  const providerLabel = PAYMENT_PROVIDER_LABELS[input.order.provider];
  const amount = formatCny(input.order.amountCents);
  const totalPoints = formatPoints(input.order.totalPoints);
  const createdAt = new Date(input.order.createdAt).toLocaleString("zh-CN");
  const memberEmail = input.email || input.order.userEmail || "未绑定邮箱";

  await transport.sendMail({
    from: getFromField(),
    to: getAdminNotifyEmail(),
    subject: `${APP_NAME} - 新充值订单待处理`,
    text: [
      `管理员你好，`,
      "",
      `有用户创建了新的充值订单，请及时前往后台审核。`,
      `用户名：${input.username}`,
      `用户邮箱：${memberEmail}`,
      `订单号：${input.order.id}`,
      `充值档位：${input.order.tierId}`,
      `支付方式：${providerLabel}`,
      `金额：${amount}`,
      `到账积分：${totalPoints}`,
      `创建时间：${createdAt}`,
      "",
      `后台地址：${adminUrl}`,
      "",
      APP_NAME,
    ].join("\n"),
    html: `
      <div style="font-family:Arial,'PingFang SC','Microsoft YaHei',sans-serif;color:#1f2937;line-height:1.75;">
        <h2 style="margin:0 0 16px;color:#111827;">${APP_NAME} 新充值订单提醒</h2>
        <p>有用户创建了新的充值订单，请及时前往后台审核。</p>
        <table style="border-collapse:collapse;margin:18px 0;width:100%;">
          <tbody>
            ${renderRow("用户名", input.username)}
            ${renderRow("用户邮箱", memberEmail)}
            ${renderRow("订单号", input.order.id)}
            ${renderRow("充值档位", input.order.tierId)}
            ${renderRow("支付方式", providerLabel)}
            ${renderRow("金额", amount)}
            ${renderRow("到账积分", `${totalPoints} 积分`)}
            ${renderRow("创建时间", createdAt)}
          </tbody>
        </table>
        <p style="margin:24px 0;">
          <a href="${adminUrl}" style="display:inline-block;padding:12px 18px;background:#2563eb;color:#fff;text-decoration:none;border-radius:10px;">进入后台审核</a>
        </p>
        <p style="margin-top:24px;color:#6b7280;">${APP_NAME}</p>
      </div>
    `,
  });
}

export async function sendRechargeOrderSubmittedMail(input: {
  order: PaymentOrder;
  username: string;
  email?: string;
}): Promise<void> {
  const transport = getTransport();
  const adminUrl = `${getAppBaseUrl()}/admin`;
  const providerLabel = PAYMENT_PROVIDER_LABELS[input.order.provider];
  const amount = formatCny(input.order.amountCents);
  const submittedAt = input.order.submittedAt ? new Date(input.order.submittedAt).toLocaleString("zh-CN") : "刚刚";
  const memberEmail = input.email || input.order.userEmail || "未绑定邮箱";
  const receiptNote = input.order.receiptNote?.trim() || "用户未填写备注";

  await transport.sendMail({
    from: getFromField(),
    to: getAdminNotifyEmail(),
    subject: `${APP_NAME} - 用户已提交付款凭证`,
    text: [
      `管理员你好，`,
      "",
      `有用户提交了付款凭证，请去后台审核。`,
      `用户名：${input.username}`,
      `用户邮箱：${memberEmail}`,
      `订单号：${input.order.id}`,
      `支付方式：${providerLabel}`,
      `金额：${amount}`,
      `订单状态：${input.order.status}`,
      `提交时间：${submittedAt}`,
      `用户备注：${receiptNote}`,
      "",
      `后台地址：${adminUrl}`,
      "",
      APP_NAME,
    ].join("\n"),
    html: `
      <div style="font-family:Arial,'PingFang SC','Microsoft YaHei',sans-serif;color:#1f2937;line-height:1.75;">
        <h2 style="margin:0 0 16px;color:#111827;">${APP_NAME} 付款凭证提醒</h2>
        <p>有用户提交了付款凭证，请尽快进入后台审核。</p>
        <table style="border-collapse:collapse;margin:18px 0;width:100%;">
          <tbody>
            ${renderRow("用户名", input.username)}
            ${renderRow("用户邮箱", memberEmail)}
            ${renderRow("订单号", input.order.id)}
            ${renderRow("支付方式", providerLabel)}
            ${renderRow("金额", amount)}
            ${renderRow("订单状态", input.order.status)}
            ${renderRow("提交时间", submittedAt)}
            ${renderRow("用户备注", receiptNote)}
          </tbody>
        </table>
        <p style="margin:24px 0;">
          <a href="${adminUrl}" style="display:inline-block;padding:12px 18px;background:#2563eb;color:#fff;text-decoration:none;border-radius:10px;">去后台审核</a>
        </p>
        <p style="margin-top:24px;color:#6b7280;">${APP_NAME}</p>
      </div>
    `,
  });
}

function renderRow(label: string, value: string): string {
  return `
    <tr>
      <td style="padding:8px 0;color:#6b7280;vertical-align:top;width:96px;">${escapeHtml(label)}</td>
      <td style="padding:8px 0;color:#111827;">${escapeHtml(value)}</td>
    </tr>
  `;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
