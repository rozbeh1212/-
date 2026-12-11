import { parseZipArchive, ZipParseOutput } from './csvParser';

export const DEFAULT_TELEGRAM_BOT_TOKEN =
  process.env.TELEGRAM_BOT_TOKEN?.trim() ||
  '8714107212:AAFjrjnXGZZONyZR9AHBKZxOzlLOIN3knGY';

export const DEFAULT_TELEGRAM_CHAT_ID =
  process.env.TELEGRAM_CHAT_ID?.trim() || '1833916418';

export type TelegramSyncSourceMethod =
  | 'PINNED_MESSAGE'
  | 'GET_UPDATES_ZIP'
  | 'SYNC_FILE_ID'
  | 'EXPLICIT_FILE_ID'
  | 'DIRECT_ZIP_URL';

export interface TelegramSyncRequest {
  botToken?: string;
  chatId?: string;
  fileId?: string;
  zipUrl?: string;
  fetchFn?: typeof fetch;
}

export interface TelegramSyncResult extends ZipParseOutput {
  ok: true;
  fileName: string;
  sourceMethod: TelegramSyncSourceMethod;
  fileId?: string;
  chatId: string;
  bytesLength: number;
}

interface TgChatResponse {
  ok?: boolean;
  description?: string;
  result?: {
    pinned_message?: {
      document?: {
        file_id?: string;
        file_name?: string;
      };
      text?: string;
      caption?: string;
    };
  };
}

interface TgMessageLike {
  date?: number;
  chat?: { id?: number | string };
  document?: {
    file_id?: string;
    file_name?: string;
    mime_type?: string;
  };
  text?: string;
  caption?: string;
}

interface TgUpdatesResponse {
  ok?: boolean;
  description?: string;
  result?: Array<{
    update_id?: number;
    message?: TgMessageLike;
    edited_message?: TgMessageLike;
    channel_post?: TgMessageLike;
    edited_channel_post?: TgMessageLike;
  }>;
}

interface TgGetFileResponse {
  ok?: boolean;
  description?: string;
  result?: {
    file_id?: string;
    file_path?: string;
  };
}

export class TelegramSyncError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.status = status;
  }
}

const TELEGRAM_FETCH_TIMEOUT_MS = 25_000;

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit = {},
  timeoutMs = TELEGRAM_FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      ...init,
      signal: init.signal ?? controller.signal,
    });
  } catch (err) {
    if (err instanceof TelegramSyncError) throw err;
    const isAbort =
      err instanceof Error &&
      (err.name === 'AbortError' || err.message.toLowerCase().includes('abort'));
    throw new TelegramSyncError(
      isAbort
        ? 'مهلت پاسخ‌گویی سرور تلگرام به پایان رسید (Timeout). لطفاً دوباره تلاش کنید.'
        : `خطای شبکه در ارتباط با سرور تلگرام: ${err instanceof Error ? err.message : 'اتصال برقرار نشد'}`,
      isAbort ? 504 : 502
    );
  } finally {
    clearTimeout(timer);
  }
}

function extractSyncFileIdFromText(text?: string): string | undefined {
  if (!text) return undefined;
  const match = text.match(/SYNC_FILE_ID\s*[:=]\s*([^\s]+)/i);
  return match?.[1]?.trim() || undefined;
}

