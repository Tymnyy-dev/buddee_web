import {runShiftCommand} from '@/features/driver/api/driver-shift';

/** Authenticates a driver and forwards a shift command to Buddee Backend. */
export async function POST(request: Request): Promise<Response> {
  const headers = {'Cache-Control': 'no-store'};
  const body: unknown = await request.json().catch(() => undefined);

  if (
    typeof body !== 'object' ||
    body === null ||
    !('token' in body) ||
    typeof body.token !== 'string' ||
    !/^[A-Za-z0-9_-]{24,}$/.test(body.token) ||
    !('type' in body) ||
    (body.type !== 'shift.status' &&
      body.type !== 'shift.start' &&
      body.type !== 'shift.end')
  ) {
    return Response.json({error: 'invalid_request'}, {status: 400, headers});
  }

  const result = await runShiftCommand(body.token, body.type);
  if ('error' in result) {
    const statuses = {unauthorized: 401, rejected: 409, unavailable: 502};
    return Response.json(result, {status: statuses[result.error], headers});
  }

  return Response.json(result, {headers});
}
