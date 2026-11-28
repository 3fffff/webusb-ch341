import { CH341 } from "./CH341.js"

export class SPI extends CH341 {
  static PACKET_LENGTH = 0x1F
  static MAX_PACKETS = 256
  static MAX_PACKET_LEN = (SPI.PACKET_LENGTH * SPI.MAX_PACKETS)
  static lsb = true
  swapBytes(bytes) {
    const swap = new Uint8Array(bytes.length)
    for (let i = 0; i < bytes.length; i++)
      swap[i] = this.swapByte(bytes[i])
    return swap
  }

  swapByte(byte) {
    let swap = 0;
    for (let i = 0; i < 8; ++i) {
      const bit = (byte >> i) & 1;
      swap |= (bit << (7 - i))
    }
    return swap;
  }

  async setSpeed(dspeed = false) {
    const mode = CH341.CMD_I2C_STM_SET | (dspeed ? CH341.STM_SPI_DBL : 0);
    const command = new Uint8Array([
      CH341.CMD_I2C_STREAM,
      mode,
      CH341.CMD_I2C_STM_END
    ]);
    await this.device.transferOut(this.endpointOut, command);
  }

  async #chipSelect(cs, enable) {
    const csio = [0x36, 0x35, 0x33, 0x27];
    const command = new Uint8Array(enable ? [CH341.CMD_UIO_STREAM, CH341.CMD_UIO_STM_OUT | csio[cs], CH341.CMD_UIO_STM_DIR | 0x3F, CH341.CMD_UIO_STM_END] :
      [CH341.CMD_UIO_STREAM, CH341.CMD_UIO_STM_OUT | 0x37, CH341.CMD_UIO_STM_END])
    await this.device.transferOut(this.endpointOut, command);
  }

  async spiStream(cs, data, swap = false) {
    const result = [];
    await this.#chipSelect(cs, true);

    for (let offset = 0; offset < data.length; offset += SPI.PACKET_LENGTH) {
      const packetLen = data.length - offset
      const isLast = packetLen < SPI.PACKET_LENGTH
      const chunk = data.subarray(offset, offset + (isLast ? packetLen : SPI.PACKET_LENGTH));
      const payload = swap ? this.swapBytes(chunk) : chunk;
      await this.device.transferOut(this.endpointOut, new Uint8Array([CH341.CMD_SPI_STREAM, ...payload]));
      const res = await this.receiveBytes(isLast ? packetLen : SPI.PACKET_LENGTH);
      result.push(...new Uint8Array(res));
    }

    await this.#chipSelect(cs, false);
    return result;
  }
}
