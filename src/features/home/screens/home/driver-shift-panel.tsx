'use client';

import {useEffect, useRef, useState} from 'react';
import type {FormEvent} from 'react';

import {prepareVoiceInput} from '@/features/voice/voice-session';
import type {VoiceInput} from '@/features/voice/voice-session';
import type {ShiftCommand} from '@/features/driver/api/driver-shift';
import type {DriverOrdersHandle} from './driver-orders-feed';
import {DriverVoicePanel} from './driver-voice-panel';
import {DriverOrdersFeed} from './driver-orders-feed';
import styles from './home-screen.module.css';

const endpoint = `${process.env.NEXT_PUBLIC_BUDDEE_BASE_PATH ?? ''}/api/driver/shift`;

const errorMessages: Record<number, string> = {
  400: 'Проверьте формат токена водителя.',
  401: 'Токен водителя не принят. Проверьте его и попробуйте снова.',
  409: 'Сервер отклонил команду смены.',
};

/** Lets a driver connect by token and choose a starting zone for the shift. */
export function DriverShiftPanel() {
  const [tokenInput, setTokenInput] = useState('');
  const [zoneInput, setZoneInput] = useState('');
  const [driverToken, setDriverToken] = useState('');
  const [active, setActive] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const [voiceInput, setVoiceInput] = useState<VoiceInput>();
  const connectingVoice = useRef<VoiceInput>(null);
  useEffect(() => () => connectingVoice.current?.close(), []);

  const requestPending = useRef(false);
  const orders = useRef<DriverOrdersHandle>(null);

  async function sendCommand(type: ShiftCommand, token: string, input?: VoiceInput) {
    if (requestPending.current) return 'Дождитесь завершения команды смены.';
    requestPending.current = true;
    setPending(true);
    setError('');

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({type, token}),
      });
      if (!response.ok) {
        if (type === 'shift.end' && response.status === 409) {
          const failure: unknown = await response.json().catch(() => undefined);
          if (
            typeof failure === 'object' &&
            failure !== null &&
            'code' in failure &&
            failure.code === 'driver_busy'
          ) {
            const message = 'Завершите назначенную поездку, чтобы закрыть смену.';
            setError(message);
            return message;
          }
        }
        if (response.status === 401) {
          setDriverToken('');
          setVoiceInput(undefined);
          setActive(false);
        }
        const message = errorMessages[response.status] ??
          'Нет связи с сервером. Попробуйте снова.';
        setError(message);
        return message;
      }

      const body: unknown = await response.json();
      if (
        typeof body !== 'object' ||
        body === null ||
        !('active' in body) ||
        typeof body.active !== 'boolean'
      ) {
        throw new Error('Invalid shift status');
      }

      if (input && connectingVoice.current === input) {
        connectingVoice.current = null;
        setVoiceInput(input);
      }
      setDriverToken(token);
      setTokenInput('');
      setActive(body.active);
      return body.active ? 'Смена активна.' : 'Смена закрыта.';
    } catch {
      const message = 'Не удалось получить статус смены. Попробуйте снова.';
      setError(message);
      return message;
    } finally {
      if (input && connectingVoice.current === input) {
        connectingVoice.current = null;
        input.close();
      }
      requestPending.current = false;
      setPending(false);
    }
  }

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const zone = zoneInput.trim();
    const zoneId = Number(zone);
    if (!/^\d+$/.test(zone) || !Number.isSafeInteger(zoneId) || zoneId < 1) {
      setError('Введите номер зоны целым числом больше нуля.');
      return;
    }

    setZoneInput(String(zoneId));
    if (requestPending.current) return;
    const input = prepareVoiceInput();
    connectingVoice.current = input;
    void sendCommand('shift.status', tokenInput.trim(), input);
  }

  function disconnect() {
    setDriverToken('');
    setVoiceInput(undefined);
    setZoneInput('');
    setActive(false);
    setError('');
  }

  return (
    <div className={styles.driverPanel} data-connected={driverToken !== ''}>
      <div className={styles.shiftColumn}>
        <section className={styles.shiftPanel} aria-labelledby="driver-shift-title">
          <h2 id="driver-shift-title">{driverToken ? 'Смена' : 'Подключение'}</h2>
          {driverToken ? (
            <>
              <p role="status" className={styles.shiftStatus} data-active={active}>
                {active ? 'Смена активна' : 'Смена закрыта'}
              </p>
              <p className={styles.zone}>
                Выбранная зона: <strong>{zoneInput}</strong>
              </p>
              {active ? (
                <button
                  type="button"
                  className={styles.endShiftButton}
                  disabled={pending}
                  onClick={() => void sendCommand('shift.end', driverToken)}
                >
                  {pending ? 'Закрываем смену…' : 'Закрыть смену'}
                </button>
              ) : (
                <button
                  type="button"
                  className={styles.primaryButton}
                  disabled={pending}
                  onClick={() => void sendCommand('shift.start', driverToken)}
                >
                  {pending ? 'Открываем смену…' : 'Начать смену'}
                </button>
              )}
              <button
                type="button"
                className={styles.secondaryButton}
                disabled={pending}
                onClick={disconnect}
              >
                Отключиться
              </button>
            </>
          ) : (
            <form onSubmit={connect}>
              <label htmlFor="driver-token">Токен водителя</label>
              <input
                id="driver-token"
                type="password"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                required
                disabled={pending}
                value={tokenInput}
                onChange={(event) => setTokenInput(event.target.value)}
              />
              <label htmlFor="starting-zone">Начальная зона (номер)</label>
              <input
                id="starting-zone"
                type="text"
                inputMode="numeric"
                required
                disabled={pending}
                value={zoneInput}
                onChange={(event) => setZoneInput(event.target.value)}
              />
              <button
                type="submit"
                className={styles.primaryButton}
                disabled={pending}
              >
                {pending ? 'Подключаемся…' : 'Подключиться'}
              </button>
            </form>
          )}
          {error && <p role="alert" className={styles.unavailable}>{error}</p>}
        </section>
        {driverToken && (
          <DriverVoicePanel
            key={driverToken}
            token={driverToken}
            initialInput={voiceInput}
            active={active}
            orders={orders}
            shift={(command) => sendCommand(command, driverToken)}
          />
        )}
      </div>
      {driverToken && (
        <DriverOrdersFeed
          voiceRef={orders}
          token={driverToken}
          driverZone={Number(zoneInput)}
          active={active}
        />
      )}
    </div>
  );
}
