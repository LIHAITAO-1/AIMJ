import { NextResponse } from "next/server";
import { parseAutoAudioLanguages } from "@/lib/auto-audio";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    ok: true,
    languages: parseAutoAudioLanguages(process.env.AUTO_AUDIO_LANGUAGES),
  });
}
