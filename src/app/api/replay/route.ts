import {shiftReplayStream} from '@/features/driver/api/shift-replay-stream';

/** Proxies the anonymous shift catalog or stream through Buddee Backend. */
export async function GET(request: Request) {
  const origin = process.env.BUDDEE_BACKEND_URL ?? 'http://127.0.0.1:8080';
  const url = new URL('/api/replay', origin);
  const query = new URL(request.url).searchParams;
  url.search = query.toString();
  try {
    if (query.has('shiftId')) {
      return new Response(shiftReplayStream(query, request.signal), {
        headers: {
          'Content-Type': 'application/x-ndjson; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Accel-Buffering': 'no',
        },
      });
    }
    const upstream = await fetch(url, {
      cache: 'no-store', signal: request.signal, redirect: 'error',
    });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        'Content-Type': upstream.headers.get('Content-Type') ?? 'application/json',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch {
    return new Response(null, {status: 502});
  }
}

/** Starts the shared shift without tying it to the browser connection. */
export async function POST(request: Request) {
  const contentType = request.headers.get('content-type');
  if (request.headers.get('sec-fetch-site') === 'cross-site' ||
      contentType?.split(';')[0] !== 'application/json') {
    return new Response(null, {status: 403});
  }
  const origin = process.env.BUDDEE_BACKEND_URL ?? 'http://127.0.0.1:8080';
  try {
    const upstream = await fetch(new URL('/api/replay', origin), {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: await request.text(),
      signal: request.signal,
      redirect: 'error',
    });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {'Content-Type': 'application/json', 'Cache-Control': 'no-store'},
    });
  } catch {
    return new Response(null, {status: 502});
  }
}

/** Stops the shared shift through Buddee Backend. */
export async function DELETE(request: Request) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    return new Response(null, {status: 403});
  }
  const origin = process.env.BUDDEE_BACKEND_URL ?? 'http://127.0.0.1:8080';
  try {
    const upstream = await fetch(new URL('/api/replay', origin), {
      method: 'DELETE',
      signal: request.signal,
      redirect: 'error',
    });
    return new Response(null, {
      status: upstream.status,
      headers: {'Cache-Control': 'no-store'},
    });
  } catch {
    return new Response(null, {status: 502});
  }
}
