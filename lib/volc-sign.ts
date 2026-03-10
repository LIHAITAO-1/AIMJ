import crypto from "crypto";

const HEADER_KEYS_TO_IGNORE = new Set([
  "authorization",
  "content-type",
  "content-length",
  "user-agent",
  "presigned-expires",
  "expect",
]);

type QueryValue = string | number | boolean | Array<string | number | boolean> | undefined | null;

export interface VolcSignParams {
  method: "GET" | "POST";
  pathName?: string;
  query?: Record<string, QueryValue>;
  headers: Record<string, string>;
  bodySha: string;
  accessKeyId: string;
  secretAccessKey: string;
  serviceName: string;
  region: string;
}

export function getUtcDateTimeNow(): string {
  return new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
}

export function sha256Hex(input: string): string {
  return crypto.createHash("sha256").update(input, "utf8").digest("hex");
}

function hmac(secret: string | Buffer, content: string): Buffer {
  return crypto.createHmac("sha256", secret).update(content, "utf8").digest();
}

function uriEscape(str: string): string {
  return encodeURIComponent(str)
    .replace(/[!'()]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/[*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
}

function queryParamsToString(params: Record<string, QueryValue> = {}): string {
  return Object.keys(params)
    .sort()
    .map((key) => {
      const value = params[key];
      if (value === undefined || value === null) return undefined;
      const escapedKey = uriEscape(String(key));
      if (Array.isArray(value)) {
        return `${escapedKey}=${value.map((v) => uriEscape(String(v))).sort().join(`&${escapedKey}=`)}`;
      }
      return `${escapedKey}=${uriEscape(String(value))}`;
    })
    .filter(Boolean)
    .join("&");
}

function getSignHeaders(originHeaders: Record<string, string>) {
  const headerKeys = Object.keys(originHeaders)
    .filter((k) => !HEADER_KEYS_TO_IGNORE.has(k.toLowerCase()))
    .sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1));

  const signedHeaders = headerKeys.map((k) => k.toLowerCase()).join(";");
  const canonicalHeaders = headerKeys
    .map((k) => `${k.toLowerCase()}:${originHeaders[k].toString().trim().replace(/\s+/g, " ")}`)
    .join("\n");

  return { signedHeaders, canonicalHeaders };
}

export function buildVolcAuthorization(params: VolcSignParams): string {
  const {
    method,
    pathName = "/",
    query = {},
    headers,
    bodySha,
    accessKeyId,
    secretAccessKey,
    serviceName,
    region,
  } = params;

  const xDate = headers["X-Date"] || headers["x-date"];
  if (!xDate) {
    throw new Error("Missing X-Date header for VolcEngine signature.");
  }
  const shortDate = xDate.slice(0, 8);

  const { signedHeaders, canonicalHeaders } = getSignHeaders(headers);
  const canonicalRequest = [
    method.toUpperCase(),
    pathName,
    queryParamsToString(query),
    `${canonicalHeaders}\n`,
    signedHeaders,
    bodySha,
  ].join("\n");

  const credentialScope = `${shortDate}/${region}/${serviceName}/request`;
  const stringToSign = ["HMAC-SHA256", xDate, credentialScope, sha256Hex(canonicalRequest)].join("\n");

  const kDate = hmac(secretAccessKey, shortDate);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, serviceName);
  const kSigning = hmac(kService, "request");
  const signature = hmac(kSigning, stringToSign).toString("hex");

  return [
    "HMAC-SHA256",
    `Credential=${accessKeyId}/${credentialScope},`,
    `SignedHeaders=${signedHeaders},`,
    `Signature=${signature}`,
  ].join(" ");
}
