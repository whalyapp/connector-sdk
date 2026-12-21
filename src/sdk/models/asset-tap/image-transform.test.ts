import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs-extra";
import path from "node:path";
import os from "node:os";
import sharp from "sharp";
import { ImageTransform } from "./image-transform";

describe("ImageTransform.toWebp", () => {
    let tmpDir: string;

    beforeEach(async () => {
        tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "img-transform-"));
    });

    afterEach(async () => {
        await fs.remove(tmpDir);
    });

    async function createTestImage(name: string, width: number, height: number): Promise<string> {
        const filePath = path.join(tmpDir, name);
        await sharp({ create: { width, height, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } } })
            .png()
            .toFile(filePath);
        return filePath;
    }

    it("converts a PNG to WebP and returns the .webp path", async () => {
        const inputPath = await createTestImage("logo.png", 100, 100);

        const result = await ImageTransform.toWebp(inputPath, {});

        expect(result).toBe(path.join(tmpDir, "logo.webp"));
        expect(await fs.pathExists(result)).toBe(true);

        const metadata = await sharp(result).metadata();
        expect(metadata.format).toBe("webp");
    });

    it("resizes the image to fit within the given dimensions", async () => {
        const inputPath = await createTestImage("wide.png", 800, 400);

        const result = await ImageTransform.toWebp(inputPath, {
            width: 200,
            height: 200,
        });

        const metadata = await sharp(result).metadata();
        expect(metadata.format).toBe("webp");
        // 800x400 resized to fit inside 200x200 → 200x100
        expect(metadata.width).toBe(200);
        expect(metadata.height).toBe(100);
    });

    it("with extent=true, pads the image to exactly width×height", async () => {
        const inputPath = await createTestImage("wide.png", 800, 400);

        const result = await ImageTransform.toWebp(inputPath, {
            width: 250,
            height: 250,
            background: "none",
            gravity: "center",
            extent: true,
        });

        const metadata = await sharp(result).metadata();
        expect(metadata.format).toBe("webp");
        // Should be exactly 250x250 (padded with transparent background)
        expect(metadata.width).toBe(250);
        expect(metadata.height).toBe(250);
    });

    it("works without optional parameters (format conversion only)", async () => {
        const inputPath = await createTestImage("plain.png", 50, 50);

        const result = await ImageTransform.toWebp(inputPath, {});

        const metadata = await sharp(result).metadata();
        expect(metadata.format).toBe("webp");
        expect(metadata.width).toBe(50);
        expect(metadata.height).toBe(50);
    });

    it("rejects when the input file does not exist", async () => {
        await expect(
            ImageTransform.toWebp(path.join(tmpDir, "nonexistent.png"), {})
        ).rejects.toThrow();
    });

    it("accepts quality parameter", async () => {
        // Use a noisy image so quality differences are visible in file size
        const noisyPath = path.join(tmpDir, "noisy.png");
        const width = 200;
        const height = 200;
        const channels = 3;
        const pixels = Buffer.alloc(width * height * channels);
        for (let i = 0; i < pixels.length; i++) {
            pixels[i] = Math.floor(Math.random() * 256);
        }
        await sharp(pixels, { raw: { width, height, channels } }).png().toFile(noisyPath);

        const lowQ = await ImageTransform.toWebp(noisyPath, { quality: 1 });
        const lowSize = (await fs.stat(lowQ)).size;

        // Re-create input for high quality run
        const noisyPath2 = path.join(tmpDir, "noisy2.png");
        await fs.copy(noisyPath, noisyPath2);
        const highQ = await ImageTransform.toWebp(noisyPath2, { quality: 100 });
        const highSize = (await fs.stat(highQ)).size;

        // Higher quality should produce a larger file
        expect(highSize).toBeGreaterThan(lowSize);
    });

    describe("unlimited", () => {
        // One uncompressed 4800×4800 RGB tile: decoding it needs more than
        // libvips' 50 MB cumulated allocation cap for TIFF inputs.
        async function createHugeTiff(name: string): Promise<string> {
            const size = 4800;
            const filePath = path.join(tmpDir, name);
            await sharp({ create: { width: size, height: size, channels: 3, background: { r: 255, g: 0, b: 0 } } })
                .tiff({ compression: "none", tile: true, tileWidth: size, tileHeight: size })
                .toFile(filePath);
            return filePath;
        }

        it("rejects a TIFF beyond libvips' memory limit by default", async () => {
            const inputPath = await createHugeTiff("huge.tif");

            await expect(ImageTransform.toWebp(inputPath, { width: 250, height: 250 }))
                .rejects.toThrow(/cumulated byte limit/);
        }, 30_000);

        it("converts the same TIFF when unlimited is true", async () => {
            const inputPath = await createHugeTiff("huge.tif");

            const result = await ImageTransform.toWebp(inputPath, { width: 250, height: 250, unlimited: true });

            const metadata = await sharp(result).metadata();
            expect(metadata.format).toBe("webp");
            expect(metadata.width).toBe(250);
        }, 30_000);
    });

    describe("TIFF with extra channels after the alpha", () => {
        // Same layout as the Photoshop packshots: RGB + associated alpha + one
        // unspecified extra sample (ExtraSamples = 1, 0), an opaque red square
        // on a transparent background. sharp cannot write 5 bands, so the
        // uncompressed TIFF is written by hand. The bug needs a shrink factor
        // of 4 or more (5000 px packshot → 250 px): 400 px → 50 px here.
        async function createFiveBandTiff(name: string): Promise<string> {
            const filePath = path.join(tmpDir, name);
            const size = 400;
            const entries: Array<[tag: number, type: number, count: number, value: number]> = [];
            const ifdOffset = 8;
            const entryCount = 11;
            const bitsOffset = ifdOffset + 2 + entryCount * 12 + 4;
            const dataOffset = bitsOffset + 10;
            const dataLength = size * size * 5;
            entries.push(
                [256, 3, 1, size], // ImageWidth
                [257, 3, 1, size], // ImageLength
                [258, 3, 5, bitsOffset], // BitsPerSample, 8 × 5
                [259, 3, 1, 1], // Compression: none
                [262, 3, 1, 2], // Photometric: RGB
                [273, 4, 1, dataOffset], // StripOffsets
                [277, 3, 1, 5], // SamplesPerPixel
                [278, 3, 1, size], // RowsPerStrip
                [279, 4, 1, dataLength], // StripByteCounts
                [284, 3, 1, 1], // PlanarConfiguration: chunky
                [338, 3, 2, 1 | (0 << 16)], // ExtraSamples: associated alpha, unspecified
            );
            const buffer = Buffer.alloc(dataOffset + dataLength);
            buffer.write("II", 0, "ascii");
            buffer.writeUInt16LE(42, 2);
            buffer.writeUInt32LE(ifdOffset, 4);
            buffer.writeUInt16LE(entryCount, ifdOffset);
            entries.forEach(([tag, type, count, value], i) => {
                const at = ifdOffset + 2 + i * 12;
                buffer.writeUInt16LE(tag, at);
                buffer.writeUInt16LE(type, at + 2);
                buffer.writeUInt32LE(count, at + 4);
                buffer.writeUInt32LE(value, at + 8);
            });
            for (let b = 0; b < 5; b++) buffer.writeUInt16LE(8, bitsOffset + b * 2);
            for (let y = 0; y < size; y++) {
                for (let x = 0; x < size; x++) {
                    const i = dataOffset + (y * size + x) * 5;
                    const inside = x >= 100 && x < 300 && y >= 100 && y < 300;
                    buffer[i] = inside ? 255 : 0;
                    buffer[i + 3] = inside ? 255 : 0;
                    buffer[i + 4] = inside ? 255 : 0;
                }
            }
            await fs.writeFile(filePath, buffer);
            expect((await sharp(filePath).metadata()).channels).toBe(5);
            return filePath;
        }

        it("keeps the alpha instead of producing a fully transparent image", async () => {
            const inputPath = await createFiveBandTiff("packshot.tif");

            const result = await ImageTransform.toWebp(inputPath, {
                width: 50,
                height: 50,
                background: "none",
                extent: true,
            });

            const stats = await sharp(result).stats();
            expect(stats.channels).toHaveLength(4);
            expect(stats.channels[3]?.max).toBe(255);
            expect(stats.channels[0]?.max).toBe(255);
        });
    });
});
