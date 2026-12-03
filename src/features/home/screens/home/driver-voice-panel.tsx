'use client';

import {useEffect, useEffectEvent, useLayoutEffect, useRef, useState} from 'react';
import type {RefObject} from 'react';
import type {ShiftCommand} from '@/features/driver/api/driver-shift';
import {parseVoiceCommand} from '@/features/voice/commands';
import {voiceMark, voiceReport, voiceSpan} from '@/features/voice/metrics';
import {readSelection, saveSelection} from '@/features/voice/models';
import type {VoiceSelection} from '@/features/voice/models';
import {prepareVoiceInput, VoiceSession} from '@/features/voice/voice-session';
import type {ListeningStatus, VoiceInput, VoiceReply} from '@/features/voice/voice-session';
import type {DriverOrdersHandle, VoiceOffer} from './driver-orders-feed';
import styles from './home-screen.module.css';
import {VoiceModelSettings} from './voice-model-settings';

const basePath = process.env.NEXT_PUBLIC_BUDDEE_BASE_PATH ?? '';
const endpoint = `${basePath}/api/driver/assistant`;
const audioEndpoint = `${basePath}/api/driver/audio`;

const audioErrors: Record<string, string> = {
  audio_unsupported: 'Распознавание речи на сервере выключено.',
  audio_empty: 'Речь не найдена. Скажите «Бадди» и повторите запрос.',
  audio_busy: 'Сервер занят. Повторите запрос чуть позже.',
  audio_too_long: 'Запрос слишком длинный. Говорите короче.',
};

