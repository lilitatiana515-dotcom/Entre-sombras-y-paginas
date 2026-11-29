const express = require('express');
const fs = require('fs');
const path = require('path');
require('dotenv').config();
const {
    SESSION_DURATION_MS,
    createAuthStore,
    createSessionToken,
    hashPassword,
    hashSessionToken,
    verifyPassword
} = require('./auth');
const {
    createLocalExplanation,
    isValidRecommendationInput,
    rankBooksWithTensorflow
} = require('./recommendation-engine');

const app = express();
const COOKIE_NAME = 'entre_sombras_session';
const authDatabasePath = process.env.AUTH_DATABASE_PATH
    ? path.resolve(__dirname, process.env.AUTH_DATABASE_PATH)
    : path.join(__dirname, 'database.db');
const authStore = createAuthStore(authDatabasePath);
app.use(express.json({ limit: '16kb' }));

app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
});

const intentosPorRuta = new Map();
function limitarIntentos(req, res, siguientes) {
    if (process.env.NODE_ENV === 'test') return siguientes();
    const ruta = req.path;
    const clave = `${req.ip}:${ruta}`;
    const ahora = Date.now();
    const limite = ruta.includes('register') ? 10 : 20;
    const ventana = ruta.includes('register') ? 60 * 60 * 1000 : 15 * 60 * 1000;
    let intento = intentosPorRuta.get(clave);
    if (!intento || intento.reiniciaEn <= ahora) {
        intento = { cantidad: 0, reiniciaEn: ahora + ventana };
    }
    intento.cantidad += 1;
    intentosPorRuta.set(clave, intento);
    if (intento.cantidad > limite) {
        return res.status(429).json({
            error: 'Demasiados intentos. Espera antes de volver a intentarlo.'
        });
    }
    return siguientes();
}

const privateDatabaseFiles = new Set([
    authDatabasePath,
    `${authDatabasePath}-shm`,
    `${authDatabasePath}-wal`,
    `${authDatabasePath}-journal`
].map(filePath => process.platform === 'win32' ? filePath.toLowerCase() : filePath));
app.use((req, res, next) => {
    let requestedPath;
    try {
        requestedPath = path.resolve(__dirname, `.${decodeURIComponent(req.path)}`);
    } catch {
        return res.status(400).end();
    }
    const privatePath = process.platform === 'win32' ? requestedPath.toLowerCase() : requestedPath;
    if (privateDatabaseFiles.has(privatePath)) return res.sendStatus(404);
    next();
});

// Servir archivos estáticos (CSS, JS, imágenes de tu proyecto)
app.use(express.static(path.join(__dirname)));

// Ruta raíz para abrir tu index.html automáticamente
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

// Ruta para obtener todos los libros desde tu archivo libros.json
app.get('/api/libros', (req, res) => {
    const filePath = path.join(__dirname, 'libros.json');
    fs.readFile(filePath, 'utf8', (err, data) => {
        if (err) {
            console.error("Error al leer el archivo:", err);
            res.status(500).json({ error: "Error al consultar los libros del servidor" });
        } else {
            res.json(JSON.parse(data));
        }
    });
});

async function leerCatalogoParaAdministracion() {
    const ruta = path.join(__dirname, 'libros.json');
    return JSON.parse(await fs.promises.readFile(ruta, 'utf8'));
}

async function guardarCatalogoParaAdministracion(catalogo) {
    const ruta = path.join(__dirname, 'libros.json');
    await fs.promises.writeFile(ruta, JSON.stringify(catalogo, null, 2) + '\n', 'utf8');
}

