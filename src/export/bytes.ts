/** Growing byte buffer, little endian. */
export class ByteWriter {
  #data = new Uint8Array(1024);
  #size = 0;

  get size(): number {
    return this.#size;
  }

  byte(value: number): void {
    this.#reserve(1);
    this.#data[this.#size++] = value;
  }

  short(value: number): void {
    this.byte(value & 255);
    this.byte((value >> 8) & 255);
  }

  bytes(values: ArrayLike<number>): void {
    this.#reserve(values.length);
    this.#data.set(values, this.#size);
    this.#size += values.length;
  }

  ascii(text: string): void {
    this.bytes(Array.from(text, (letter) => letter.charCodeAt(0)));
  }

  finish(): Uint8Array {
    return this.#data.slice(0, this.#size);
  }

  #reserve(extra: number): void {
    if (this.#size + extra <= this.#data.length) return;
    const larger = new Uint8Array(Math.max(this.#size + extra, this.#data.length * 2));
    larger.set(this.#data.subarray(0, this.#size));
    this.#data = larger;
  }
}
