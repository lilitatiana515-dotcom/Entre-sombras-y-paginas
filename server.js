const express = require('express');
const fs = require('fs');
const path = require('path');
const cors = require('cors');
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
app.use(cors());
app.use(express.json({ limit: '16kb' }));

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
    return { id: usuario.id, nombre: usuario.nombre, email: usuario.email };
}

app.post('/api/auth/register', async (req, res) => {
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
        const usuario = await authStore.createUser(nombre, email, passwordHash);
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

app.post('/api/auth/login', async (req, res) => {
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