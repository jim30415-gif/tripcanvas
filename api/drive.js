import {
  handleDriveLogin,
  handleDriveLogout,
  handleDrivePull,
  handleDrivePullChunk,
  handleDrivePush,
  handleDrivePushChunk,
  handleDrivePushInit,
  handleDriveStatus,
} from '../server/driveHandler.js';
import {
  checkRateLimit,
  checkSameOriginRequest,
  extractClientIp,
  isJsonContentType,
} from '../server/security.js';

function applyCookies(res, cookies) {
  if (Array.isArray(cookies) && cookies.length > 0) {
    res.setHeader('Set-Cookie', cookies);
  }
}

function getQueryParam(req, name) {
  try {
    if (typeof req.url === 'string' && req.url) {
      const parsed = new URL(req.url, 'http://localhost');
      const val = parsed.searchParams.get(name);
      if (val !== null) return val;
    }
  } catch {
    // fallback below
  }
  const raw = req.query?.[name];
  return Array.isArray(raw) ? String(raw[0] || '') : raw != null ? String(raw) : '';
}

function parseJsonRequestBody(req) {
  let body = req.body;
  if (typeof body === 'string') {
    body = JSON.parse(body);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('INVALID_JSON');
  }
  return body;
}

/**
 * Vercel Serverless Function 入口（對應 /api/drive）
 * 支援 action=status | login | pull | pull-chunk | push | push-init | push-chunk | logout
 */
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  try {
    const action = getQueryParam(req, 'action');
    const ip = extractClientIp(req.headers);

    if (req.method === 'GET') {
      if (action === 'login') {
        const result = handleDriveLogin({ headers: req.headers, env: process.env });
        applyCookies(res, result.cookies);
        res.statusCode = result.statusCode;
        res.setHeader('Location', result.redirectUrl);
        res.end();
        return;
      }

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      if (action === 'pull') {
        const rate = checkRateLimit('drive_pull', ip, 40, 60_000);
        if (!rate.allowed) {
          res.setHeader('Retry-After', String(rate.retryAfterSec));
          return res.status(rate.statusCode).json(rate.body);
        }
        const result = await handleDrivePull({ headers: req.headers, env: process.env });
        applyCookies(res, result.cookies);
        return res.status(result.statusCode).json(result.body);
      }

      if (action === 'pull-chunk') {
        const rate = checkRateLimit('drive_pull_chunk', ip, 180, 60_000);
        if (!rate.allowed) {
          res.setHeader('Retry-After', String(rate.retryAfterSec));
          return res.status(rate.statusCode).json(rate.body);
        }
        const result = await handleDrivePullChunk({
          query: {
            fileId: getQueryParam(req, 'fileId'),
            start: getQueryParam(req, 'start'),
            end: getQueryParam(req, 'end'),
          },
          headers: req.headers,
          env: process.env,
        });
        applyCookies(res, result.cookies);
        return res.status(result.statusCode).json(result.body);
      }

      const result = handleDriveStatus({ headers: req.headers, env: process.env });
      applyCookies(res, result.cookies);
      return res.status(result.statusCode).json(result.body);
    }

    res.setHeader('Content-Type', 'application/json; charset=utf-8');

    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'METHOD_NOT_ALLOWED', message: '僅支援 GET / POST 請求' });
    }

    const originCheck = checkSameOriginRequest(req.headers, process.env, { requireBrowserSignal: true });
    if (!originCheck.ok) return res.status(originCheck.statusCode).json(originCheck.body);

    if (action === 'logout') {
      const result = handleDriveLogout({ headers: req.headers, env: process.env });
      applyCookies(res, result.cookies);
      return res.status(result.statusCode).json(result.body);
    }

    if (action === 'push' || action === 'push-init' || action === 'push-chunk') {
      if (!isJsonContentType(req.headers)) {
        return res.status(415).json({ error: 'UNSUPPORTED_MEDIA_TYPE', message: '請使用 application/json 格式上傳同步資料' });
      }
      const rateBucket = action === 'push-chunk' ? 'drive_push_chunk' : 'drive_push';
      const rateMax = action === 'push-chunk' ? 180 : 40;
      const rate = checkRateLimit(rateBucket, ip, rateMax, 60_000);
      if (!rate.allowed) {
        res.setHeader('Retry-After', String(rate.retryAfterSec));
        return res.status(rate.statusCode).json(rate.body);
      }

      let body;
      try {
        body = parseJsonRequestBody(req);
      } catch {
        return res.status(400).json({ error: 'INVALID_JSON', message: '請求內容非有效 JSON' });
      }

      const result =
        action === 'push-init'
          ? await handleDrivePushInit({ body, headers: req.headers, env: process.env })
          : action === 'push-chunk'
            ? await handleDrivePushChunk({ body, headers: req.headers, env: process.env })
            : await handleDrivePush({ body, headers: req.headers, env: process.env });
      applyCookies(res, result.cookies);
      return res.status(result.statusCode).json(result.body);
    }

    return res.status(400).json({ error: 'UNKNOWN_ACTION', message: '不支援的操作類型' });
  } catch (err) {
    console.error('[api/drive] unhandled error:', err?.message || err);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.status(500).json({ status: 'server_error', error: 'INTERNAL_ERROR', message: '雲端同步服務暫時異常，請稍後再試' });
  }
}
