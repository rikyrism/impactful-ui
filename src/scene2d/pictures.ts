import type { IuiGroupState, IuiImageSource, IuiSurface } from "./surface.ts";

/** Loads pictures that are given by address, each one once. */
export class PictureStore {
  readonly #known = new Map<string, { image: HTMLImageElement; done: Promise<void> }>();
  readonly #onLoad: () => void;
  readonly #shared: boolean;

  /** `shared` asks other sites for permission to read the pixels, which WebGL insists on. */
  constructor(onLoad: () => void, shared = false) {
    this.#onLoad = onLoad;
    this.#shared = shared;
  }

  /** The picture, or `null` as long as it is not there. */
  get(address: string): HTMLImageElement | null {
    if (address === "" || typeof Image === "undefined") return null;
    let entry = this.#known.get(address);
    if (!entry) {
      const image = new Image();
      if (this.#shared && !/^\s*(?:data|blob):/i.test(address)) image.crossOrigin = "anonymous";
      const done = new Promise<void>((resolve) => {
        image.onload = () => {
          resolve();
          this.#onLoad();
        };
        image.onerror = () => resolve();
      });
      image.src = address;
      this.#known.set(address, (entry = { image, done }));
    }
    const { image } = entry;
    return image.complete && image.naturalWidth > 0 ? image : null;
  }

  /** Settles once nothing is on its way any more. Pictures that cannot be loaded count as done. */
  async settled(): Promise<void> {
    await Promise.all([...this.#known.values()].map(({ done }) => done));
  }
}

/** Paints nothing, but comes across every picture. */
export class PictureFinder implements IuiSurface {
  readonly #found: (source: IuiImageSource) => void;

  constructor(found: (source: IuiImageSource) => void) {
    this.#found = found;
  }

  push({ mask }: IuiGroupState): void {
    mask?.draw(this);
  }
  pop(): void {}
  fill(): void {}
  stroke(): void {}
  text(): void {}
  image(source: IuiImageSource): void {
    this.#found(source);
  }
}
