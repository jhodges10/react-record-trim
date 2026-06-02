declare module "mp4box" {
  export function createFile(): MP4File;

  export class DataStream {
    constructor(
      buffer: ArrayBuffer | undefined,
      offset: number,
      endian: boolean,
    );
    buffer: ArrayBuffer;
    static BIG_ENDIAN: boolean;
  }

  interface MP4File {
    appendBuffer(buffer: ArrayBuffer): void;
    start(): void;
    stop(): void;
    setExtractionOptions(trackId: number, user: unknown): void;
    getTrackById(id: number): unknown;
    onReady: ((info: unknown) => void) | null;
    onError: ((error: unknown) => void) | null;
    onSamples:
      | ((trackId: number, user: unknown, samples: unknown[]) => void)
      | null;
  }
}