function validarLibroAdministracion(libro) {
    if (!libro || typeof libro !== 'object') return 'Los datos del libro no son válidos.';
    if (typeof libro.titulo !== 'string' || !libro.titulo.trim()) return 'El título es obligatorio.';
    if (typeof libro.autor !== 'string' || !libro.autor.trim()) return 'El autor es obligatorio.';
    if (typeof libro.genero !== 'string' || !libro.genero.trim()) return 'El género es obligatorio.';
    if (!Number.isFinite(Number(libro.intensidad)) ||
        Number(libro.intensidad) < 1 ||
        Number(libro.intensidad) > 5) {
        return 'La intensidad debe estar entre 1 y 5.';
    }
    return null;
}

app.get('/api/admin/catalogo', async (req, res) => {
    try {
        const usuario = await requiereRol(req, res, ['editor', 'administrador']);
        if (!usuario) return;
        const catalogo = await leerCatalogoParaAdministracion();
        return res.json({ libros: catalogo });
    } catch (error) {
        console.error('Error consultando el catálogo administrativo:', error.message);
        return res.status(500).json({ error: 'No se pudo cargar el catálogo.' });
    }
});

app.post('/api/admin/catalogo', async (req, res) => {
    try {
        const usuario = await requiereRol(req, res, ['editor', 'administrador']);
        if (!usuario) return;
        const datos = { ...req.body };
        delete datos.id;
        datos.intensidad = Number(datos.intensidad);
        const errorValidacion = validarLibroAdministracion(datos);
        if (errorValidacion) return res.status(400).json({ error: errorValidacion });

        const catalogo = await leerCatalogoParaAdministracion();
        const siguienteId = catalogo.reduce((mayor, libro) => Math.max(mayor, Number(libro.id) || 0), 0) + 1;
        const libro = {
            id: siguienteId,
            titulo: datos.titulo.trim(),
            autor: datos.autor.trim(),
            genero: datos.genero.trim(),
            intensidad: datos.intensidad,
            anio: datos.anio || '',
            sinopsis: datos.sinopsis || '',
            tropes: datos.tropes || [],
            animoInicial: datos.animoInicial || '',
            animoResultado: datos.animoResultado || '',
            advertencias: datos.advertencias || ''
        };
        catalogo.push(libro);
        await guardarCatalogoParaAdministracion(catalogo);
        return res.status(201).json({ libro });
    } catch (error) {
        console.error('Error agregando un libro:', error.message);
        return res.status(500).json({ error: 'No se pudo agregar el libro.' });
    }
});

app.put('/api/admin/catalogo/:libroId', async (req, res) => {
    const libroId = Number(req.params.libroId);
    if (!Number.isInteger(libroId) || libroId < 1) {
        return res.status(400).json({ error: 'El identificador del libro no es válido.' });
    }
    try {
        const usuario = await requiereRol(req, res, ['editor', 'administrador']);
        if (!usuario) return;
        const datos = { ...req.body, intensidad: Number(req.body?.intensidad) };
        const errorValidacion = validarLibroAdministracion(datos);
        if (errorValidacion) return res.status(400).json({ error: errorValidacion });

        const catalogo = await leerCatalogoParaAdministracion();
        const indice = catalogo.findIndex(libro => Number(libro.id) === libroId);
        if (indice < 0) return res.status(404).json({ error: 'El libro no existe.' });
        catalogo[indice] = { ...catalogo[indice], ...datos, id: libroId };
        await guardarCatalogoParaAdministracion(catalogo);
        return res.json({ libro: catalogo[indice] });
    } catch (error) {
        console.error('Error editando un libro:', error.message);
        return res.status(500).json({ error: 'No se pudo editar el libro.' });
    }
});

app.delete('/api/admin/catalogo/:libroId', async (req, res) => {
    const libroId = Number(req.params.libroId);
    if (!Number.isInteger(libroId) || libroId < 1) {
        return res.status(400).json({ error: 'El identificador del libro no es válido.' });
    }
    try {
        const usuario = await requiereRol(req, res, ['administrador']);
        if (!usuario) return;
        const catalogo = await leerCatalogoParaAdministracion();
        const catalogoFiltrado = catalogo.filter(libro => Number(libro.id) !== libroId);
        if (catalogoFiltrado.length === catalogo.length) {
            return res.status(404).json({ error: 'El libro no existe.' });
        }
        await guardarCatalogoParaAdministracion(catalogoFiltrado);
        return res.status(204).end();
    } catch (error) {
        console.error('Error eliminando un libro:', error.message);
        return res.status(500).json({ error: 'No se pudo eliminar el libro.' });
    }
});

