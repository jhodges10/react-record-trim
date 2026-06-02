import * as mp4box from "mp4box";
import type {
  AudioTrackInfo,
  DemuxedSample,
  Demuxer,
  MediaMetadata,
  VideoTrackInfo,
} from "../../types";
import { createDeferred } from "../utils";

// mp4box types are incomplete — augment with what we actually use
interface MP4Track {
  id: number;
  codec: string;
  duration: number;
  samples_duration: number;
  timescale: number;
  nb_samples: number;
  video?: { width: number; height: number };
  audio?: { sample_rate: number; channel_count: number };
  type: string;
}

interface MP4Info {
  duration: number;
  timescale: number;
  videoTracks: MP4Track[];
  audioTracks: MP4Track[];
}

interface MP4Sample {
  data: ArrayBuffer;
  is_sync: boolean;
  cts: number;
  duration: number;
  timescale: number;
}

interface ExtractionUser {
  track: VideoTrackInfo | AudioTrackInfo;
  onSample: (sample: DemuxedSample) => void;
  onDone?: () => void;
  isEnded: boolean;
  resolve: () => void;
  reject: (reason?: unknown) => void;
}

export class MP4Demuxer implements Demuxer {
  #file = mp4box.createFile();
  #reader: Promise<void> | undefined;
  #extractors: {
    track: VideoTrackInfo | AudioTrackInfo;
    onSample: (sample: DemuxedSample) => void;
    onDone?: () => void;
  }[] = [];
  #abortController = new AbortController();

  async init(
    url: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<MediaMetadata> {
    options.signal?.addEventListener(
      "abort",
      () => this.#abortController.abort(),
      { once: true },
    );

    const response = await fetch(url, {
      signal: this.#abortController.signal,
    });
    if (!response.ok || !response.body) {
      throw new Error(`Failed to fetch "${url}"`);
    }

    const stream = response.body;
    let offset = 0;

    return new Promise<MediaMetadata>((resolve, reject) => {
      (this.#file as unknown as { onReady: (info: MP4Info) => void }).onReady =
        (info: MP4Info) => resolve(this.#parseMetadata(info));
      (this.#file as unknown as { onError: (e: unknown) => void }).onError =
        reject;

      this.#reader = stream
        .pipeTo(
          new WritableStream({
            write: (chunk: Uint8Array) => {
              const buffer = chunk.buffer as ArrayBuffer & {
                fileStart: number;
              };
              buffer.fileStart = offset;
              offset += buffer.byteLength;
              this.#file.appendBuffer(buffer);
            },
          }),
        )
        .catch(() => {
          /* abort expected */
        });
    });
  }

  #parseMetadata(info: MP4Info): MediaMetadata {
    const videoTrack = info.videoTracks[0];
    const audioTrack = info.audioTracks[0];

    return {
      type: "mp4",
      duration: info.duration / info.timescale,
      video: videoTrack ? this.#parseVideoTrack(videoTrack) : undefined,
      audio: audioTrack ? this.#parseAudioTrack(audioTrack) : undefined,
    };
  }

  #parseVideoTrack(track: MP4Track): VideoTrackInfo {
    const { codec, nb_samples, samples_duration, timescale } = track;
    const { width, height } = track.video ?? { width: 0, height: 0 };
    const fps = nb_samples / (samples_duration / timescale);

    const trak = (
      this.#file as unknown as {
        getTrackById: (id: number) => {
          mdia: {
            minf: {
              stbl: {
                stsd: {
                  entries: Record<string, unknown>[];
                };
              };
            };
          };
        };
      }
    ).getTrackById(track.id);

    let description: Uint8Array | undefined;
    for (const entry of trak.mdia.minf.stbl.stsd.entries) {
      const config = (entry.avcC ?? entry.hvcC ?? entry.vpcC ?? entry.av1C) as
        | {
            hdr_size: number;
            write: (stream: { buffer: ArrayBuffer }) => void;
          }
        | undefined;
      if (config) {
        const DS = mp4box.DataStream;
        const stream = new DS(
          undefined,
          0,
          (DS as unknown as { BIG_ENDIAN: boolean }).BIG_ENDIAN,
        );
        config.write(stream);
        description = new Uint8Array(
          (stream as unknown as { buffer: ArrayBuffer }).buffer,
          config.hdr_size,
        );
        break;
      }
    }

    return {
      id: track.id,
      type: "video",
      codec: codec.startsWith("vp08") ? "vp8" : codec,
      duration: track.duration / timescale,
      fps,
      codedWidth: width,
      codedHeight: height,
      description,
      track,
    };
  }

  #parseAudioTrack(track: MP4Track): AudioTrackInfo {
    const { codec, duration, timescale } = track;
    const { sample_rate, channel_count } = track.audio ?? {
      sample_rate: 44100,
      channel_count: 2,
    };
    return {
      id: track.id,
      type: "audio",
      codec,
      duration: duration / timescale,
      sampleRate: sample_rate,
      numberOfChannels: channel_count,
      track,
    };
  }

  setExtractionOptions(
    track: VideoTrackInfo | AudioTrackInfo,
    onSample: (sample: DemuxedSample) => void,
    onDone: () => void,
  ): void {
    this.#extractors.push({ track, onSample, onDone });
  }

  async start(_startTime = 0, endTime?: number): Promise<void> {
    const promises: Promise<void>[] = [];

    for (const { track, onSample, onDone } of this.#extractors) {
      const { promise, resolve, reject } = createDeferred<void>();
      promises.push(promise);

      (
        this.#file as unknown as {
          setExtractionOptions: (id: number, user: ExtractionUser) => void;
        }
      ).setExtractionOptions(track.id, {
        track,
        onSample,
        onDone,
        isEnded: false,
        resolve,
        reject,
      });
    }

    (
      this.#file as unknown as {
        onSamples: (
          trackId: number,
          user: ExtractionUser,
          samples: MP4Sample[],
        ) => void;
      }
    ).onSamples = (
      _trackId: number,
      user: ExtractionUser,
      samples: MP4Sample[],
    ) => {
      if (user.isEnded) return;

      try {
        for (const sample of samples) {
          const timestamp = sample.cts / sample.timescale;
          const chunk: DemuxedSample = {
            data: new Uint8Array(sample.data),
            type: sample.is_sync ? "key" : "delta",
            timestamp: timestamp * 1e6,
            duration: (sample.duration / sample.timescale) * 1e6,
            mediaType: user.track.type,
          };

          user.onSample(chunk);

          if (endTime !== undefined && timestamp >= endTime && sample.is_sync) {
            user.isEnded = true;
            break;
          }
        }

        if (user.isEnded) {
          user.onDone?.();
          user.resolve();
        }
      } catch (e) {
        user.isEnded = true;
        user.reject(e);
      }
    };

    await new Promise<void>((resolve, reject) => {
      this.#reader?.catch(reject);
      (this.#file as unknown as { onError: (e: unknown) => void }).onError =
        reject;
      this.#file.start();
      Promise.all(promises)
        .then(() => resolve())
        .catch(reject);
    }).finally(() => this.stop());
  }

  stop(): void {
    this.#file.stop();
    this.#abortController.abort("stopped");
  }
}
