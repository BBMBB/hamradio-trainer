export const partNames = {
  V: 'Vorschriften',
  B: 'Betrieb',
  N: 'Technik N',
  E: 'Technik E',
  A: 'Technik A',
};
export const examSize = 25;
export const passScore = 19;
export const oralScore = 17;
export const minutes = { V: 45, B: 45, N: 45, E: 45, A: 60 };
export const classParts = {
  N: ['V', 'B', 'N'],
  E: ['V', 'B', 'N', 'E'],
  A: ['V', 'B', 'N', 'E', 'A'],
};
export function requiredParts(target, previous) {
  if (!Object.hasOwn(classParts, target)) return null;
  if (previous === '') return classParts[target];
  if (!Object.hasOwn(classParts, previous) || classParts[previous].length >= classParts[target].length) return null;
  return classParts[target].slice(classParts[previous].length);
}
