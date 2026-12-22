import { afterEach, describe, expect, it } from "vitest";
import { formatLine, getLogLevel } from "./logger";

describe("getLogLevel", () => {
    afterEach(() => { delete process.env["LOG_LEVEL"]; });

    it("defaults to info", () => {
        expect(getLogLevel()).toBe("info");
    });

    it("reads LOG_LEVEL, case-insensitive", () => {
        process.env["LOG_LEVEL"] = " DEBUG ";
        expect(getLogLevel()).toBe("debug");
    });

    it("falls back to info on an unknown value", () => {
        process.env["LOG_LEVEL"] = "verbose";
        expect(getLogLevel()).toBe("info");
    });
});

describe("formatLine", () => {
    it("prints an info message alone, on one line", () => {
        expect(formatLine({ level: "info", message: "✅ done" })).toBe("✅ done");
    });

    it("prefixes other levels and appends metadata and stack", () => {
        expect(formatLine({ level: "error", message: "boom", stack: "Error: boom\n    at x", private: true }))
            .toBe('error: boom {"private":true}\nError: boom\n    at x');
    });

    it("serializes a non-string message", () => {
        expect(formatLine({ level: "info", message: { a: 1 } })).toBe('{"a":1}');
    });
});