function getSessionToken(req) {
    const cookieHeader = req.headers.cookie || '';
    for (const cookie of cookieHeader.split(';')) {
        const separator = cookie.indexOf('=');
        if (separator < 0 || cookie.slice(0, separator).trim() !== COOKIE_NAME) continue;
        return cookie.slice(separator + 1).trim();
    }
    return null;
}

function setSessionCookie(res, token) {
    res.cookie(COOKIE_NAME, token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/',
        maxAge: SESSION_DURATION_MS
    });
}

function clearSessionCookie(res) {
    res.clearCookie(COOKIE_NAME, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/'
    });
}

function esCorreoValido(email) {
    return typeof email === 'string' &&
        email.length <= 254 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function usuarioPublico(usuario) {
    return {
        id: usuario.id,
        nombre: usuario.nombre,
        email: usuario.email,
        rol: usuario.rol || 'lector'
    };
}

app.post('/api/auth/register', (req, res, next) => limitarIntentos(req, res, next), async (req, res) => {
    const nombre = typeof req.body?.nombre === 'string' ? req.body.nombre.trim() : '';
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (nombre.length < 1 || nombre.length > 80) {
        return res.status(400).json({ error: 'Escribe un nombre de hasta 80 caracteres.' });
    }
    if (!esCorreoValido(email)) {
        return res.status(400).json({ error: 'Escribe un correo electrónico válido.' });
    }
    if (password.length < 8 || password.length > 128) {
        return res.status(400).json({ error: 'La contraseña debe tener entre 8 y 128 caracteres.' });
    }

    try {
        if (await authStore.findUserByEmail(email)) {
            return res.status(409).json({ error: 'Ya existe una cuenta con ese correo.' });
        }

        const passwordHash = await hashPassword(password);
        const administrador = process.env.ADMIN_EMAIL &&
            email === String(process.env.ADMIN_EMAIL).trim().toLowerCase();
        const rol = administrador ? 'administrador' : 'lector';
        const usuario = await authStore.createUser(nombre, email, passwordHash, rol);
        const token = createSessionToken();
        const tokenHash = hashSessionToken(token);
        try {
            await authStore.createSession(tokenHash, usuario.id, Date.now() + SESSION_DURATION_MS);
        } catch (error) {
            console.error('Cuenta creada, pero no se pudo iniciar la sesión:', error.message);
            return res.status(500).json({
                error: 'La cuenta se creó, pero no pudimos iniciar la sesión. Intenta iniciar sesión.'
            });
        }

        setSessionCookie(res, token);
        return res.status(201).json({ usuario: usuarioPublico(usuario) });
    } catch (error) {
        if (error.code === 'SQLITE_CONSTRAINT' && error.message.includes('usuarios.email')) {
            return res.status(409).json({ error: 'Ya existe una cuenta con ese correo.' });
        }
        console.error('Error registrando una cuenta:', error.message);
        return res.status(500).json({ error: 'No se pudo crear la cuenta. Inténtalo de nuevo.' });
    }
});

app.post('/api/auth/login', (req, res, next) => limitarIntentos(req, res, next), async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!esCorreoValido(email) || password.length < 1 || password.length > 128) {
        return res.status(400).json({ error: 'Escribe tu correo y contraseña.' });
    }

    try {
        const usuario = await authStore.findUserByEmail(email);
        if (!usuario || !(await verifyPassword(password, usuario.password_hash))) {
            return res.status(401).json({ error: 'El correo o la contraseña no coinciden.' });
        }

        const token = createSessionToken();
        const tokenHash = hashSessionToken(token);
        await authStore.createSession(tokenHash, usuario.id, Date.now() + SESSION_DURATION_MS);
        setSessionCookie(res, token);
        return res.json({ usuario: usuarioPublico(usuario) });
    } catch (error) {
        console.error('Error iniciando sesión:', error.message);
        return res.status(500).json({ error: 'No se pudo iniciar sesión. Inténtalo de nuevo.' });
    }
});

