export const cases = ['still','move','repeat','editor','orbit','auto','cut','autoCut'];

export function plan(smoke) {
  const trials = [];
  for (const timed of [false,true]) {
    for (const mode of timed ? cases : cases.slice(0,5)) trials.push({ mode, timed });
  }
  return smoke ? trials : [...trials,...trials.toReversed()];
}