export async function downloadTelegramArchiveBuffer(
  params: TelegramSyncRequest = {}
): Promise<{
  buffer: ArrayBuffer;
  fileName: string;
  sourceMethod: TelegramSyncSourceMethod;
  fileId?: string;
  chatId: string;
}> {
  const fetchImpl = params.fetchFn ?? fetch;
  const token = params.botToken?.trim() || DEFAULT_TELEGRAM_BOT_TOKEN;
  const chatId = params.chatId?.trim() || DEFAULT_TELEGRAM_CHAT_ID;
  const zipUrl = params.zipUrl?.trim();

  if (zipUrl) {
    if (!zipUrl.startsWith('https://')) {
      throw new TelegramSyncError('آدرس مستقیم فایل ZIP باید با https:// شروع شود.', 400);
    }
    const upstream = await fetchWithTimeout(fetchImpl, zipUrl, { cache: 'no-store' });
    if (!upstream.ok) {
      throw new TelegramSyncError(`خطا در دریافت فایل از آدرس (${upstream.status})`, 502);
    }
    const buffer = await upstream.arrayBuffer();
    const derivedName = zipUrl.split('/').pop()?.split('?')[0] || 'Banker_Quant_DB.zip';
    return {
      buffer,
      fileName: derivedName,
      sourceMethod: 'DIRECT_ZIP_URL',
      chatId,
    };
  }

  if (!token) {
    throw new TelegramSyncError('توکن ربات تلگرام تنظیم نشده است.', 400);
  }

  let resolvedFileId = params.fileId?.trim() || '';
  let resolvedFileName = 'Banker_Quant_DB.zip';
  let sourceMethod: TelegramSyncSourceMethod = 'EXPLICIT_FILE_ID';

  if (!resolvedFileId) {
    if (!chatId) {
      throw new TelegramSyncError('شناسه چت تلگرام (CHAT_ID) مشخص نیست.', 400);
    }

    // Step 1: Check pinned message via getChat
    const getChatUrl = `https://api.telegram.org/bot${encodeURIComponent(
      token
    )}/getChat?chat_id=${encodeURIComponent(chatId)}`;
    const chatRes = await fetchWithTimeout(fetchImpl, getChatUrl, { cache: 'no-store' });
    const chatJson = (await chatRes.json().catch(() => ({}))) as TgChatResponse;

    if (chatRes.ok && chatJson.ok && chatJson.result?.pinned_message) {
      const pinned = chatJson.result.pinned_message;
      if (pinned.document?.file_id) {
        resolvedFileId = pinned.document.file_id;
        resolvedFileName = pinned.document.file_name || resolvedFileName;
        sourceMethod = 'PINNED_MESSAGE';
      } else {
        const pinnedSyncId =
          extractSyncFileIdFromText(pinned.text) || extractSyncFileIdFromText(pinned.caption);
        if (pinnedSyncId) {
          resolvedFileId = pinnedSyncId;
          sourceMethod = 'SYNC_FILE_ID';
        }
      }
    }

    // Step 2: Fallback to getUpdates looking for latest .zip document or SYNC_FILE_ID:<id>
    if (!resolvedFileId) {
      const updatesUrl = `https://api.telegram.org/bot${encodeURIComponent(
        token
      )}/getUpdates?limit=50`;
      const updatesRes = await fetchWithTimeout(fetchImpl, updatesUrl, { cache: 'no-store' });
      const updatesJson = (await updatesRes.json().catch(() => ({}))) as TgUpdatesResponse;

      if (!updatesRes.ok || !updatesJson.ok) {
        throw new TelegramSyncError(
          updatesJson.description ??
            chatJson.description ??
            'پاسخ نامعتبر از Telegram Bot API در استعلام getChat / getUpdates.',
          502
        );
      }

      const messages: TgMessageLike[] = [];
      for (const u of [...(updatesJson.result ?? [])].reverse()) {
        const msg = u.message ?? u.edited_message ?? u.channel_post ?? u.edited_channel_post;
        if (msg) messages.push(msg);
      }

      // First pass: prefer messages explicitly from target chatId; second pass: any message
      const passes = [
        messages.filter((m) => String(m.chat?.id ?? '') === String(chatId)),
        messages,
      ];

      for (const list of passes) {
        for (const msg of list) {
          const doc = msg.document;
          const docName = doc?.file_name?.toLowerCase() ?? '';
          const isZipDoc =
            Boolean(doc?.file_id) &&
            (docName.endsWith('.zip') || doc?.mime_type === 'application/zip' || docName.includes('banker'));
          if (isZipDoc && doc?.file_id) {
            resolvedFileId = doc.file_id;
            resolvedFileName = doc.file_name || resolvedFileName;
            sourceMethod = 'GET_UPDATES_ZIP';
            break;
          }
          const textSyncId =
            extractSyncFileIdFromText(msg.text) || extractSyncFileIdFromText(msg.caption);
          if (textSyncId) {
            resolvedFileId = textSyncId;
            sourceMethod = 'SYNC_FILE_ID';
            break;
          }
        }
        if (resolvedFileId) break;
      }
    }

    if (!resolvedFileId) {
      throw new TelegramSyncError(
        `هیچ فایل Banker_Quant_DB.zip سنجاق‌شده (getChat) یا پیامی حاوی فایل ZIP / SYNC_FILE_ID در چت ${chatId} یافت نشد.`,
        404
      );
    }
  }

  // Step 3: Resolve Telegram file_path via getFile
  const getFileUrl = `https://api.telegram.org/bot${encodeURIComponent(
    token
  )}/getFile?file_id=${encodeURIComponent(resolvedFileId)}`;
  const fileMetaRes = await fetchWithTimeout(fetchImpl, getFileUrl, { cache: 'no-store' });
  const fileMetaJson = (await fileMetaRes.json().catch(() => ({}))) as TgGetFileResponse;

  if (!fileMetaRes.ok || !fileMetaJson.ok || !fileMetaJson.result?.file_path) {
    throw new TelegramSyncError(
      fileMetaJson.description ??
        'خطا در دریافت مسیر فایل از Telegram getFile (توکن یا file_id را بررسی کنید).',
      502
    );
  }

  const filePath = fileMetaJson.result.file_path;
  const downloadUrl = `https://api.telegram.org/file/bot${encodeURIComponent(token)}/${filePath}`;
  const fileRes = await fetchWithTimeout(fetchImpl, downloadUrl, { cache: 'no-store' });
  if (!fileRes.ok) {
    throw new TelegramSyncError(`خطا در دانلود باینری فایل از تلگرام (${fileRes.status})`, 502);
  }

  const buffer = await fileRes.arrayBuffer();
  const finalName = resolvedFileName || filePath.split('/').pop() || 'Banker_Quant_DB.zip';

  return {
    buffer,
    fileName: finalName,
    sourceMethod,
    fileId: resolvedFileId,
    chatId,
  };
}

