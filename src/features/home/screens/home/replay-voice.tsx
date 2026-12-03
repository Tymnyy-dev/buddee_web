'use client';

import {useEffect, useRef, useState} from 'react';

import type {ShiftCommand} from '@/features/driver/api/driver-shift';
import {prepareVoiceInput} from '@/features/voice/voice-session';
import type {VoiceInput} from '@/features/voice/voice-session';

import type {DriverOrdersHandle} from './driver-orders-feed';
import {DriverVoicePanel} from './driver-voice-panel';
import styles from './home-screen.module.css';

const replayEndpoint = `${process.env.NEXT_PUBLIC_BUDDEE_BASE_PATH ?? ''}/api/replay`;

/** Lets the viewer talk to the assistant as the driver of the simulated shift. */
export function ReplayVoice({orders, driverId, replayTs, active, selectionId, status}: {
  /** Cards of the simulated feed that voice commands may name by number. */
  orders: {current: DriverOrdersHandle};
  driverId?: string;
  /** Simulation time of the latest feed snapshot. */
  replayTs?: string;
  active: boolean;
  selectionId?: string;
  status: string;
}) {
  const [enabled, setEnabled] = useState(false);
  const [input, setInput] = useState<VoiceInput>();

  const latest = useRef({active, selectionId, status});
  useEffect(() => { latest.current = {active, selectionId, status}; });

  function enable() {
    // The microphone is requested inside the click gesture.
    setInput(prepareVoiceInput());
    setEnabled(true);
  }

  async function shift(command: ShiftCommand) {
    const {active: running, selectionId: selection, status: current} = latest.current;
    if (command === 'shift.status') return running ? 'Смена активна.' : 'Смена закрыта.';
    try {
      if (command === 'shift.end') {
        const response = await fetch(replayEndpoint, {
          method: 'DELETE',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({driverId}),
        });
        return response.ok ? 'Смена закрыта.' : 'Не удалось закрыть смену.';
      }
      if (!selection || !driverId) return 'Выберите смену в симуляторе.';
      const response = await fetch(replayEndpoint, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({selectionId: selection, driverId}),
      });
      if (response.status === 403) return 'В симуляторе выбран другой водитель.';
      if (response.status === 409) return 'Выбор смены изменился.';
      return response.ok ? 'Смена запущена.' : `Не удалось начать смену. ${current}`;
    } catch {
      return 'Нет связи с сервером. Попробуйте снова.';
    }
  }

  if (enabled) {
    return (
      <div className={styles.voiceCell}>
        <DriverVoicePanel driverId={driverId ?? ''} replayTs={replayTs} initialInput={input} active={active}
          orders={orders} shift={shift} />
        <button type="button" className={styles.secondaryButton}
          onClick={() => { setEnabled(false); setInput(undefined); }}>
          Отключить голосового помощника
        </button>
      </div>
    );
  }

  return (
    <section className={`${styles.shiftPanel} ${styles.voiceCell}`} aria-labelledby="replay-voice-title">
      <h2 id="replay-voice-title">Голосовой помощник</h2>
      <p>{driverId ? `Водитель ${driverId}` : 'Выберите смену в симуляторе.'}</p>
      <button type="button" className={styles.primaryButton} disabled={!driverId}
        onClick={enable}>
        Включить голос
      </button>
    </section>
  );
}
