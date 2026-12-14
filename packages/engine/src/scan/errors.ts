export class OutputRefusedError extends Error {
  readonly code = 'OUTPUT_REFUSED' as const
  readonly exitCode = 2
  constructor(message: string) {
    super(message)
    this.name = 'OutputRefusedError'
  }
}

export class InterruptedError extends Error {
  readonly code = 'INTERRUPTED' as const
  readonly exitCode = 130
  constructor() {
    super('scan interrupted')
    this.name = 'InterruptedError'
  }
}
