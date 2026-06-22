import { createHmac, randomInt, randomUUID, timingSafeEqual } from "crypto";

const CAPTCHA_TTL_MS = 5 * 60 * 1000;

type CaptchaPayload = {
  answerHash: string;
  expiresAt: number;
  nonce: string;
};

function getSecret(): string {
  return process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || "aimj-dev-secret-change-me";
}

function sign(value: string): string {
  return createHmac("sha256", getSecret()).update(value).digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function encodePayload(payload: CaptchaPayload): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body)}`;
}

function decodePayload(token: string): CaptchaPayload | null {
  const [body, signature] = token.split(".");
  if (!body || !signature || !safeEqual(sign(body), signature)) return null;

  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as CaptchaPayload;
  } catch {
    return null;
  }
}

function hashAnswer(answer: string, nonce: string): string {
  return createHmac("sha256", getSecret()).update(`${nonce}:${answer.trim().toLowerCase()}`).digest("base64url");
}

function renderSvg(question: string): string {
  const noise = Array.from({ length: 8 }, (_, i) => {
    const x1 = randomInt(4, 156);
    const y1 = randomInt(8, 48);
    const x2 = randomInt(4, 156);
    const y2 = randomInt(8, 48);
    const opacity = 0.12 + i * 0.025;
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#8fd4ff" stroke-opacity="${opacity}" stroke-width="1"/>`;
  }).join("");

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="56" viewBox="0 0 160 56" role="img" aria-label="验证码">`,
    `<rect width="160" height="56" rx="8" fill="#071225"/>`,
    noise,
    `<text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="#f7d36b" font-size="24" font-family="Arial, sans-serif" font-weight="700">${question}</text>`,
    `</svg>`,
  ].join("");
}

export function createCaptchaChallenge(): { token: string; image: string } {
  const left = randomInt(2, 10);
  const right = randomInt(2, 10);
  const answer = String(left + right);
  const nonce = randomUUID();
  const token = encodePayload({
    answerHash: hashAnswer(answer, nonce),
    expiresAt: Date.now() + CAPTCHA_TTL_MS,
    nonce,
  });

  return {
    token,
    image: `data:image/svg+xml;base64,${Buffer.from(renderSvg(`${left} + ${right} = ?`)).toString("base64")}`,
  };
}

export function verifyCaptcha(token: string | undefined, answer: string | undefined): boolean {
  if (!token || !answer) return false;
  const payload = decodePayload(token);
  if (!payload || payload.expiresAt < Date.now()) return false;
  return safeEqual(payload.answerHash, hashAnswer(answer, payload.nonce));
}
