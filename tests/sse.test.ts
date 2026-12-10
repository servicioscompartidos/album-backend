import { EventEmitter } from 'node:events';
import type { Response } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openSse, SSE_PING_INTERVAL_MS } from '../src/shared/http/sse.js';

/** Helper SSE con una respuesta falsa (EventEmitter) para controlar el cierre del cliente y los timers. */
function fakeResponse() {
    const headers: Record<string, string> = {};
    const res = Object.assign(new EventEmitter(), {
        headers,
        written: [] as string[],
        flushed: false,
        ended: false,
        status: vi.fn(),
        setHeader(name: string, value: string) {
            this.headers[name] = value;
        },
        flushHeaders() {
            this.flushed = true;
        },
        write(chunk: string) {
            this.written.push(chunk);
            return true;
        },
        end() {
            this.ended = true;
        }
    });
    return res;
}

afterEach(() => vi.useRealTimers());

describe('openSse', () => {
    it('pone los headers del stream y manda los headers enseguida', () => {
        const res = fakeResponse();
        openSse(res as unknown as Response);
        expect(res.headers).toMatchObject({
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no'
        });
        expect(res.flushed).toBe(true);
    });

    it('send escribe event, id incremental y data en una línea', () => {
        const res = fakeResponse();
        const stream = openSse(res as unknown as Response);
        stream.send('progreso', { a: 1, texto: 'línea\nnueva' });
        stream.send('fin', { b: 2 });
        expect(res.written).toEqual([
            'event: progreso\nid: 1\ndata: {"a":1,"texto":"línea\\nnueva"}\n\n',
            'event: fin\nid: 2\ndata: {"b":2}\n\n'
        ]);
    });

    it('send acepta un id explícito y retryMs manda `retry:` al abrir', () => {
        const res = fakeResponse();
        const stream = openSse(res as unknown as Response, { retryMs: 3000 });
        stream.send('a', { x: 1 }, 57);
        stream.send('b', { y: 2 });
        expect(res.written).toEqual([
            'retry: 3000\n\n',
            'event: a\nid: 57\ndata: {"x":1}\n\n',
            'event: b\nid: 2\ndata: {"y":2}\n\n'
        ]);
    });

    it('manda `: ping` cada 15 s y deja de hacerlo cuando el cliente se desconecta', () => {
        vi.useFakeTimers();
        const res = fakeResponse();
        const onClose = vi.fn();
        const stream = openSse(res as unknown as Response, { onClose });

        vi.advanceTimersByTime(SSE_PING_INTERVAL_MS * 2);
        expect(res.written).toEqual([': ping\n\n', ': ping\n\n']);

        res.emit('close');
        expect(stream.closed).toBe(true);
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(vi.getTimerCount()).toBe(0);
        expect(res.listenerCount('close')).toBe(0);

        vi.advanceTimersByTime(SSE_PING_INTERVAL_MS * 3);
        stream.send('fin', {});
        expect(res.written).toHaveLength(2);
    });

    it('close() termina la respuesta, limpia el intervalo y es idempotente', () => {
        vi.useFakeTimers();
        const res = fakeResponse();
        const onClose = vi.fn();
        const stream = openSse(res as unknown as Response, { onClose });
        stream.close();
        stream.close();
        expect(res.ended).toBe(true);
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(vi.getTimerCount()).toBe(0);
    });
});