/** Sends a recording to the backend assistant; errors carry the backend code as the message. */
async function uploadRecording(driverId: string, body: Uint8Array): Promise<VoiceReply> {
  const query = new URLSearchParams({
    driverId, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  const response = await fetch(`${audioEndpoint}?${query}`, {
    method: 'POST',
    headers: {'Content-Type': 'application/octet-stream'},
    body: body as BodyInit,
  });
  const result: unknown = await response.json().catch(() => undefined);
  if (response.ok && typeof result === 'object' && result !== null &&
      'transcript' in result && typeof result.transcript === 'string' &&
      'text' in result && typeof result.text === 'string' &&
      'speak' in result && typeof result.speak === 'boolean') {
    return {transcript: result.transcript, text: result.text, speak: result.speak};
  }
  const code = typeof result === 'object' && result !== null && 'code' in result &&
    typeof result.code === 'string' ? result.code : 'unavailable';
  throw new Error(code);
}

type Confirmation =
  | {kind: 'start' | 'end'; message: string}
  | {kind: 'hide' | 'bid'; message: string; offer: VoiceOffer; price?: number};

type VoiceProps = {
  /** Driver announced by the simulator; the server signs the backend credentials. */
  driverId: string;
  active: boolean;
  initialInput?: VoiceInput;
  orders: RefObject<DriverOrdersHandle | null>;
  shift(command: ShiftCommand): Promise<string>;
};

function describe(offer: VoiceOffer) {
  return `Откуда: ${offer.pickup}. Куда: ${offer.destination}.`;
}

function available(orders: VoiceProps['orders'], offer: VoiceOffer) {
  return orders.current?.offers().some(({id, offerId}) =>
    id === offer.id && offerId === offer.offerId);
}

/** Records short commands and submits confirmed transcripts to the assistant. */
export function DriverVoicePanel(props: VoiceProps) {
  const {active, orders} = props;
  const latest = useRef(props);
  useLayoutEffect(() => { latest.current = props; }, [props]);
  const session = useRef<VoiceSession>(null);
  const operation = useRef<AbortController>(null);
  const selected = useRef<VoiceOffer>(null);
  const pending = useRef<Confirmation>(null);
  const lastSpeech = useRef('');
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [phase, setPhase] = useState<'working' | 'speaking'>();
  const [listening, setListening] = useState<ListeningStatus>();
  const [partial, setPartial] = useState('');
  const [paused, setPaused] = useState(false);
  const draft = useRef('');
  const initialInput = useRef(props.initialInput);
  const manuallyPaused = useRef(false);
  const voiceSnapshot = useRef<VoiceOffer[]>(null);
  const subscription = useRef({version: 0});
  const [percent, setPercent] = useState<number>();
  const [message, setMessage] = useState('');
  const [playbackFailed, setPlaybackFailed] = useState(false);
  const [canReplay, setCanReplay] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [heard, setHeard] = useState('');



  function setPending(value: Confirmation | null) {
    pending.current = value;
    setConfirmation(value);
  }

  useEffect(() => {
    const check = () => {
      if (selected.current && !available(orders, selected.current)) selected.current = null;
      const action = pending.current;
      if (action && 'offer' in action && !available(orders, action.offer)) {
        setPending(null);
        setMessage('Предложение уже недоступно.');
      }
    };
    const timer = setInterval(check, 250);
    return () => clearInterval(timer);
  }, [orders]);

  function engine() {
    return session.current ??= new VoiceSession(
      setPercent, (body) => uploadRecording(latest.current.driverId, body), readSelection(),
    );
  }

  function begin() {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setPercent(undefined);
    setPlaybackFailed(false);
    return controller;
  }

  function finish(controller: AbortController) {
    if (operation.current !== controller) return;
    operation.current = null;
    setPhase(undefined);
    setPercent(undefined);
  }

  async function announce(text: string, controller: AbortController, speak = true) {
    if (controller.signal.aborted) return;
    setMessage(text);
    if (speak) {
      lastSpeech.current = text;
      setCanReplay(true);
    }
    if (!speak) return;
    setPhase('speaking');
    setPercent(undefined);
    try {
      await engine().speak(text);
    } catch (error) {
      console.error('Speech playback failed', error);
      if (!controller.signal.aborted) setPlaybackFailed(true);
    }
  }

  async function confirm(controller: AbortController) {
    const action = pending.current;
    setPending(null);
    if (!action) return announce('Нет действия для подтверждения.', controller);
    setPhase('working');
    const current = latest.current;
    if ('offer' in action) {
      if (!current.active || !available(orders, action.offer)) {
        return announce('Предложение уже недоступно.', controller);
      }
      const result = await orders.current?.update(
        action.offer, action.kind === 'bid' ? 'accept' : 'hide', action.price,
      );
      return announce(result ?? 'Предложение уже недоступно.', controller);
    }
    const start = action.kind === 'start';
    if (current.active === start) {
      return announce(start ? 'Смена уже активна.' : 'Смена уже закрыта.', controller);
    }
    const result = await current.shift(start ? 'shift.start' : 'shift.end');
    return announce(result, controller);
  }

  async function runCommand(text: string, snapshot: VoiceOffer[], controller: AbortController) {
    const command = parseVoiceCommand(text);
    if (!command) {
      setMessage(`Команда не распознана. Услышали: «${text}».`);
      return;
    }
    if (command.kind === 'cancel') {
      setPending(null);
      return announce('Действие отменено.', controller);
    }
    if (command.kind === 'confirm') return confirm(controller);
    setPending(null);
    const current = latest.current;
    switch (command.kind) {
      case 'status':
        return announce(await current.shift('shift.status'), controller);
      case 'start':
      case 'end': {
        const start = command.kind === 'start';
        if (current.active === start) {
          return announce(start ? 'Смена уже активна.' : 'Смена уже закрыта.', controller);
        }
        const prompt = start ? 'Начать смену?' : 'Закрыть смену?';
        setPending({kind: command.kind, message: prompt});
        return announce(prompt, controller);
      }
      case 'refresh':
        orders.current?.refresh();
        return announce('Обновляем заказы.', controller);
      case 'first':
      case 'selectFirst':
      case 'select': {
        const offer = command.kind === 'select'
          ? snapshot.find(({number}) => number === command.value)
          : snapshot[0];
        if (!offer || !available(orders, offer)) {
          return announce('Предложение недоступно. Проверьте список заказов.', controller);
        }
        const selecting = command.kind !== 'first';
        if (selecting) selected.current = offer;
        const summary = `${describe(offer)} Цена пассажира — ${offer.offeredPrice} рублей.`;
        return announce(selecting ? `Заказ ${offer.number} выбран.` : summary, controller);
      }
      case 'takeNumber': {
        const offer = snapshot.find(({number}) => number === command.value);
        if (!current.active || !offer || !available(orders, offer)) {
          return announce('Предложение недоступно. Проверьте список заказов.', controller);
        }
        selected.current = offer;
        const text = `Принять ${offer.number}?`;
        setPending({kind: 'bid', offer, price: offer.offeredPrice, message: text});
        return announce(text, controller);
      }
      case 'take':
      case 'takeFirst':
      case 'bid':
      case 'hide': {
        const first = command.kind === 'takeFirst';
        const offer = first ? snapshot[0] : selected.current;
        if (!current.active || !offer || !available(orders, offer)) {
          return announce(first ? 'Первое предложение уже недоступно.' :
            'Сначала выберите доступный заказ по номеру.', controller);
        }
        const hide = command.kind === 'hide';
        const price = command.kind === 'bid' ? command.value : offer.offeredPrice;
        const prompt = hide ? 'Скрыть заказ?' : command.kind === 'bid'
          ? `Предложить ${price} рублей?`
          : `Принять ${offer.number}?`;
        // The order was already described when it was selected: voice the action only.
        const text = prompt;
        setPending(hide ? {kind: 'hide', offer, message: text} :
          {kind: 'bid', offer, price, message: text});
        return announce(text, controller);
      }
    }
  }

  function updateDraft(text: string) {
    draft.current = text;
    setTranscript(text);
    session.current?.setConfirmationOnly(Boolean(text.trim()));
  }

  function stopListening(keepContext = false, keepModels = false) {
    operation.current?.abort();
    operation.current = null;
    if (keepModels) session.current?.suspend(keepContext);
    else session.current?.close(keepContext);
    if (!keepContext && !keepModels) session.current = null;
    voiceSnapshot.current = null;
    setPhase(undefined);
    setListening(undefined);
    setPartial('');
    setPercent(undefined);
    setPending(null);
  }

  function cancel() {
    setPending(null);
    updateDraft('');
    setMessage('Действие отменено.');
  }

  async function handleReply({transcript: said, text, speak}: VoiceReply) {
    const controller = begin();
    if (!controller) return;
    setHeard(said);
    setPhase('working');
    try {
      orders.current?.refresh();
      void latest.current.shift('shift.status');
      await announce(text, controller, speak);
    } finally {
      finish(controller);
    }
  }

  async function handleSpeech(text: string) {
    const snapshot = voiceSnapshot.current ?? orders.current?.offers() ?? [];
    voiceSnapshot.current = null;
    const parsed = parseVoiceCommand(text);
    if (!parsed || operation.current) return;
    if (draft.current.trim()) {
      if (parsed.kind === 'confirm') await sendAssistant();
      if (parsed.kind === 'cancel') cancel();
      return;
    }
    if ((parsed.kind === 'confirm' || parsed.kind === 'cancel') && !pending.current) return;
    const controller = begin();
    if (!controller) return;
    try {
      await runCommand(text, snapshot, controller);
    } finally {
      finish(controller);
    }
  }

  function startListening(input: VoiceInput) {
    const voice = engine();
    const fail = (error: unknown) => {
      if (session.current !== voice) return;
      stopListening();
      manuallyPaused.current = true;
      setPaused(true);
      setMessage(error instanceof DOMException && error.name === 'NotAllowedError'
        ? 'Разрешите доступ к микрофону в настройках браузера.'
        : 'Микрофон или Vosk недоступны. Проверьте разрешения и подключение.');
    };
    voice.setConfirmationOnly(Boolean(draft.current.trim()));
    void voice.start(input, {
      status: setListening,
      partial(text) {
        if (text) voiceSnapshot.current ??= orders.current?.offers() ?? [];
        else voiceSnapshot.current = null;
        setPartial(text);
      },
      command: (text) => void handleSpeech(text),
      requestStarted() {
        voiceSnapshot.current = null;
        setHeard('');
        setPending(null);
        setMessage('');
        setAssistantOpen(true);
      },
      reply: handleReply,
      requestError: (reason) => setMessage(
        (reason && audioErrors[reason]) || 'Речь не распознана. Скажите «Бадди» и повторите запрос.',
      ),
      captureError: fail,
    }).catch(fail);
  }

  function changeModels(selection: VoiceSelection) {
    saveSelection(selection);
    const voice = session.current;
    if (!voice) return;
    voice.setModels(selection);
    // Listening restarts so that the new Vosk model loads.
    if (!manuallyPaused.current) {
      stopListening(true, true);
      startListening(prepareVoiceInput(false));
    }
  }

  const onVisibility = useEffectEvent(() => {
    if (document.hidden) {
      stopListening(!manuallyPaused.current, true);
    } else if (!manuallyPaused.current) {
      startListening(prepareVoiceInput(!session.current));
    }
  });

  useEffect(() => {
    const lifecycle = subscription.current;
    const version = ++lifecycle.version;
    let mounted = true;
    queueMicrotask(() => {
      if (!mounted) return;
      const input = initialInput.current;
      initialInput.current = undefined;
      if (input) {
        if (document.hidden) input.close();
        else startInitial(input);
      }
    });
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      mounted = false;
      queueMicrotask(() => {
        // A strict-mode remount can claim the input before discarding it.
        if (lifecycle.version === version) initialInput.current?.close();
      });
      document.removeEventListener('visibilitychange', onVisibility);
        operation.current?.abort();
      operation.current = null;
      session.current?.close();
      session.current = null;
    };
  }, []);

  const startInitial = useEffectEvent((input: VoiceInput) => startListening(input));

  function toggleListening() {
    manuallyPaused.current = !manuallyPaused.current;
    if (manuallyPaused.current) {
      stopListening(false, true);
      setPaused(true);
    } else {
      setPaused(false);
      setMessage('');
      startListening(prepareVoiceInput());
    }
  }

  async function sendAssistant() {
    const text = draft.current.trim();
    if (!text) return;
    const controller = begin();
    if (!controller) return;
    setPending(null);
    updateDraft('');
    session.current?.setConfirmationOnly(true);
    setPhase('working');
    setMessage('');
    // Text submission also provides a user gesture for the spoken response.
    void engine().unlock().catch(() => undefined);
    voiceMark('send');
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({driverId: latest.current.driverId, text, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone}),
        signal: controller.signal,
      });
      const result: unknown = await response.json();
      controller.signal.throwIfAborted();
      voiceSpan('Ответ помощника', 'send');
      const backend = /backend;dur=([\d.]+)/.exec(response.headers.get('Server-Timing') ?? '');
      if (backend) voiceReport('Бэкенд (WebSocket и LLM)', Number(backend[1]));
      if (response.ok && typeof result === 'object' && result !== null &&
          'text' in result && typeof result.text === 'string' &&
          'speak' in result && typeof result.speak === 'boolean') {
        orders.current?.refresh();
        void latest.current.shift('shift.status');
        await announce(result.text, controller, result.speak);
      } else {
        setMessage(response.status === 400 ? 'Водитель не определён. Дождитесь выбора смены.' :
          response.status === 401 ? 'Водитель не принят сервером.' :
          response.status === 409 ? 'Помощник отклонил запрос. Проверьте, включён ли языковой режим.' :
            'Помощник недоступен. Проверьте связь и состояние смены.');
      }
    } catch {
      if (!controller.signal.aborted) setMessage('Ответ помощника не получен. Проверьте состояние смены и заказов.');
    } finally {
      if (!controller.signal.aborted) session.current?.setConfirmationOnly(Boolean(draft.current.trim()));
      finish(controller);
    }
  }

  async function runButton(action: (controller: AbortController) => Promise<void>) {
    const controller = begin();
    if (!controller) return;
    try {
      void engine().unlock().catch(() => undefined);
      await action(controller);
    } finally {
      finish(controller);
    }
  }

  return (
    <section className={`${styles.shiftPanel} ${styles.voicePanel}`} aria-labelledby="driver-voice-title">
      <h2 id="driver-voice-title">Голосовое управление</h2>
      <div className={styles.voiceActions}>
        <button type="button" onClick={toggleListening}>
          {paused ? 'Возобновить прослушивание' : 'Приостановить прослушивание'}
        </button>
        {(confirmation || transcript.trim()) && !phase &&
          <button type="button" onClick={cancel}>Отмена</button>}
      </div>
      <p role="status">{
        phase === 'working' ? 'Обрабатываем запрос…' :
          phase === 'speaking' ? 'Озвучиваем ответ…' :
            listening === 'recording' ? 'Слушаем запрос…' :
              listening === 'recognizing' ? 'Распознаём запрос…' :
                listening === 'loading' ? 'Подключаем микрофон и Vosk…' :
                  listening === 'listening' ? 'Микрофон включён. Скажите «Бадди», чтобы задать вопрос.' :
                    'Прослушивание выключено.'
      }</p>
      {listening === 'listening' && partial && !phase && <p>{partial}</p>}
      {listening === 'listening' && transcript.trim() && !phase &&
        <p>Скажите «да» для отправки или «нет» для отмены.</p>}
      {(listening === 'loading' || phase === 'speaking') && (
        <progress aria-label="Подготовка голосовой модели" max={100} value={percent} />
      )}
      {heard && <p>Вы сказали: «{heard}».</p>}
      {message && <p role="status">{message}</p>}
      {confirmation && (
        <div className={styles.voiceActions}>
          {message !== confirmation.message && <p>{confirmation.message}</p>}
          {listening === 'listening' && !phase && <p>Скажите «да» или «нет».</p>}
          <button type="button" disabled={!!phase} onClick={() => void runButton(confirm)}>
            Подтвердить действие
          </button>
        </div>
      )}
      {playbackFailed && <p role="status">Звук прерван. Нажмите «Повторить озвучку».</p>}
      {canReplay && (
        <button type="button" disabled={!!phase}
          onClick={() => void runButton(async (controller) => {
            await engine().unlock().catch(() => undefined);
            await announce(lastSpeech.current, controller);
          })}>
          Повторить озвучку
        </button>
      )}
      <details open={assistantOpen || undefined} onToggle={(event) => setAssistantOpen(event.currentTarget.open)}>
        <summary>Текстовый запрос помощнику</summary>
        <form onSubmit={(event) => { event.preventDefault(); void sendAssistant(); }}>
          <label htmlFor="assistant-transcript">Запрос</label>
          <textarea id="assistant-transcript" rows={3} maxLength={500}
            value={transcript}
            onChange={(event) => updateDraft(event.target.value)} />
          <button type="submit" className={styles.primaryButton} disabled={!!phase || !transcript.trim()}>
            Отправить
          </button>
        </form>
      </details>
      <details>
        <summary>Модели распознавания и озвучки</summary>
        <VoiceModelSettings disabled={!!phase} onChange={changeModels} />
      </details>
      <details>
        <summary>Команды</summary>
        <ul>
          <li>«Начать смену», «Закрыть смену», «Статус смены»</li>
          {active && <>
            <li>«Обновить заказы», «Прочитай первый заказ»</li>
            <li>«Выбери первый заказ», «Выбери второй заказ»</li>
            <li>«Скрыть выбранный заказ»</li>
            <li>«Взять заказ», «Прими первый заказ»</li>
            <li>«Предложи пятьсот рублей»</li>
          </>}
          <li>«Бадди, сколько я заработал за смену?»</li>
          <li>«Да» или «Подтверждаю», «Нет» или «Отмена»</li>
        </ul>
      </details>
    </section>
  );
}
