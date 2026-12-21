import sharp from "sharp";
import path from "node:path";

export interface WebpTransformOptions {
    /** Target width in pixels */
    width?: number;
    /** Target height in pixels */
    height?: number;
    /**
     * Background color for padding when using `extent`.
     * - "none" or "transparent" → fully transparent
     * - "white", "black", etc. → named CSS color
     * - "#rrggbb" or "#rrggbbaa" → hex color
     */
    background?: string;
    /**
     * How to position the image within the extent canvas.
     * Maps to sharp's `position` option on `resize`.
     * Common values: "center" (default), "top", "bottom", "left", "right",
     * "top left", "top right", "bottom left", "bottom right".
     */
    gravity?: string;
    /**
     * If true and width/height are set, the output will be padded to
     * exactly width×height (like ImageMagick's `-extent`).
     * The image is resized to fit inside the dimensions first,
     * then padded with the background color to fill the canvas.
     */
    extent?: boolean;
    /** WebP quality (1-100). Defaults to sharp's default (80). */
    quality?: number;
    /**
     * Removes libvips' safety limits on the input image (sharp's `unlimited`).
     * Needed for very large sources, e.g. print-quality TIFF packshots whose
     * decoding exceeds libvips' 50 MB allocation cap ("Cumulated memory
     * allocation … is beyond the 52428800 cumulated byte limit").
     * Defaults to false: only enable it for sources you trust, and give the
     * job enough memory to decode the largest file.
     */
    unlimited?: boolean;
}

const SHARP_GRAVITY: Record<string, string> = {
    center: "centre",
    top: "north",
    bottom: "south",
    left: "west",
    right: "east",
    "top left": "northwest",
    "top right": "northeast",
    "bottom left": "southwest",
    "bottom right": "southeast",
};

function parseBackground(bg: string | undefined): sharp.Color {
    if (bg === undefined || bg === "none" || bg === "transparent") {
        return { r: 0, g: 0, b: 0, alpha: 0 };
    }
    // Let sharp parse CSS color strings (hex, named colors, etc.)
    return bg as unknown as sharp.Color;
}

/**
 * Opens the source with sharp, reduced to at most 4 bands (RGB + alpha).
 *
 * Photoshop TIFF packshots can carry extra channels after the alpha (a second
 * mask, a spot channel): 5 bands or more. When libvips shrinks such an image
 * by a factor of 4 or more (a 5000 px packshot to 250 px), every band of the
 * output comes out at 0: a fully transparent 222-byte WebP, with no error. Keeping the first 4 bands — the colour
 * bands and the first extra sample, which TIFF declares as the alpha — gives
 * the expected packshot.
 */
async function openAsRgba(inputPath: string, unlimited: boolean): Promise<sharp.Sharp> {
    const { channels } = await sharp(inputPath, { unlimited }).metadata();
    if (channels === undefined || channels <= 4) {
        return sharp(inputPath, { unlimited });
    }

    const { data, info } = await sharp(inputPath, { unlimited })
        .raw()
        .toBuffer({ resolveWithObject: true });
    const pixels = info.width * info.height;
    const rgba = Buffer.allocUnsafe(pixels * 4);
    for (let i = 0, src = 0, dst = 0; i < pixels; i++, src += info.channels, dst += 4) {
        data.copy(rgba, dst, src, src + 4);
    }
    return sharp(rgba, { raw: { width: info.width, height: info.height, channels: 4 }, unlimited });
}

export class ImageTransform {
    /**
     * Converts an image to WebP format using sharp (libvips).
     *
     * The output file is written to the same directory as the input,
     * with the extension replaced by `.webp`.
     *
     * @param inputPath  Path to the source image file.
     * @param options    Optional resize / padding parameters.
     * @returns          Path to the produced `.webp` file.
     */
    static async toWebp(inputPath: string, options: WebpTransformOptions): Promise<string> {
        const dir = path.dirname(inputPath);
        const basename = path.basename(inputPath, path.extname(inputPath));
        const outputPath = path.join(dir, `${basename}.webp`);

        let pipeline = await openAsRgba(inputPath, options.unlimited === true);

        const hasSize = options.width !== undefined && options.height !== undefined;

        if (hasSize) {
            const position = options.gravity !== undefined
                ? (SHARP_GRAVITY[options.gravity] ?? options.gravity)
                : undefined;

            if (options.extent === true) {
                // Resize to fit within dimensions, then pad to exact size
                pipeline = pipeline.resize(options.width, options.height, {
                    fit: "contain",
                    position,
                    background: parseBackground(options.background),
                });
            } else {
                // Resize to fit within dimensions (no padding)
                pipeline = pipeline.resize(options.width, options.height, {
                    fit: "inside",
                    position,
                });
            }
        }

        pipeline = pipeline.webp(
            options.quality !== undefined ? { quality: options.quality } : {}
        );

        await pipeline.toFile(outputPath);

        return outputPath;
    }
}
