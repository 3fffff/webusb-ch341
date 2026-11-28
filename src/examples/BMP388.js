export class BMP388 {
    static CHIP_ID = 0x50;

    // Регистры BMP388
    static REG_CHIP_ID = 0x00;
    static REG_ERR_REG = 0x02;
    static REG_STATUS = 0x03;
    static REG_DATA_0 = 0x04;      // PRESS_XLSB (0x04..0x06), TEMP_XLSB (0x07..0x09)
    static REG_INT_CTRL = 0x19;
    static REG_IF_CONF = 0x1A;
    static REG_PWR_CTRL = 0x1B;
    static REG_OSR = 0x1C;
    static REG_ODR = 0x1D;
    static REG_CONFIG = 0x1F;
    static REG_NVM_PAR_T1_L = 0x31; // 21 bytes of calibs (0x31..0x45)
    static REG_CMD = 0x7E;

    constructor(dev) {
        this.dev = dev; 
        this.calib = {};
        this.tLin = 0; 
    }

    async Init() {
        const chipId = await this.dev.Read8Data(BMP388.REG_CHIP_ID);
        if (chipId !== BMP388.CHIP_ID) {
            throw new Error(`Unable to find BMP388, got 0x${chipId.toString(16)}`);
        }

        await this.#readCalibrationData();

        // enable sensor
        await this.dev.Write8Data(BMP388.REG_OSR, 0x03);
        await this.dev.Write8Data(BMP388.REG_ODR, 0x02);
        await this.dev.Write8Data(BMP388.REG_CONFIG, 0x04);
        await this.dev.Write8Data(BMP388.REG_PWR_CTRL, 0x33);

        await this.dev.wait(30);
    }


    async #readCalibrationData() {
        const buf = await this.dev.ReadData(BMP388.REG_NVM_PAR_T1_L, 21);
        const v = new DataView(buf);

        this.calib = {
            par_t1: v.getUint16(0, true) * 256.0,
            par_t2: v.getUint16(2, true) / 1073741824.0,
            par_t3: v.getInt8(4) / 281474976710656.0,

            par_p1: (v.getInt16(5, true) - 16384) / 1048576.0,
            par_p2: (v.getInt16(7, true) - 16384) / 536870912.0,
            par_p3: v.getInt8(9) / 4294967296.0,
            par_p4: v.getInt8(10) / 137438953472.0,
            par_p5: v.getUint16(11, true) * 8.0,
            par_p6: v.getUint16(13, true) / 64.0,
            par_p7: v.getInt8(15) / 256.0,
            par_p8: v.getInt8(16) / 32768.0,
            par_p9: v.getInt16(17, true) / 281474976710656.0,
            par_p10: v.getInt8(19) / 281474976710656.0,
            par_p11: v.getInt8(20) / 36893488147419103232.0,
        };
    }

    #compensateTemperature(uncompTemp) {
        const c = this.calib;
        const partialData1 = uncompTemp - c.par_t1;
        const partialData2 = partialData1 * c.par_t2;
        this.tLin = partialData2 + (partialData1 * partialData1) * c.par_t3;
        return this.tLin; // temp in °C
    }

    #compensatePressure(uncompPress) {
        const c = this.calib;
        const t = this.tLin;
        const t2 = t * t;
        const t3 = t2 * t;

        const partialData1_1 = c.par_p6 * t;
        const partialData2_1 = c.par_p7 * t2;
        const partialData3_1 = c.par_p8 * t3;
        const partialOut1 = c.par_p5 + partialData1_1 + partialData2_1 + partialData3_1;

        const partialData1_2 = c.par_p2 * t;
        const partialData2_2 = c.par_p3 * t2;
        const partialData3_2 = c.par_p4 * t3;
        const partialOut2 = uncompPress * (c.par_p1 + partialData1_2 + partialData2_2 + partialData3_2);

        const p2 = uncompPress * uncompPress;
        const p3 = p2 * uncompPress;
        const partialOut3 = p2 * (c.par_p9 + c.par_p10 * t) + p3 * c.par_p11;

        return partialOut1 + partialOut2 + partialOut3;
    }

    async readData(seaLevelPa = 101325.0) {
        const buf = await this.dev.ReadData(BMP388.REG_DATA_0, 6);
        const bytes = new Uint8Array(buf);

        // 24-bits unsign values
        // bytes[0..2] = pressure (XLSB, LSB, MSB)
        // bytes[3..5] = temperature (XLSB, LSB, MSB)
        const uncompPress = bytes[0] | (bytes[1] << 8) | (bytes[2] << 16);
        const uncompTemp = bytes[3] | (bytes[4] << 8) | (bytes[5] << 16);

        const temperature = this.#compensateTemperature(uncompTemp);
        const pressure = this.#compensatePressure(uncompPress);
        const pressureMmHg = pressure * 0.00750062;
        const altitude = 44330.0 * (1.0 - Math.pow(pressure / seaLevelPa, 0.19029495));

        return {
            temperature,
            pressure,
            pressureMmHg,
            altitude
        };
    }
}
