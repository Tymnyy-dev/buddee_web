import {isDriverBid} from '@/features/driver/api/driver-orders';

const confirmationPhrases = {
  'да': 'confirm',
  'нет': 'cancel',
  'подтверждаю': 'confirm',
  'подтверди': 'confirm',
  'отмена': 'cancel',
  'отмени': 'cancel',
  'не подтверждаю': 'cancel',
  'не отправляй': 'cancel',
} as const;

const phrases = {
  'начать смену': 'start',
  'начни смену': 'start',
  'открой смену': 'start',
  'закрыть смену': 'end',
  'закрой смену': 'end',
  'заверши смену': 'end',
  'статус смены': 'status',
  'смена активна': 'status',
  'проверь статус смены': 'status',
  'обновить заказы': 'refresh',
  'обнови заказы': 'refresh',
  'обнови список заказов': 'refresh',
  'прочитай первый заказ': 'first',
  'озвучь первый заказ': 'first',
  'расскажи про первый заказ': 'first',
  'покажи первый заказ': 'first',
  'выбери первый заказ': 'selectFirst',
  'выбрать первый заказ': 'selectFirst',
  'взять заказ': 'take',
  'возьми заказ': 'take',
  'прими заказ': 'take',
  'прими выбранный заказ': 'take',
  'взять первый заказ': 'takeFirst',
  'возьми первый заказ': 'takeFirst',
  'прими первый заказ': 'takeFirst',
  'скрыть выбранный заказ': 'hide',
  'скрой выбранный заказ': 'hide',
  'скрой заказ': 'hide',
  'не бери заказ': 'cancel',
  'не бери первый заказ': 'cancel',
  ...confirmationPhrases,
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

const selectionPrefixes = ['выбери заказ номер', 'выбрать заказ номер', 'выбери заказ'];
const takePrefixes = [
  'прими заказ номер', 'возьми заказ номер', 'взять заказ номер',
  'прими заказ', 'возьми заказ', 'взять заказ',
];
const ordinalWords = new Map([
  ['второй', 2], ['третий', 3], ['четвёртый', 4], ['четвертый', 4], ['пятый', 5],
]);
const ordinalTakes = new Map<string, number>(['прими', 'возьми'].flatMap((verb) =>
  [...ordinalWords].map(([word, value]): [string, number] => [`${verb} ${word} заказ`, value])));
const bidPrefixes = ['предложить', 'предложи', 'ставь', 'поставь'];
const ordinalSelections = new Map([
  ['выбери второй заказ', 2],
  ['выбери третий заказ', 3],
  ['выбери четвёртый заказ', 4],
  ['выбери четвертый заказ', 4],
  ['выбери пятый заказ', 5],
]);

// Vosk uses these entries to build a small language model. The parser still
// requires a complete command and rejects results containing [unk].
const spokenNumbers = Array.from(numberWords.keys()).filter(Boolean);
export const commandGrammar = JSON.stringify([
  ...Object.keys(phrases),
  ...ordinalSelections.keys(),
  ...ordinalTakes.keys(),
  ...takePrefixes.flatMap((prefix) => spokenNumbers.map((word) => `${prefix} ${word}`)),
  ...selectionPrefixes.flatMap((prefix) => spokenNumbers.map((word) => `${prefix} ${word}`)),
  ...bidPrefixes.flatMap((prefix) => [
    ...spokenNumbers.map((word) => `${prefix} ${word}`),
    ...spokenNumbers.map((word) => `${prefix} ${word} рублей`),
    ...['один рубль', 'два рубля', 'три рубля', 'четыре рубля']
      .map((amount) => `${prefix} ${amount}`),
  ]),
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
  | {kind: 'takeNumber'; value: number}
  | {kind: 'bid'; value: number};

/** Recognizes only complete, explicitly supported command phrases. */
export function parseVoiceCommand(text: string): VoiceCommand | undefined {
  const phrase = text.toLowerCase().trim().replace(/\s+/g, ' ');
  const kind = Object.entries(phrases).find(([key]) => key === phrase)?.[1];
  if (kind) return {kind};
  const ordinal = ordinalSelections.get(phrase);
  if (ordinal !== undefined) return {kind: 'select', value: ordinal};
  const ordinalTake = ordinalTakes.get(phrase);
  if (ordinalTake !== undefined) return {kind: 'takeNumber', value: ordinalTake};
  const take = takePrefixes.find((prefix) => phrase.startsWith(prefix + ' '));
  if (take) {
    const value = readNumber(phrase.slice(take.length + 1));
    return isDriverBid(value) ? {kind: 'takeNumber', value} : undefined;
  }
  const selection = selectionPrefixes.find((prefix) => phrase.startsWith(prefix + ' '));
  if (selection) {
    const value = readNumber(phrase.slice(selection.length + 1));
    return isDriverBid(value) ? {kind: 'select', value} : undefined;
  }
  const bid = bidPrefixes.find((prefix) => phrase.startsWith(prefix + ' '));
  const amount = bid && /^(.+?)(?: (?:рубль|рубля|рублей))?$/.exec(phrase.slice(bid.length + 1));
  if (!amount) return undefined;
  const value = readNumber(amount[1]);
  return isDriverBid(value) ? {kind: 'bid', value} : undefined;
}

export const confirmationGrammar = JSON.stringify([...Object.keys(confirmationPhrases), '[unk]']);

// The Russian Vosk vocabulary spells the brand using Cyrillic.
const wakePrefix = /^[«"“]?(?:buddee|buddy|бадди|бади|будди)(?=$|[\s.,!?;:…»"”–—-])[\s.,!?;:…»"”–—-]*/iu;

export function startsWithWakeWord(text: string) {
  return wakePrefix.test(text.trim());
}

export function stripWakeWord(text: string) {
  return text.trim().replace(wakePrefix, '').trim();
}