app.get('/api/auth/me', async (req, res) => {
    const token = getSessionToken(req);
    const tokenHash = hashSessionToken(token);
    if (!tokenHash) {
        if (token) clearSessionCookie(res);
        return res.json({ usuario: null });
    }

    try {
        const usuario = await authStore.findSessionUser(tokenHash);
        if (!usuario) clearSessionCookie(res);
        return res.json({ usuario });
    } catch (error) {
        console.error('Error consultando la sesión:', error.message);
        return res.status(500).json({ error: 'No se pudo consultar la sesión.' });
    }
});

app.post('/api/auth/logout', async (req, res) => {
    const tokenHash = hashSessionToken(getSessionToken(req));
    try {
        if (tokenHash) await authStore.deleteSession(tokenHash);
        clearSessionCookie(res);
        return res.status(204).end();
    } catch (error) {
        console.error('Error cerrando sesión:', error.message);
        return res.status(500).json({ error: 'No se pudo cerrar la sesión.' });
    }
});

app.get('/api/admin/usuarios', async (req, res) => {
    try {
        const usuario = await requiereRol(req, res, ['administrador']);
        if (!usuario) return;
        const usuarios = await authStore.listUsers();
        return res.json({ usuarios });
    } catch (error) {
        console.error('Error consultando usuarios:', error.message);
        return res.status(500).json({ error: 'No se pudieron consultar las cuentas.' });
    }
});

app.put('/api/admin/usuarios/:usuarioId/rol', async (req, res) => {
    const usuarioId = Number(req.params.usuarioId);
    const rol = typeof req.body?.rol === 'string' ? req.body.rol : '';
    const rolesPermitidos = new Set(['lector', 'editor', 'administrador']);
    if (!Number.isInteger(usuarioId) || usuarioId < 1) {
        return res.status(400).json({ error: 'El identificador de usuario no es válido.' });
    }
    if (!rolesPermitidos.has(rol)) {
        return res.status(400).json({ error: 'Selecciona un rol válido.' });
    }

    try {
        const administrador = await requiereRol(req, res, ['administrador']);
        if (!administrador) return;
        if (usuarioId === administrador.id && rol !== 'administrador') {
            return res.status(400).json({ error: 'No puedes retirar tu propio rol de administrador.' });
        }
        await authStore.setUserRole(usuarioId, rol);
        return res.json({ usuarioId, rol });
    } catch (error) {
        console.error('Error cambiando el rol:', error.message);
        return res.status(500).json({ error: 'No se pudo actualizar el rol.' });
    }
});

async function getCurrentUser(req) {
    const tokenHash = hashSessionToken(getSessionToken(req));
    if (!tokenHash) return null;
    return authStore.findSessionUser(tokenHash);
}

async function requiereRol(req, res, rolesPermitidos) {
    const usuario = await getCurrentUser(req);
    if (!usuario) {
        res.status(401).json({ error: 'Inicia sesión para acceder a esta sección.' });
        return null;
    }
    if (!rolesPermitidos.includes(usuario.rol)) {
        res.status(403).json({ error: 'No tienes permisos para realizar esta acción.' });
        return null;
    }
    return usuario;
}

app.get('/api/estanteria', async (req, res) => {
    try {
        const usuario = await getCurrentUser(req);
        if (!usuario) return res.status(401).json({ error: 'Inicia sesión para consultar tu estantería.' });
        const libros = await authStore.getShelf(usuario.id);
        return res.json({
            libros: libros.map(libro => ({
                libroId: libro.libro_id,
                estado: libro.estado,
                actualizado: libro.updated_at
            }))
        });
    } catch (error) {
        console.error('Error consultando la estantería:', error.message);
        return res.status(500).json({ error: 'No se pudo consultar tu estantería.' });
    }
});

