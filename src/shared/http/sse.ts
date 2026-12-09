import type { Response } from 'express';

/** Cada cuánto se manda un comentario `: ping` para que los proxies no cierren el stream inactivo. */
export const SSE_PING_INTERVAL_MS = 15_000;

export type SseStream = {
    /** Escribe un evento: `event:` + `id:` (incremental, desde 1) + `data:` (JSON en una sola línea). */
    send: (event: string, data: unknown) => void;
    /** Cierra el stream desde el servidor (limpia el intervalo y los listeners). */
    close: () => void;
    /** `true` cuando el cliente se desconectó o ya se llamó a `close()`. */
    readonly closed: boolean;
};

export type OpenSseOptions = {
    /** Se llama una sola vez cuando el stream termina (el cliente se fue o se llamó a `close()`). */
    onClose?: () => void;
    pingIntervalMs?: number;
};

/**
 * Abre un stream Server-Sent Events sobre la respuesta. Reutilizable para el tiempo real de otras features.
 * Los errores que se detectan **antes** de abrirlo (401, 404…) siguen siendo `ApiError` JSON normales:
 * llamá a esta función solo cuando ya se sabe que se va a transmitir.
 * Escucha el cierre en `res` (en Node moderno el `close` de `req` salta apenas se leyó el request, no al desconectarse el cliente).
 * `X-Accel-Buffering: no` evita que nginx acumule los eventos antes de entregarlos.
 */
export function openSse(res: Response, options: OpenSseOptions = {}): SseStream {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    let closed = false;
    let lastId = 0;

    const cleanup = (): void => {
        if (closed) return;
        closed = true;
        clearInterval(ping);
        res.off('close', cleanup);
        options.onClose?.();
    };

    const ping = setInterval(() => {
        if (!closed) res.write(': ping\n\n');
    }, options.pingIntervalMs ?? SSE_PING_INTERVAL_MS);
    ping.unref();

    res.on('close', cleanup);

    return {
        send(event, data) {
            if (closed) return;
            lastId += 1;
            res.write(`event: ${event}\nid: ${lastId}\ndata: ${JSON.stringify(data)}\n\n`);
        },
        close() {
            if (closed) return;
            cleanup();
            res.end();
        },
        get closed() {
            return closed;
        }
    };
}
