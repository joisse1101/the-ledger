export type BarLevel = 'ok' | 'warn' | 'bad'

const WARN_FROM = 70
const BAD_FROM = 90
const RESET_AFTER_MS = 2 * 60 * 60 * 1000

/** The joke messages shown under "Limit resets", in the canvas's order. */
export const QUIPS: readonly string[] = [
  'No resets left. The well is dry, the limit is real, and the coffee is cold.',
  'Zero resets. Bold of you to check twice.',
  'Resets: 0. Go touch grass until Sunday 8:00 AM.',
  'The reset fairy has left the building. Please enjoy the bar.',
  'Out of resets. Not out of ideas, hopefully.',
  'Nothing left to reset but your expectations.',
  'Your limit is not a suggestion. Your limit is a lifestyle.',
  'Out of resets, but look at that gorgeous bar chart.',
  'Reset requests are handled by one very tired hamster. He said no.',
  'Hustle detected. Resets not detected.',
  'Break glass in case of reset. The glass is also out.',
  'Stare at the bar harder. Nothing happens, but you will feel something.',
  'The bar is full because you are. Great work, champ.',
  'Have you tried being less productive? Asking for a friend.',
  'Sunday 8:00 AM is the new Monday. Hold on.',
]

/** Blue below 70%, amber from 70%, red from 90%. */
export function barLevel(percent: number): BarLevel {
  if (percent >= BAD_FROM) return 'bad'
  if (percent >= WARN_FROM) return 'warn'
  return 'ok'
}

/** "Resets at h:mm AM/PM": the time two hours after `now` (a ms timestamp or a Date), in local time. */
export function resetLabel(now: number | Date): string {
  const reset = new Date(new Date(now).getTime() + RESET_AFTER_MS)
  // Newer ICU puts a narrow no-break space before AM/PM; keep a plain one so the text is stable.
  const time = reset.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s/gu, ' ')
  return `Resets at ${time}`
}

/**
 * The index of the next quip: `random` (in [0, 1)) picks among the quips other than `previous`,
 * so it never repeats while there is more than one. `previous` is -1 (or out of range) for the first pick.
 */
export function pickQuip(previous: number, random: number): number {
  const hasPrevious = previous >= 0 && previous < QUIPS.length
  const choices = hasPrevious ? QUIPS.length - 1 : QUIPS.length
  const pick = Math.min(choices - 1, Math.floor(random * choices))
  return hasPrevious && pick >= previous ? pick + 1 : pick
}
