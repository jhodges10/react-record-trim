import type {
  AudioTrackInfo,
  DemuxedSample,
  Demuxer,
  MediaMetadata,
  VideoTrackInfo,
} from "../../types";
import { MP4Demuxer } from "./mp4-demuxer";
import { WebMDemuxer } from "./webm-demuxer";

export class MediaDemuxer implements Demuxer {
  #demuxer!: Demuxer;

  async init(
    source: string | Blob,
    options: { signal?: AbortSignal } = {},
  ): Promise<MediaMetadata> {
    let url: string;
    let contentType: string | null = null;

    if (source instanceof Blob) {
      contentType = source.type;
      url = URL.createObjectURL(source);
    } else if (source.startsWith("blob:")) {
      const response = await fetch(source);
      const blob = await response.blob();
      contentType = blob.type;
      url = source;
    } else {
      url = source;
      const response = await fetch(url, { method: "HEAD", ...options });
      contentType = response.headers.get("content-type");
    }

    const isWebM = contentType
      ? /video\/(webm|matroska)/.test(contentType)
      : false;
    this.#demuxer = isWebM ? new WebMDemuxer() : new MP4Demuxer();

    return this.#demuxer.init(url, options);
  }

  setExtractionOptions(
    track: VideoTrackInfo | AudioTrackInfo,
    onSample: (sample: DemuxedSample) => void,
    onDone: () => void,
  ): void {
    this.#demuxer.setExtractionOptions(track, onSample, onDone);
  }

  start(startTime?: number, endTime?: number): Promise<void> {
    return this.#demuxer.start(startTime, endTime);
  }

  stop(): void {
    this.#demuxer.stop();
  }
}