app.put('/api/estanteria/:libroId', async (req, res) => {
    const libroId = Number(req.params.libroId);
    const estado = typeof req.body?.estado === 'string' ? req.body.estado : '';
    const estadosValidos = new Set(['por_leer', 'leyendo', 'leidos', 'favoritos']);

    if (!Number.isInteger(libroId) || libroId < 1) {
        return res.status(400).json({ error: 'El identificador del libro no es válido.' });
    }
    if (!estadosValidos.has(estado)) {
        return res.status(400).json({ error: 'Selecciona un estado de lectura válido.' });
    }

    try {
        const usuario = await getCurrentUser(req);
        if (!usuario) return res.status(401).json({ error: 'Inicia sesión para guardar libros.' });
        await authStore.setShelfEntry(usuario.id, libroId, estado);
        return res.json({ libroId, estado });
    } catch (error) {
        console.error('Error guardando un libro en la estantería:', error.message);
        return res.status(500).json({ error: 'No se pudo guardar el libro.' });
    }
});

app.delete('/api/estanteria/:libroId', async (req, res) => {
    const libroId = Number(req.params.libroId);
    if (!Number.isInteger(libroId) || libroId < 1) {
        return res.status(400).json({ error: 'El identificador del libro no es válido.' });
    }

    try {
        const usuario = await getCurrentUser(req);
        if (!usuario) return res.status(401).json({ error: 'Inicia sesión para quitar libros.' });
        await authStore.deleteShelfEntry(usuario.id, libroId);
        return res.status(204).end();
    } catch (error) {
        console.error('Error quitando un libro de la estantería:', error.message);
        return res.status(500).json({ error: 'No se pudo quitar el libro.' });
    }
});

async function libroExiste(libroId) {
    const catalogo = await leerCatalogoParaAdministracion();
    return catalogo.some(libro => Number(libro.id) === libroId);
}

app.get('/api/libros/:libroId/resenas', async (req, res) => {
    const libroId = Number(req.params.libroId);
    if (!Number.isInteger(libroId) || libroId < 1) {
        return res.status(400).json({ error: 'El identificador del libro no es válido.' });
    }
    try {
        if (!(await libroExiste(libroId))) return res.status(404).json({ error: 'El libro no existe.' });
        const usuario = await getCurrentUser(req);
        const resenas = await authStore.getBookReviews(libroId);
        const puntuacion = await authStore.getBookRating(libroId);
        const propia = usuario ? await authStore.getUserReview(usuario.id, libroId) : null;
        return res.json({
            promedio: puntuacion.promedio,
            cantidad: puntuacion.cantidad,
            resenas: resenas.map(resena => ({
                usuarioId: resena.usuario_id,
                nombre: resena.nombre,
                puntuacion: resena.puntuacion,
                comentario: resena.comentario,
                actualizado: resena.updated_at
            })),
            propia: propia ? {
                puntuacion: propia.puntuacion,
                comentario: propia.comentario,
                actualizado: propia.updated_at
            } : null
        });
    } catch (error) {
        console.error('Error consultando reseñas:', error.message);
        return res.status(500).json({ error: 'No se pudieron consultar las reseñas.' });
    }
});

