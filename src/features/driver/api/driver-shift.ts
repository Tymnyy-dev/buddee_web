import {readDriverBackend} from './driver-backend';

/** Commands supported by the driver shift endpoint. */
export type ShiftCommand = 'shift.status' | 'shift.start' | 'shift.end';

/** Reads or changes the current driver shift. */
export function runShiftCommand(token: string, type: ShiftCommand) {
  return readDriverBackend(token, (message) => {
    if (message.type === 'ack' && typeof message.active === 'boolean') {
      return {active: message.active};
    }
    return undefined;
  }, {type});
}
