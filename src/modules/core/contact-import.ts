import { randomUUID } from 'node:crypto';
import { logger } from '../../shared/logger.js';
import { insertImportedContacts } from './contact-repository.js';
import {
    contactNameSchema,
    identidadSchema,
    type Importacion,
    type ImportacionAviso,
    type ImportacionEstado,
    type ImportacionProgreso,
    type ImportarContactosBody
} from './validators.js';

export const IMPORT_BATCH_SIZE = 500;
export const IMPORT_MAX_WARNINGS = 1_000;
/** Cuánto se conserva en memoria una importación después de terminar. */
export const IMPORT_RETENTION_MS = 15 * 60_000;

export type ImportEvent =
    | { event: 'progreso'; importacion: ImportacionProgreso }
    | { event: 'fin'; importacion: Importacion; avisos: ImportacionAviso[] }
    | { event: 'fallo'; importacion: Importacion };

type ImportRecord = {
    id: string;
    nombreArchivo: string;
    estado: ImportacionEstado;
    total: number;
    procesadas: number;
    creadas: number;
    yaExistian: number;
    invalidas: number;
    repetidas: number;
    avisos: ImportacionAviso[];
    avisosOmitidos: number;
    listeners: Set<(event: ImportEvent) => void>;
};

export type ImportManagerOptions = {
    batchSize?: number;
    retentionMs?: number;
};

/** Una importación en curso no se puede pisar: el controller responde 409 con el id de la que corre. */
export class ImportInProgressError extends Error {
    constructor(readonly importacionId: string) {
        super('Ya hay una importación en curso');
    }
}

function rawText(value: string | number | null | undefined): string {
    if (value === null || value === undefined) return '';
    return String(value).trim();
}

/** Motivo por el que una fila no sirve, o `null` si es válida (se avisa primero la identidad). */
function validateRow(
    rawName: string,
    rawIdentidad: string
): { ok: true; name: string; identidad: string } | { ok: false; motivo: string } {
    const identidad = identidadSchema.safeParse(rawIdentidad);
    if (!identidad.success) return { ok: false, motivo: 'Identidad inválida' };
    const name = contactNameSchema.safeParse(rawName);
    if (!name.success) {
        return { ok: false, motivo: rawName.length > 100 ? 'Nombre demasiado largo' : 'Nombre vacío o muy corto' };
    }
    return { ok: true, name: name.data, identidad: identidad.data };
}

const yieldToEventLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/**
 * Importaciones masivas de contactos. El estado vive en memoria (el backend corre en una sola instancia):
 * si el proceso se reinicia a mitad de camino se pierde, pero lo creado queda y reimportar es seguro.
 */