app.put('/api/libros/:libroId/resenas', async (req, res) => {
    const libroId = Number(req.params.libroId);
    const puntuacion = Number(req.body?.puntuacion);
    const comentario = typeof req.body?.comentario === 'string'
        ? req.body.comentario.trim()
        : '';
    if (!Number.isInteger(libroId) || libroId < 1) {
        return res.status(400).json({ error: 'El identificador del libro no es válido.' });
    }
    if (!Number.isInteger(puntuacion) || puntuacion < 1 || puntuacion > 5) {
        return res.status(400).json({ error: 'La puntuación debe estar entre 1 y 5.' });
    }
    if (comentario.length < 1 || comentario.length > 600) {
        return res.status(400).json({ error: 'Escribe una reseña de entre 1 y 600 caracteres.' });
    }
    try {
        const usuario = await getCurrentUser(req);
        if (!usuario) return res.status(401).json({ error: 'Inicia sesión para calificar y opinar.' });
        if (!(await libroExiste(libroId))) return res.status(404).json({ error: 'El libro no existe.' });
        await authStore.saveReview(usuario.id, libroId, puntuacion, comentario);
        return res.json({ libroId, puntuacion, comentario });
    } catch (error) {
        console.error('Error guardando la reseña:', error.message);
        return res.status(500).json({ error: 'No se pudo guardar la reseña.' });
    }
});

app.delete('/api/libros/:libroId/resenas', async (req, res) => {
    const libroId = Number(req.params.libroId);
    if (!Number.isInteger(libroId) || libroId < 1) {
        return res.status(400).json({ error: 'El identificador del libro no es válido.' });
    }
    try {
        const usuario = await getCurrentUser(req);
        if (!usuario) return res.status(401).json({ error: 'Inicia sesión para eliminar tu reseña.' });
        await authStore.deleteReview(usuario.id, libroId);
        return res.status(204).end();
    } catch (error) {
        console.error('Error eliminando la reseña:', error.message);
        return res.status(500).json({ error: 'No se pudo eliminar la reseña.' });
    }
});

app.put('/api/admin/resenas/:libroId/:usuarioId', async (req, res) => {
    const libroId = Number(req.params.libroId);
    const usuarioId = Number(req.params.usuarioId);
    const visible = req.body?.visible === true ? 1 : 0;
    if (!Number.isInteger(libroId) || !Number.isInteger(usuarioId)) {
        return res.status(400).json({ error: 'Los identificadores no son válidos.' });
    }
    try {
        const usuario = await requiereRol(req, res, ['administrador']);
        if (!usuario) return;
        await authStore.setReviewVisibility(libroId, usuarioId, visible);
        return res.json({ libroId, usuarioId, visible: Boolean(visible) });
    } catch (error) {
        console.error('Error moderando la reseña:', error.message);
        return res.status(500).json({ error: 'No se pudo moderar la reseña.' });
    }
});

const schemaExplicaciones = {
    type: 'object',
    properties: {
        introduccion: { type: 'string' },
        recomendaciones: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    id: { type: 'integer' },
                    explicacion: { type: 'string' }
                },
                required: ['id', 'explicacion']
            }
        }
    },
    required: ['introduccion', 'recomendaciones']
};

async function explicarConGemini(estadoActual, estadoDeseado, libros) {
    const { GoogleGenAI } = await import('@google/genai');
    const gemini = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const librosParaExplicar = libros.map(libro => ({
        id: libro.id,
        titulo: libro.titulo,
        autor: libro.autor,
        genero: libro.genero,
        animo: libro.animo,
        efecto: libro.efecto,
        intensidad: libro.intensidad,
        tropes: libro.tropes,
        sinopsis: String(libro.sinopsis || '').slice(0, 500),
        advertencias: libro.advertencias
    }));
    const respuesta = await gemini.interactions.create({
        model: process.env.GEMINI_MODEL || 'gemini-3.8-flash',
        input: [
            'Eres una bibliotecaria literaria cálida, sensible y con estética Dark Academia.',
            'Explica por qué estas obras podrían acompañar el estado emocional elegido.',
            'No diagnostiques ni prometas beneficios terapéuticos.',
            'Usa únicamente los datos proporcionados; no inventes sucesos, temas ni advertencias.',
            'Devuelve una explicación breve en español y una explicación de una frase para cada libro.',
            'Incluye exactamente los IDs recibidos, sin agregar ni cambiar libros.',
            `Estado actual: ${estadoActual}.`,
            `Emoción deseada: ${estadoDeseado}.`,
            `Libros candidatos: ${JSON.stringify(librosParaExplicar)}`
        ].join('\n'),
        response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: schemaExplicaciones
        }
    });

    if (typeof respuesta.output_text !== 'string' || respuesta.output_text.trim() === '') {
        throw new Error('Gemini devolvió una respuesta vacía.');
    }

    return JSON.parse(respuesta.output_text);
}

