/** Checks whether the configured Buddee HTTP server reports healthy. */
export async function isBackendAvailable(): Promise<boolean> {
  const origin = process.env.BUDDEE_BACKEND_URL ?? 'http://127.0.0.1:8080';

  try {
    const response = await fetch(new URL('/api/health', origin), {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
    });

    if (response.status !== 200) {
      return false;
    }

    const body: unknown = await response.json();
    return (
      typeof body === 'object' &&
      body !== null &&
      'status' in body &&
      body.status === 'ok'
    );
  } catch {
    return false;
  }
}