export function createImportManager(options: ImportManagerOptions = {}) {
    const batchSize = options.batchSize ?? IMPORT_BATCH_SIZE;
    const retentionMs = options.retentionMs ?? IMPORT_RETENTION_MS;
    const imports = new Map<string, ImportRecord>();

    function progreso(record: ImportRecord): ImportacionProgreso {
        return {
            id: record.id,
            estado: record.estado,
            total: record.total,
            procesadas: record.procesadas,
            creadas: record.creadas,
            yaExistian: record.yaExistian,
            invalidas: record.invalidas,
            repetidas: record.repetidas
        };
    }

    function snapshot(record: ImportRecord): Importacion {
        return { ...progreso(record), nombreArchivo: record.nombreArchivo, avisosOmitidos: record.avisosOmitidos };
    }

    function emit(record: ImportRecord, event: ImportEvent): void {
        for (const listener of [...record.listeners]) listener(event);
    }

    /** El evento que describe el estado actual (el que se manda al conectarse un stream). */
    function currentEvent(record: ImportRecord): ImportEvent {
        if (record.estado === 'procesando') return { event: 'progreso', importacion: progreso(record) };
        if (record.estado === 'terminada') {
            return { event: 'fin', importacion: snapshot(record), avisos: record.avisos };
        }
        return { event: 'fallo', importacion: snapshot(record) };
    }

    function addWarning(record: ImportRecord, aviso: ImportacionAviso): void {
        if (record.avisos.length < IMPORT_MAX_WARNINGS) record.avisos.push(aviso);
        else record.avisosOmitidos += 1;
    }

    async function run(record: ImportRecord, filas: ImportarContactosBody['filas']): Promise<void> {
        const seen = new Map<string, number>(); // identidad → fila donde apareció primero
        try {
            await yieldToEventLoop();
            for (let offset = 0; offset < filas.length; offset += batchSize) {
                const batch = filas.slice(offset, offset + batchSize);
                const toInsert: { name: string; identidad: string }[] = [];

                for (const row of batch) {
                    const rawIdentidad = rawText(row.identidad);
                    const checked = validateRow(rawText(row.name), rawIdentidad);
                    if (!checked.ok) {
                        record.invalidas += 1;
                        addWarning(record, { fila: row.fila, identidad: rawIdentidad, motivo: checked.motivo });
                        continue;
                    }
                    const firstRow = seen.get(checked.identidad);
                    if (firstRow !== undefined) {
                        record.repetidas += 1;
                        addWarning(record, {
                            fila: row.fila,
                            identidad: checked.identidad,
                            motivo: `Repetida en la fila ${firstRow}`
                        });
                        continue;
                    }
                    seen.set(checked.identidad, row.fila);
                    toInsert.push({ name: checked.name, identidad: checked.identidad });
                }

                const created = await insertImportedContacts(toInsert);
                record.creadas += created.size;
                record.yaExistian += toInsert.length - created.size;
                record.procesadas += batch.length;

                emit(record, { event: 'progreso', importacion: progreso(record) });
                await yieldToEventLoop();
            }
            record.estado = 'terminada';
            emit(record, { event: 'fin', importacion: snapshot(record), avisos: record.avisos });
        } catch (error) {
            logger.error({ err: error, importacionId: record.id }, 'La importación de contactos falló');
            record.estado = 'fallida';
            emit(record, { event: 'fallo', importacion: snapshot(record) });
        } finally {
            record.listeners.clear();
            const timer = setTimeout(() => imports.delete(record.id), retentionMs);
            timer.unref();
        }
    }

    return {
        /** Crea la importación y empieza a procesarla en segundo plano. Lanza `ImportInProgressError` si hay otra. */
        start(body: ImportarContactosBody): { id: string; total: number } {
            for (const record of imports.values()) {
                if (record.estado === 'procesando') throw new ImportInProgressError(record.id);
            }
            const record: ImportRecord = {
                id: randomUUID(),
                nombreArchivo: body.nombreArchivo,
                estado: 'procesando',
                total: body.filas.length,
                procesadas: 0,
                creadas: 0,
                yaExistian: 0,
                invalidas: 0,
                repetidas: 0,
                avisos: [],
                avisosOmitidos: 0,
                listeners: new Set()
            };
            imports.set(record.id, record);
            void run(record, body.filas);
            return { id: record.id, total: record.total };
        },

        /** El estado completo (con avisos), o `null` si no existe o ya venció. */
        get(id: string): { importacion: Importacion; avisos: ImportacionAviso[] } | null {
            const record = imports.get(id);
            if (record === undefined) return null;
            return { importacion: snapshot(record), avisos: record.avisos };
        },

        /**
         * Engancha un listener a una importación: recibe enseguida el evento del estado actual y después los
         * siguientes. Devuelve la función para desenganchar, o `null` si el id no existe.
         */
        subscribe(id: string, listener: (event: ImportEvent) => void): (() => void) | null {
            const record = imports.get(id);
            if (record === undefined) return null;
            const current = currentEvent(record);
            listener(current);
            if (current.event === 'progreso') record.listeners.add(listener);
            return () => record.listeners.delete(listener);
        }
    };
}

export type ImportManager = ReturnType<typeof createImportManager>;

/** Arma el mensaje de `fin` en singular/plural y sin las partes en cero. */
export function finMessage(
    importacion: Pick<Importacion, 'creadas' | 'yaExistian' | 'invalidas' | 'repetidas'>
): string {
    const { creadas, yaExistian } = importacion;
    const salteadas = importacion.invalidas + importacion.repetidas;
    const first =
        creadas === 0
            ? 'No se agregó ningún contacto.'
            : creadas === 1
              ? 'Se agregó 1 contacto.'
              : `Se agregaron ${creadas} contactos.`;
    const parts: string[] = [];
    if (yaExistian > 0) parts.push(yaExistian === 1 ? '1 ya existía' : `${yaExistian} ya existían`);
    if (salteadas > 0) parts.push(salteadas === 1 ? '1 fila se salteó' : `${salteadas} filas se saltearon`);
    return parts.length === 0 ? first : `${first} ${parts.join(' y ')}.`;
}
