import { NextRequest, NextResponse } from 'next/server';
import {
  syncLatestZipFromTelegram,
  TelegramSyncError,
} from '@/lib/quant/telegramSync';

export const dynamic = 'force-dynamic';

async function handleSync(body: {
  botToken?: string;
  chatId?: string;
  fileId?: string;
  zipUrl?: string;
}) {
  try {
    const result = await syncLatestZipFromTelegram({
      botToken: body.botToken,
      chatId: body.chatId,
      fileId: body.fileId,
      zipUrl: body.zipUrl,
    });
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof TelegramSyncError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'خطای داخلی در همگام‌سازی ابری تلگرام.',
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    botToken?: string;
    chatId?: string;
    fileId?: string;
    zipUrl?: string;
  };
  return handleSync(body);
}

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  return handleSync({
    chatId: searchParams.get('chatId') ?? undefined,
    fileId: searchParams.get('fileId') ?? undefined,
    zipUrl: searchParams.get('zipUrl') ?? undefined,
  });
}
