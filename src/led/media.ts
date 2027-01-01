/* Visitor images and video for the wall. Files are read through object URLs and never leave
   the browser. Every URL made here is revoked when its media is replaced, cleared or disposed. */

const MB = 1024 * 1024;
export const IMAGE_MAX_BYTES = 20 * MB;
export const IMAGE_MAX_SIDE = 8192;
export const VIDEO_MAX_BYTES = 300 * MB;

const IMAGE_TYPES = /^image\/(png|jpeg|webp|gif|avif|bmp)$/i;
const IMAGE_NAMES = /\.(png|jpe?g|webp|gif|avif|bmp)$/i;
const VIDEO_TYPES = /^video\/(mp4|webm|ogg|quicktime)$/i;
const VIDEO_NAMES = /\.(mp4|m4v|webm|ogv|mov)$/i;

const megabytes = (bytes: number): string => `${Math.ceil(bytes / MB)} MB`;

/** Browsers leave `type` empty for files they do not recognise, so fall back on the extension. */
const matches = (file: File, types: RegExp, names: RegExp): boolean => (file.type ? types.test(file.type) : names.test(file.name));

export class Media {
  /** What the wall reports as loaded. The same object is updated in place. */
  readonly info: { kind: 'none' | 'image' | 'video'; name: string } = { kind: 'none', name: '' };
  image: HTMLImageElement | null = null;
  video: HTMLVideoElement | null = null;
  /** Goes up whenever the loaded media changes, so the wall knows to redraw. */
  version = 0;
  private url = '';
  private request = 0;   // the newest load wins; older ones still in flight are dropped

  async setImage(file: File): Promise<void> {
    if (!(file instanceof File)) throw new Error('No file was chosen.');
    if (!matches(file, IMAGE_TYPES, IMAGE_NAMES)) throw new Error('That file is not an image the wall can show. Choose a PNG, JPEG, WebP, GIF, AVIF or BMP.');
    if (file.size > IMAGE_MAX_BYTES) throw new Error(`That image is ${megabytes(file.size)}. The limit is ${megabytes(IMAGE_MAX_BYTES)}.`);
    const request = ++this.request;
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.decoding = 'async';
    image.src = url;
    try {
      await image.decode();
    } catch {
      URL.revokeObjectURL(url);
      throw new Error('The browser could not read that image.');
    }
    if (image.naturalWidth > IMAGE_MAX_SIDE || image.naturalHeight > IMAGE_MAX_SIDE || !image.naturalWidth || !image.naturalHeight) {
      URL.revokeObjectURL(url);
      throw new Error(`That image is ${image.naturalWidth} x ${image.naturalHeight} pixels. The limit is ${IMAGE_MAX_SIDE} on each side.`);
    }
    if (request !== this.request) { URL.revokeObjectURL(url); return; }
    this.release();
    this.image = image; this.url = url;
    this.info.kind = 'image'; this.info.name = file.name;
    this.version++;
  }

  async setVideo(file: File): Promise<void> {
    if (!(file instanceof File)) throw new Error('No file was chosen.');
    if (!matches(file, VIDEO_TYPES, VIDEO_NAMES)) throw new Error('That file is not a video the wall can play. Choose an MP4, WebM, Ogg or MOV.');
    if (file.size > VIDEO_MAX_BYTES) throw new Error(`That video is ${megabytes(file.size)}. The limit is ${megabytes(VIDEO_MAX_BYTES)}.`);
    const request = ++this.request;
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    // Always silent: the wall shows pictures only, and the visitor's audio comes from the decks.
    video.muted = true; video.defaultMuted = true; video.loop = true; video.playsInline = true; video.preload = 'auto';
    const drop = (): void => { video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url); };
    try {
      await new Promise<void>((resolve, reject) => {
        video.addEventListener('loadeddata', () => resolve(), { once: true });
        video.addEventListener('error', () => reject(new Error('unreadable')), { once: true });
        video.src = url;
      });
    } catch {
      drop();
      throw new Error('The browser could not play that video. MP4 (H.264) and WebM usually work.');
    }
    if (!video.videoWidth || !video.videoHeight) { drop(); throw new Error('That file has no picture to show.'); }
    if (request !== this.request) { drop(); return; }
    this.release();
    this.video = video; this.url = url;
    this.info.kind = 'video'; this.info.name = file.name;
    this.version++;
  }

  /** Run the video only while the wall is showing it. */
  run(playing: boolean): void {
    const video = this.video;
    if (!video || video.paused === !playing) return;
    if (playing) void video.play().catch(() => { /* the browser refused to start it; the first frame stays up */ });
    else video.pause();
  }

  clear(): void {
    this.request++;
    this.release();
    this.version++;
  }

  private release(): void {
    if (this.video) { this.video.pause(); this.video.removeAttribute('src'); this.video.load(); }
    if (this.image) this.image.removeAttribute('src');
    if (this.url) URL.revokeObjectURL(this.url);
    this.video = null; this.image = null; this.url = '';
    this.info.kind = 'none'; this.info.name = '';
  }
}