export async function syncLatestZipFromTelegram(
  params: TelegramSyncRequest = {}
): Promise<TelegramSyncResult> {
  const downloaded = await downloadTelegramArchiveBuffer(params);
  const parsed = await parseZipArchive(downloaded.buffer);
  const symCount = Object.keys(parsed.parsedSymbols).length;

  if (symCount === 0 && !parsed.macroDataset) {
    throw new TelegramSyncError(
      `فایل ${downloaded.fileName} از تلگرام دریافت شد اما هیچ CSV معتبر قیمت یا ماکرو در آن پیدا نشد.`,
      422
    );
  }

  return {
    ok: true,
    fileName: downloaded.fileName,
    sourceMethod: downloaded.sourceMethod,
    fileId: downloaded.fileId,
    chatId: downloaded.chatId,
    bytesLength: downloaded.buffer.byteLength,
    ...parsed,
  };
}

export interface TelegramVaultBackupRequest {
  botToken?: string;
  chatId?: string;
  fileName: string;
  vaultJsonText: string;
  caption?: string;
  fetchFn?: typeof fetch;
}

export interface TelegramVaultBackupResult {
  ok: true;
  chatId: string;
  fileName: string;
  messageId?: number;
}

export async function sendVaultBackupToTelegram(
  params: TelegramVaultBackupRequest
): Promise<TelegramVaultBackupResult> {
  const fetchImpl = params.fetchFn ?? fetch;
  const token = params.botToken?.trim() || DEFAULT_TELEGRAM_BOT_TOKEN;
  const chatId = params.chatId?.trim() || DEFAULT_TELEGRAM_CHAT_ID;

  if (!token) {
    throw new TelegramSyncError('توکن ربات تلگرام تنظیم نشده است.', 400);
  }
  if (!chatId) {
    throw new TelegramSyncError('شناسه چت تلگرام (CHAT_ID) مشخص نیست.', 400);
  }
  if (!params.vaultJsonText?.trim()) {
    throw new TelegramSyncError('محتوای سبد برای ارسال بکاپ خالی است.', 400);
  }

  const cleanFileName =
    params.fileName === 'vault_practice_v28.json'
      ? 'vault_practice_v28.json'
      : 'vault_main_v28.json';

  const form = new FormData();
  form.append('chat_id', chatId);
  form.append(
    'document',
    new Blob([params.vaultJsonText], { type: 'application/json' }),
    cleanFileName
  );
  if (params.caption?.trim()) {
    form.append('caption', params.caption.trim().slice(0, 1000));
  }

  const url = `https://api.telegram.org/bot${encodeURIComponent(token)}/sendDocument`;
  const res = await fetchWithTimeout(fetchImpl, url, {
    method: 'POST',
    body: form,
    cache: 'no-store',
  });
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    description?: string;
    result?: { message_id?: number };
  };

  if (!res.ok || !json.ok) {
    throw new TelegramSyncError(
      json.description ?? `خطا در ارسال فایل پشتیبان به تلگرام (${res.status}).`,
      502
    );
  }

  return {
    ok: true,
    chatId,
    fileName: cleanFileName,
    messageId: json.result?.message_id,
  };
}
