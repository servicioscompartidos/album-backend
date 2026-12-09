import express, { Router } from 'express';
import { ApiError, ApiResponse } from '../../shared/http/api-response.js';
import { conflict, notFound } from '../../shared/http/errors.js';
import { send } from '../../shared/http/send.js';
import { openSse } from '../../shared/http/sse.js';
import { validate } from '../../shared/http/validate.js';
import {
    createImportManager,
    finMessage,
    ImportInProgressError,
    type ImportEvent,
    type ImportManager,
    type ImportManagerOptions
} from './contact-import.js';
import {
    crearContacto,
    desactivarContacto,
    editarContacto,
    eliminarContacto,
    listarContactos,
    reactivarContacto
} from './contact-service.js';
import { requireAdmin } from './require-admin.js';
import {
    contactoIdParamsSchema,
    crearContactoBodySchema,
    editarContactoBodySchema,
    importacionIdParamsSchema,
    importarContactosBodySchema,
    listarContactosQuerySchema,
    reactivarContactoBodySchema,
    type ContactoData,
    type ImportacionData,
    type ImportacionIniciadaData,
    type ImportacionProgresoData,
    type ListarContactosData
} from './validators.js';

/** Ruta de la importación: el parser global (1 MB) la saltea porque trae su propio límite. */
export const IMPORT_PATH = '/api/contactos/importaciones';
export const IMPORT_BODY_LIMIT = '10mb';

function importNotFound(): ApiError<null> {
    return notFound({
        title: 'Importación no encontrada',
        message: 'Puede que haya vencido o que el servidor se haya reiniciado.'
    });
}

function contactoResponse(
    statusCode: number,
    title: string,
    message: string,
    data: ContactoData
): ApiResponse<ContactoData> {
    return new ApiResponse<ContactoData>({ statusCode, title, message, data });
}

/** El cuerpo que viaja en el `data:` de cada evento SSE (siempre `ApiResponse` / `ApiError`). */
function eventBody(
    event: ImportEvent
): ApiResponse<ImportacionProgresoData | ImportacionData> | ReturnType<ApiError<ImportacionData>['getResponse']> {
    if (event.event === 'progreso') {
        const { importacion } = event;
        return new ApiResponse<ImportacionProgresoData>({
            statusCode: 200,
            title: 'Importando contactos',
            message: `Procesadas ${importacion.procesadas} de ${importacion.total} filas.`,
            data: { importacion }
        });
    }
    if (event.event === 'fin') {
        return new ApiResponse<ImportacionData>({
            statusCode: 200,
            title: 'Importación terminada',
            message: finMessage(event.importacion),
            data: { importacion: event.importacion },
            warnings: event.avisos
        });
    }
    const { importacion } = event;
    const creadas = importacion.creadas;
    return new ApiError<ImportacionData>({
        statusCode: 500,
        title: 'La importación se interrumpió',
        message: `Se agregaron ${creadas} ${creadas === 1 ? 'contacto' : 'contactos'} antes de que se interrumpiera. Podés volver a importar el mismo archivo: lo que ya existe se saltea.`,
        data: { importacion }
    }).getResponse();
}

/**
 * Rutas de contactos del Admin (contrato: docs/api/contratos.md#fase-5-contactos-del-admin).
 * Fábrica: cada app tiene su propio gestor de importaciones (estado en memoria).
 */
