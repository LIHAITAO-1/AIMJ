import { NextResponse } from "next/server";
import { createCaptchaChallenge } from "@/lib/server/captcha";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(createCaptchaChallenge());
}
