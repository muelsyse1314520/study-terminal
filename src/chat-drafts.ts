export const QUESTION_LIMIT = 4000;
export function mergeQuestionSeed(previous: string, seed: string) {
  const joined = previous.trim() ? previous + "\n\n" + seed : seed;
  let question = joined.slice(0, QUESTION_LIMIT);
  if (/[\uD800-\uDBFF]$/.test(question)) question = question.slice(0, -1);
  return { question, truncated: question.length < joined.length };
}
