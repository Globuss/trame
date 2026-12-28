declare module 'saxen' {
  export class Parser {
    on(
      event: 'openTag',
      callback: (
        name: string,
        attrs: () => Record<string, string>,
        decode: (s: string) => string,
      ) => void,
    ): void
    on(event: 'closeTag' | 'text' | 'cdata', callback: (text: string) => void): void
    on(event: 'error', callback: (error: Error) => void): void
    parse(xml: string): void
  }
}
