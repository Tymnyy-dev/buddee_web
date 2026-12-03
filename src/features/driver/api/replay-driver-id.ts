/** Backend account id of a historical driver. */
const replayAccountPattern = /^replay-driver-\d{1,19}$/;

/** Maps the simulator's driver id (for example `707`) to the backend `driver_id`. */
export function replayAccountId(driverId: unknown): string | undefined {
  if (typeof driverId !== 'string') return undefined;
  const id = /^\d{1,19}$/.test(driverId) ? `replay-driver-${driverId}` : driverId;
  return replayAccountPattern.test(id) ? id : undefined;
}