export function createContactRouter(importOptions: ImportManagerOptions = {}): Router {
    const router = Router();
    const imports: ImportManager = createImportManager(importOptions);

    router.use('/contactos', requireAdmin);

    /* ----------------------------- Importación (antes de `/contactos/:id`) ----------------------------- */

    /** POST /api/contactos/importaciones — 202; procesa en segundo plano. */
    router.post(
        '/contactos/importaciones',
        express.json({ limit: IMPORT_BODY_LIMIT }),
        validate({ body: importarContactosBodySchema }),
        (req, res) => {
            try {
                const started = imports.start(req.body);
                req.log.info({ importacionId: started.id, total: started.total }, 'Importación de contactos iniciada');
                send(
                    res,
                    new ApiResponse<ImportacionIniciadaData>({
                        statusCode: 202,
                        title: 'Importación iniciada',
                        message: 'Importación iniciada.',
                        data: { importacion: started }
                    })
                );
            } catch (error) {
                if (error instanceof ImportInProgressError) {
                    throw conflict({
                        title: 'Importación en curso',
                        message: 'Esperá a que termine la importación anterior.',
                        data: { importacion: { id: error.importacionId } }
                    });
                }
                throw error;
            }
        }
    );

    /** GET /api/contactos/importaciones/:id/eventos — SSE: `progreso`, `fin` y `fallo`. */
    router.get('/contactos/importaciones/:id/eventos', validate({ params: importacionIdParamsSchema }), (req, res) => {
        if (imports.get(req.params.id) === null) throw importNotFound();

        let unsubscribe: (() => void) | null = null;
        const stream = openSse(res, { onClose: () => unsubscribe?.() });
        unsubscribe = imports.subscribe(req.params.id, (event) => {
            stream.send(event.event, eventBody(event));
            if (event.event !== 'progreso') stream.close();
        });
        if (unsubscribe === null) stream.close();
    });

    /** GET /api/contactos/importaciones/:id — el mismo estado como respuesta normal. */
    router.get('/contactos/importaciones/:id', validate({ params: importacionIdParamsSchema }), (req, res) => {
        const state = imports.get(req.params.id);
        if (state === null) throw importNotFound();
        const { importacion, avisos } = state;
        send(
            res,
            new ApiResponse<ImportacionData>({
                statusCode: 200,
                title: 'Importación',
                message: `Procesadas ${importacion.procesadas} de ${importacion.total} filas.`,
                data: { importacion },
                warnings: avisos
            })
        );
    });

    /* ----------------------------------------- Contactos ----------------------------------------- */

    /** GET /api/contactos */
    router.get('/contactos', validate({ query: listarContactosQuerySchema }), async (req, res) => {
        const data = await listarContactos(req.query);
        send(
            res,
            new ApiResponse<ListarContactosData>({
                statusCode: 200,
                title: 'Contactos',
                message: 'Lista de contactos.',
                data
            })
        );
    });

    /** POST /api/contactos — alta manual. */
    router.post('/contactos', validate({ body: crearContactoBodySchema }), async (req, res) => {
        const contacto = await crearContacto(req.body);
        send(res, contactoResponse(201, 'Contacto agregado', 'Contacto agregado.', { contacto }));
    });

    /** PATCH /api/contactos/:id */
    router.patch(
        '/contactos/:id',
        validate({ params: contactoIdParamsSchema, body: editarContactoBodySchema }),
        async (req, res) => {
            const contacto = await editarContacto(req.params.id, req.body);
            send(res, contactoResponse(200, 'Contacto actualizado', 'Contacto actualizado.', { contacto }));
        }
    );

    /** POST /api/contactos/:id/desactivar */
    router.post('/contactos/:id/desactivar', validate({ params: contactoIdParamsSchema }), async (req, res) => {
        const contacto = await desactivarContacto(req.params.id);
        send(res, contactoResponse(200, 'Contacto desactivado', 'Contacto desactivado.', { contacto }));
    });

    /** POST /api/contactos/:id/reactivar — `{ confirmar: true }` para quien ganó un premio. */
    router.post(
        '/contactos/:id/reactivar',
        validate({ params: contactoIdParamsSchema, body: reactivarContactoBodySchema }),
        async (req, res) => {
            const contacto = await reactivarContacto(req.params.id, req.body?.confirmar === true);
            send(res, contactoResponse(200, 'Contacto reactivado', 'Contacto reactivado.', { contacto }));
        }
    );

    /** DELETE /api/contactos/:id */
    router.delete('/contactos/:id', validate({ params: contactoIdParamsSchema }), async (req, res) => {
        await eliminarContacto(req.params.id);
        send(res, new ApiResponse({ statusCode: 200, title: 'Contacto eliminado', message: 'Contacto eliminado.' }));
    });

    return router;
}
