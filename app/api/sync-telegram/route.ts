import { NextRequest, NextResponse } from 'next/server';
import {
  downloadTelegramArchiveBuffer,
  TelegramSyncError,
} from '@/lib/quant/telegramSync';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      botToken?: string;
      chatId?: string;
      fileId?: string;
      zipUrl?: string;
    };

    const downloaded = await downloadTelegramArchiveBuffer({
      botToken: body.botToken,
      chatId: body.chatId,
      fileId: body.fileId,
      zipUrl: body.zipUrl,
    });

    return new NextResponse(downloaded.buffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'X-Source-Name': downloaded.fileName,
        'X-Source-Method': downloaded.sourceMethod,
      },
    });
  } catch (err) {
    if (err instanceof TelegramSyncError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : 'خطای داخلی در همگام‌سازی تلگرام.',
      },
      { status: 500 }
    );
  }
}
