
export const U8_MAX = 255

export const U16_MAX = 65535
export const I16_MAX = 32767

export class ByteBuffer {
    private position: number = 0
    private limit: number = 0
    private littleEndian: boolean
    private buffer: Uint8Array
    private readonly view: DataView

    constructor(length?: number, littleEndian?: boolean)
    constructor(buffer: Uint8Array, littleEndian?: boolean)
    constructor(value?: number | Uint8Array, littleEndian?: boolean) {
        this.littleEndian = littleEndian ?? false

        if (value instanceof Uint8Array) {
            this.buffer = value
            this.limit = value.length
        } else {
            this.buffer = new Uint8Array(value ?? 0)
            this.limit = value ?? 0
        }
        this.view = new DataView(this.buffer.buffer, this.buffer.byteOffset, this.buffer.byteLength)
    }

    private readOffset(length: number): number {
        const offset = this.position
        if (!Number.isSafeInteger(length) || length < 0 || length > this.limit - offset) {
            throw new RangeError("failed to read over the limit")
        }
        this.position += length
        return offset
    }

    private reserve(length: number, index?: number): number {
        const position = index ?? this.position
        const end = position + length
        if (end > this.buffer.length || (index != null && (!Number.isSafeInteger(index) || index < 0))) {
            throw new RangeError("failed to write over the capacity")
        }
        if (end > this.limit) this.limit = end
        if (index == null) this.position = end
        return position
    }

    putU8Array(data: Uint8Array, index?: number) {
        this.buffer.set(data, this.reserve(data.byteLength, index))
    }
    putU16Array(data: Uint16Array, index?: number) {
        const offset = this.reserve(data.byteLength, index)
        for (let i = 0; i < data.length; i++) {
            this.view.setUint16(offset + i * 2, data[i], this.littleEndian)
        }
    }
    putU32Array(data: Uint32Array, index?: number) {
        const offset = this.reserve(data.byteLength, index)
        for (let i = 0; i < data.length; i++) {
            this.view.setUint32(offset + i * 4, data[i], this.littleEndian)
        }
    }

    putU8(data: number, index?: number) {
        const offset = this.reserve(1, index)
        this.view.setUint8(offset, data)
    }
    putBool(data: boolean) {
        this.putU8(data ? 1 : 0)
    }

    putI8(data: number, index?: number) {
        const offset = this.reserve(1, index)
        this.view.setInt8(offset, data)
    }

    putU16(data: number, index?: number) {
        const offset = this.reserve(2, index)
        this.view.setUint16(offset, data, this.littleEndian)
    }
    putI16(data: number, index?: number) {
        const offset = this.reserve(2, index)
        this.view.setInt16(offset, data, this.littleEndian)
    }

    putU32(data: number, index?: number) {
        const offset = this.reserve(4, index)
        this.view.setUint32(offset, data, this.littleEndian)
    }
    putI32(data: number, index?: number) {
        const offset = this.reserve(4, index)
        this.view.setInt32(offset, data, this.littleEndian)
    }

    putU64(data: number, index?: number) {
        const hi = Math.floor(data / 0x100000000)   // upper 32 bits
        const lo = data >>> 0                       // lower 32 bits

        const offset = this.reserve(8, index)

        if (this.littleEndian) {
            this.view.setUint32(offset, lo, true)
            this.view.setUint32(offset + 4, hi, true)
        } else {
            this.view.setUint32(offset, hi, false)
            this.view.setUint32(offset + 4, lo, false)
        }

    }

    putUtf8Raw(text: string) {
        const encoder = new TextEncoder()
        const result = encoder.encodeInto(text, this.buffer.subarray(this.position))

        if (result.read !== text.length) throw new RangeError("failed to put utf8 text")
        this.reserve(result.written)
    }

    putF32(data: number) {
        this.view.setFloat32(this.reserve(4), data, this.littleEndian)
    }

    get(buffer: Uint8Array, offset: number, length: number) {
        if (!Number.isSafeInteger(offset) || offset < 0 || length > buffer.length - offset) {
            throw new RangeError("destination out of bounds")
        }
        const start = this.readOffset(length)
        buffer.set(this.buffer.subarray(start, start + length), offset)
    }

    getU8(): number {
        return this.view.getUint8(this.readOffset(1))
    }
    getU16(): number {
        return this.view.getUint16(this.readOffset(2), this.littleEndian)
    }
    getU32(): number {
        return this.view.getUint32(this.readOffset(4), this.littleEndian)
    }
    getBool(): boolean {
        return this.getU8() != 0
    }

    getUtf8Raw(length: number): string {
        const start = this.readOffset(length)
        return new TextDecoder().decode(this.buffer.subarray(start, start + length))
    }

    reset() {
        this.position = 0
        this.limit = 0
    }
    flip() {
        this.limit = this.position
        this.position = 0
    }
    isLittleEndian() {
        return this.littleEndian
    }
    getPosition() {
        return this.position
    }

    /** Borrow only for a synchronous consumer which copies the bytes before returning. */
    remainingView(): Uint8Array {
        return this.buffer.subarray(this.position, this.limit)
    }

    getRemainingBuffer(): Uint8Array {
        return this.buffer.slice(this.position, this.limit)
    }
}

export const BIG_BUFFER = new ByteBuffer(1000000)