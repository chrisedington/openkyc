/** "1 case", "3 cases". */
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
