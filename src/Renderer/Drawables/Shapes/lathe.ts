import { defaultLatheDefinition, toRevolutionProfile, type LatheDefinition } from './LatheDefinition';
import { revolve } from './revolve';

export function lathe(input: Readonly<LatheDefinition> = defaultLatheDefinition) {
  return revolve(toRevolutionProfile(input.profile), input);
}
