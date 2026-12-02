import {isDriverBid} from '@/features/driver/api/driver-orders';

const phrases = {
  'начать смену': 'start',
  'закрыть смену': 'end',
  'статус смены': 'status',
  'обновить заказы': 'refresh',
  'прочитай первый заказ': 'first',
  'скрыть выбранный заказ': 'hide',
  'подтверждаю': 'confirm',
  'отмена': 'cancel',
} as const;

const units = [
  '', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь',
  'восемь', 'девять', 'десять', 'одиннадцать', 'двенадцать',
  'тринадцать', 'четырнадцать', 'пятнадцать', 'шестнадцать',
  'семнадцать', 'восемнадцать', 'девятнадцать',
];
const tens = [
  '', '', 'двадцать', 'тридцать', 'сорок', 'пятьдесят', 'шестьдесят',
  'семьдесят', 'восемьдесят', 'девяносто',
];
const hundreds = [
  '', 'сто', 'двести', 'триста', 'четыреста', 'пятьсот', 'шестьсот',
  'семьсот', 'восемьсот', 'девятьсот',
];
const numberWords = new Map([
  ...units.map((word, index) => [word, index] as const),
  ...tens.slice(2).map((word, index) => [word, (index + 2) * 10] as const),
  ...hundreds.slice(1).map((word, index) => [word, (index + 1) * 100] as const),
  ['одна', 1], ['две', 2],
]);

// Vosk uses these entries to build a small language model. The parser still
// requires a complete command and rejects results containing [unk].
const spokenNumbers = Array.from(numberWords.keys()).filter(Boolean);
export const commandGrammar = JSON.stringify([
  ...Object.keys(phrases),
  ...spokenNumbers.map((word) => `выбери заказ номер ${word}`),
  ...spokenNumbers.map((word) => `предложить ${word} рублей`),
  'предложить один рубль', 'предложить два рубля',
  'предложить три рубля', 'предложить четыре рубля',
  'тысяча', 'одна тысяча', 'две тысячи', 'пять тысяч',
  'бадди', 'бади', 'бадди [unk]', 'бади [unk]', '[unk]',
]);

function readGroup(words: string[]) {
  let result = 0;
  let previous = 1000;
  for (const word of words) {
    const value = numberWords.get(word);
    if (!value || (previous < 20 ||
        (previous < 100 && value >= 10) || (previous < 1000 && value >= 100))) {
      return undefined;
    }
    result += value;
    previous = value;
  }
  return result;
}

function readNumber(text: string) {
  if (/^\d+$/.test(text)) return Number(text);
  const groups = text.split(/(?:^| )тысяч(?:а|и)?(?: |$)/);
  if (groups.length === 1) return readGroup(groups[0].split(' '));
  if (groups.length !== 2) return undefined;
  const thousands = groups[0] ? readGroup(groups[0].split(' ')) : 1;
  const rest = groups[1] ? readGroup(groups[1].split(' ')) : 0;
  if (thousands !== undefined && rest !== undefined) {
    return thousands * 1000 + rest;
  }
}

type PhraseKind = (typeof phrases)[keyof typeof phrases];

export type VoiceCommand =
  | {[Kind in PhraseKind]: {kind: Kind}}[PhraseKind]
  | {kind: 'select'; value: number}
  | {kind: 'bid'; value: number};

/** Recognizes only complete, explicitly supported command phrases. */
export function parseVoiceCommand(text: string): VoiceCommand | undefined {
  const phrase = text.toLowerCase().trim().replace(/\s+/g, ' ');
  const kind = Object.entries(phrases).find(([key]) => key === phrase)?.[1];
  if (kind) return {kind};
  const selection = /^выбери заказ номер (.+)$/.exec(phrase);
  const bid = /^предложить (.+) (?:рубль|рубля|рублей)$/.exec(phrase);
  const match = selection ?? bid;
  if (!match) return undefined;
  const value = readNumber(match[1]);
  if (!isDriverBid(value)) return undefined;
  return {kind: selection ? 'select' : 'bid', value};
}

export const confirmationGrammar = JSON.stringify(['подтверждаю', 'отмена', '[unk]']);

// The Russian Vosk vocabulary spells the brand using Cyrillic.
const wakePrefix = /^[«"“]?(?:buddee|buddy|бадди|бади|будди)(?=$|[\s.,!?;:…»"”–—-])[\s.,!?;:…»"”–—-]*/iu;

export function startsWithWakeWord(text: string) {
  return wakePrefix.test(text.trim());
}

export function stripWakeWord(text: string) {
  return text.trim().replace(wakePrefix, '').trim();
}
