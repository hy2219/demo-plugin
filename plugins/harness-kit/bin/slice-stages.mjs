export const STAGES = {
  1: 'align',
  2: 'one-test',
  4: 'implement',
  5: 'review',
  6: 'refactor-tests',
  7: 'refactor-code',
  8: 'slice-tidy',
  9: 'acceptance',
  10: 'drift',
}
export const ORDER = [1, 2, 4, 5, 6, 7, 8, 9, 10]
export const CYCLE_STAGES = [2, 4, 5, 6, 7]
export const FAILING_TEST_STAGES = [2, 4]
export const VERDICTS = ['PASS', 'NEEDS_FIX', 'CANNOT_JUDGE']
export const FIX_STAGE_FOR_REVIEW = { 5: 4 }

export class SliceError extends Error {
  constructor(message, exitCode = 2) {
    super(message)
    this.exitCode = exitCode
  }
}
