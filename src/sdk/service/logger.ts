import * as winston from "winston";
export const BATCH_INTERVAL_MS = 100;

type LogLevel = 'info' | 'error' | 'debug' | 'warn';
const LOG_LEVELS: readonly LogLevel[] = ['error', 'warn', 'info', 'debug'];

/** `LOG_LEVEL` env var (error | warn | info | debug), `info` when unset or unknown. */
export const getLogLevel = (): LogLevel => {
    const val = process.env["LOG_LEVEL"]?.trim().toLowerCase();
    return LOG_LEVELS.find(l => l === val) ?? 'info';
};

const transports = {
    console: new winston.transports.Console({
        stderrLevels: [],
        level: getLogLevel()
    })
};

const getTransports = (): winston.transport[] => {
    return [
        transports.console
    ]
}

const { combine, printf, errors, splat } = winston.format;

/** One line per message: the text alone for info, prefixed by its level otherwise, then any metadata, then the stack. */
export const formatLine = (info: winston.Logform.TransformableInfo): string => {
    // winston keeps its internals under Symbol keys, which the rest spread skips: meta is the caller's metadata only.
    const { level, message, stack, ...meta } = info;
    const text = typeof message === 'string' ? message : JSON.stringify(message);
    const line = [
        level === 'info' ? text : `${level}: ${text}`,
        Object.keys(meta).length ? JSON.stringify(meta) : undefined,
    ].filter(Boolean).join(' ');
    return typeof stack === 'string' ? `${line}\n${stack}` : line;
};

const winstonLogger = winston.createLogger({
    format: combine(
        errors({ stack: true }),
        splat(),
        printf(formatLine)
    ),
    transports: getTransports(),
});

let isWinstonOpen = true;
const closeWinston = (cb: () => void) => {
    isWinstonOpen = false;
    winstonLogger.end();
    winstonLogger.on('finish', () => {
        setTimeout(() => {
            return cb()
        }, BATCH_INTERVAL_MS * 2)
    });
}

const log = (
    level: LogLevel,
    message: string | any,
    ...args: any[]
): void => {
    if (isWinstonOpen) {
        winstonLogger[level](message, ...args);
    } else {
        console[level](message, ...args);
    }
};

export const logger = {
    info: (message: string | any, ...args: any[]): void => log('info', message, ...args),
    error: (message: string | any, ...args: any[]): void => log('error', message, ...args),
    debug: (message: string | any, ...args: any[]): void => log('debug', message, ...args),
    warn: (message: string | any, ...args: any[]): void => log('warn', message, ...args),
    closeWinston
}