app.post('/api/recomendaciones', async (req, res) => {
    const { estadoActual, estadoDeseado } = req.body || {};
    if (!isValidRecommendationInput(estadoActual, estadoDeseado)) {
        return res.status(400).json({ error: 'Selecciona un estado actual y una emoción deseada válidos.' });
    }

    let catalogo;
    try {
        catalogo = JSON.parse(await fs.promises.readFile(path.join(__dirname, 'libros.json'), 'utf8'));
    } catch (error) {
        console.error('Error leyendo libros.json para el recomendador:', error.message);
        return res.status(500).json({ error: 'No se pudo cargar el catálogo de libros.' });
    }

    let candidatos;
    try {
        candidatos = await rankBooksWithTensorflow(catalogo, estadoActual, estadoDeseado);
    } catch (error) {
        console.error('Error calculando recomendaciones con TensorFlow:', error.message);
        return res.status(500).json({ error: 'No se pudieron calcular recomendaciones del catálogo.' });
    }

    const recomendacionesLocales = candidatos.map(libro => ({
        id: libro.id,
        explicacion: createLocalExplanation(libro, estadoActual, estadoDeseado)
    }));

    if (!process.env.GEMINI_API_KEY) {
        return res.json({
            fuente: 'tensorflow',
            introduccion: '',
            recomendaciones: recomendacionesLocales
        });
    }

    let explicacionIA;
    try {
        explicacionIA = await explicarConGemini(estadoActual, estadoDeseado, candidatos);
    } catch (error) {
        console.error('Error solicitando explicaciones a Gemini:', error.message);
        return res.json({
            fuente: 'tensorflow',
            introduccion: '',
            recomendaciones: recomendacionesLocales
        });
    }

    const idsPermitidos = new Set(candidatos.map(libro => libro.id));
    const idsRecibidos = new Set();
    const explicacionesValidas = new Map();
    if (
        explicacionIA &&
        typeof explicacionIA.introduccion === 'string' &&
        Array.isArray(explicacionIA.recomendaciones)
    ) {
        for (const recomendacion of explicacionIA.recomendaciones) {
            if (
                idsPermitidos.has(recomendacion.id) &&
                !idsRecibidos.has(recomendacion.id) &&
                typeof recomendacion.explicacion === 'string' &&
                recomendacion.explicacion.trim()
            ) {
                idsRecibidos.add(recomendacion.id);
                explicacionesValidas.set(recomendacion.id, recomendacion.explicacion.trim());
            }
        }
    }

    if (explicacionesValidas.size !== candidatos.length) {
        console.error('Gemini devolvió IDs o explicaciones incompletas para el recomendador.');
        return res.json({
            fuente: 'tensorflow',
            introduccion: '',
            recomendaciones: recomendacionesLocales
        });
    }

    return res.json({
        fuente: 'gemini',
        introduccion: explicacionIA.introduccion.trim(),
        recomendaciones: candidatos.map(libro => ({
            id: libro.id,
            explicacion: explicacionesValidas.get(libro.id)
        }))
    });
});

const PORT = process.env.PORT || 3001;
async function iniciarServidor() {
    await authStore.initialize();
    app.listen(PORT, () => {
        console.log(`Servidor backend corriendo en http://localhost:${PORT}`);
    });
}

iniciarServidor().catch(error => {
    console.error('No se pudo inicializar la base de datos:', error);
    process.exitCode = 1;
});