import { NextRequest, NextResponse } from 'next/server';
import {
  sendVaultBackupToTelegram,
  TelegramSyncError,
} from '@/lib/quant/telegramSync';
import { importVaultFromJson } from '@/lib/quant/pmsEngine';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      botToken?: string;
      chatId?: string;
      fileName?: string;
      vaultJsonText?: string;
      caption?: string;
    };

    const vaultJsonText = body.vaultJsonText ?? '';
    const check = importVaultFromJson(vaultJsonText);
    if (check.error || !check.vault) {
      return NextResponse.json(
        { ok: false, error: check.error ?? 'ساختار فایل Vault نامعتبر است.' },
        { status: 400 }
      );
    }

    const result = await sendVaultBackupToTelegram({
      botToken: body.botToken,
      chatId: body.chatId,
      fileName: body.fileName ?? 'vault_main_v28.json',
      vaultJsonText,
      caption: body.caption,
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
            : 'خطای داخلی در ارسال پشتیبان سبد به تلگرام.',
      },
      { status: 500 }
    );
  }
}
