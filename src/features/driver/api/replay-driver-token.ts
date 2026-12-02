import {createHmac} from 'node:crypto';

/** Backend account id of a historical driver. */
const replayDriverId = /^replay-driver-\d{1,19}$/;

/** Maps the simulator's driver id (for example `707`) to the backend account id. */
function accountId(driverId: unknown) {
  if (typeof driverId !== 'string') return undefined;
  const id = /^\d{1,19}$/.test(driverId) ? `replay-driver-${driverId}` : driverId;
  return replayDriverId.test(id) ? id : undefined;
}

/**
 * Signs the token Buddee Backend accepts for a historical driver.
 * Returns undefined when the id is invalid or REPLAY_DRIVER_KEY is not configured.
 */
export function replayDriverToken(driverId: unknown): string | undefined {
  const key = process.env.REPLAY_DRIVER_KEY;
  const id = accountId(driverId);
  if (!id || !key || !/^[a-f0-9]{64}$/.test(key)) return undefined;
  const signature = createHmac('sha256', Buffer.from(key, 'hex')).update(id).digest('hex');
  return `${id}_${signature}`;
}
